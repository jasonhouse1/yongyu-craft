-- WO-H02-HERO-INTEGRATION-01 · I-C (H02 side): the one cross-schema interface the Hero entry needs.
--
-- Candidate file (not a migration). Installed by yy_identity_owner AFTER h02-b..i AND after the Hero chain r4..r6
-- (it grants to the Hero role yy_media_publisher, which must exist). h02-b..i are frozen and unchanged.
-- Contract: docs/h02-identity/WO-H02-HERO-INTEGRATION-01-IC-contract.md (§1 lock order, §2 field mapping).
--
-- identity.entry_token_check_v1 — called (only) from the r7 entry functions, inside the entry transaction:
--   - The entry program has already verified the Ed25519 JWS signature with the public key it passes here
--     (the database does NOT verify signatures). The DB proves the token is a complete, legitimately issued record
--     whose holder is still entitled right now:
--       key (FOR SHARE) → staff (FOR SHARE) → credential(s) → session → staff_role → step_up_grant → service_token,
--     i.e. h02-g's "token_signing_key (leaf) → staff → …" extended with h02-c's per-staff row order.
--   - Every claim is compared with identity.service_token; req is recomputed from the ACTUAL business parameters.
--   - Time is judged with clock_timestamp() after all identity locks are held (no stale snapshot, no grace).
--   - Failure: SQLSTATE P0403 with a short reason code (never token/session values). The caller's transaction rolls back.
-- Revocation races: a key revoke/retire, suspension, role revoke or passkey revoke committed first is seen after the lock
-- (READ COMMITTED re-reads the locked row); one that starts later waits for the entry transaction to finish.

CREATE FUNCTION identity.entry_token_check_v1(p_kid text, p_public_key text, p_claims jsonb,
                                              p_op text, p_aud text, p_target text, p_params jsonb)
  RETURNS TABLE (subject text, sid text, req text, issued_at timestamptz, expires_at timestamptz, valid_until timestamptz)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  st identity.service_token%ROWTYPE;
  k identity.token_signing_key%ROWTYPE;
  s identity.staff%ROWTYPE;
  ss identity.staff_session%ROWTYPE;
  g identity.step_up_grant%ROWTYPE;
  prm jsonb := jsonb_strip_nulls(coalesce(p_params, '{}'::jsonb));
  v_req text;
  v_sid text;
  v_iat bigint;
  v_exp bigint;
  v_auth bigint;
  now_real timestamp;
  why text;
BEGIN
  PERFORM identity.txn_guard();   -- READ COMMITTED + bounded statement_timeout
  PERFORM set_config('lock_timeout', '3s', true);

  -- Shape of the inputs (the entry program already parsed the JWS strictly; this only refuses junk early)
  IF p_claims IS NULL OR jsonb_typeof(p_claims) <> 'object'
     OR jsonb_typeof(p_claims->'iat') <> 'number' OR jsonb_typeof(p_claims->'exp') <> 'number'
     OR jsonb_typeof(p_claims->'authAt') <> 'number' OR p_claims->>'jti' IS NULL OR p_kid IS NULL OR p_public_key IS NULL
     OR p_op NOT IN ('publish', 'rollback', 'takedown') OR p_target IS NULL THEN
    RAISE EXCEPTION 'entry_token: bad_input' USING ERRCODE = 'P0403';
  END IF;
  v_iat := (p_claims->>'iat')::bigint;
  v_exp := (p_claims->>'exp')::bigint;
  v_auth := (p_claims->>'authAt')::bigint;

  -- The issuance record is append-only (immutable), so reading it before locking is not a stale read.
  SELECT * INTO st FROM identity.service_token t WHERE t.jti = p_claims->>'jti';
  IF NOT FOUND THEN RAISE EXCEPTION 'entry_token: not_issued' USING ERRCODE = 'P0403'; END IF;

  -- L1 key (shared; revoke/retire update the row = exclusive)
  SELECT * INTO k FROM identity.token_signing_key t WHERE t.kid = st.kid FOR SHARE;
  -- L2 staff (shared; suspension / role / passkey revocation hold it exclusively)
  SELECT * INTO s FROM identity.staff t WHERE t.id = st.staff_id FOR SHARE;
  SELECT * INTO ss FROM identity.staff_session t WHERE t.id_hash = st.session_hash;   -- id only; locked below
  SELECT * INTO g FROM identity.step_up_grant t WHERE t.id = st.grant_id;              -- id only; locked below
  -- L3 credentials (session's and the grant's confirming passkey), ascending id
  PERFORM 1 FROM identity.staff_credential c WHERE c.id IN (ss.credential_id, g.credential_id) ORDER BY c.id FOR SHARE;
  -- L4 session, L5 roles, L6 grant + token
  SELECT * INTO ss FROM identity.staff_session t WHERE t.id_hash = st.session_hash FOR SHARE;
  PERFORM 1 FROM identity.staff_role r WHERE r.staff_id = st.staff_id AND r.revoked_at IS NULL ORDER BY r.id FOR SHARE;
  SELECT * INTO g FROM identity.step_up_grant t WHERE t.id = st.grant_id FOR SHARE;
  PERFORM 1 FROM identity.service_token t WHERE t.jti = st.jti FOR SHARE;

  now_real := clock_timestamp() AT TIME ZONE 'UTC';
  v_sid := encode(sha256(convert_to('yy-h02-sid/v1' || E'\n' || st.session_hash, 'UTF8')), 'hex');
  v_req := identity.service_request_digest_v1(p_op, p_target, prm);

  why := CASE
    -- key: the one the entry program used, registered in the DB, valid at issuance, never revoked
    WHEN k.kid IS NULL OR k.kid <> p_kid OR k.public_key <> p_public_key THEN 'key_mismatch'
    WHEN k.revoked_at IS NOT NULL THEN 'key_revoked'
    WHEN k.activated_at > st.issued_at OR (k.retired_at IS NOT NULL AND k.retired_at <= st.issued_at) THEN 'key_not_valid_at_issue'
    -- claims = issuance record = actual call
    WHEN p_claims->>'iss' IS DISTINCT FROM 'h02-identity' THEN 'claim_mismatch'
    WHEN p_claims->>'aud' IS DISTINCT FROM st.aud OR p_aud IS DISTINCT FROM st.aud THEN 'aud_mismatch'
    WHEN p_claims->>'op' IS DISTINCT FROM st.op OR p_op IS DISTINCT FROM st.op THEN 'op_mismatch'
    WHEN p_claims->>'env' IS DISTINCT FROM st.env OR st.env IS DISTINCT FROM identity.deployment_env() THEN 'env_mismatch'
    WHEN p_claims->>'sub' IS DISTINCT FROM 'user:' || st.staff_id THEN 'sub_mismatch'
    WHEN p_claims->>'sid' IS DISTINCT FROM v_sid THEN 'sid_mismatch'
    WHEN p_target IS DISTINCT FROM st.target OR v_req IS DISTINCT FROM st.req OR p_claims->>'req' IS DISTINCT FROM st.req THEN 'req_mismatch'
    WHEN v_iat <> floor(extract(epoch FROM st.issued_at))::bigint OR v_exp <> floor(extract(epoch FROM st.expires_at))::bigint
         OR v_exp - v_iat <> 60 THEN 'time_claim_mismatch'
    WHEN v_auth > v_iat OR extract(epoch FROM now_real) - v_auth > 600 THEN 'step_up_stale'
    -- strict expiry, judged after the locks with the real clock (no grace)
    WHEN now_real >= st.expires_at THEN 'expired'
    -- holder still entitled right now
    WHEN s.id IS NULL OR s.status <> 'active' THEN 'staff_inactive'
    WHEN ss.id_hash IS NULL OR ss.revoked_at IS NOT NULL OR now_real >= ss.absolute_expires_at
         OR now_real >= ss.last_seen_at + interval '30 minutes' THEN 'session_invalid'
    WHEN EXISTS (SELECT 1 FROM identity.staff_credential c WHERE c.id IN (ss.credential_id, g.credential_id)
                  AND (c.revoked_at IS NOT NULL OR c.staff_id <> st.staff_id)) THEN 'credential_revoked'
    WHEN g.id IS NULL OR g.consumed_at IS NULL OR g.session_hash <> st.session_hash THEN 'grant_invalid'
    -- IC-R01: authAt must be exactly the confirming grant's creation second (what service_token_issue signed),
    -- not merely "≤ iat and ≤ 600 s old" — a token cannot carry a fresher step-up time than the real confirmation.
    WHEN v_auth <> floor(extract(epoch FROM g.created_at))::bigint THEN 'auth_at_mismatch'
    WHEN identity.grant_gen_stale(g.id, st.staff_id) THEN 'security_epoch_moved'          -- h02-k IA-R03 (monotonic counter)
    WHEN identity.staff_security_epoch(st.staff_id) > g.created_at THEN 'security_epoch_moved'
    WHEN NOT identity.staff_has_permission(st.staff_id, identity.op_permission('content.hero.' || st.op)) THEN 'permission_denied'
    ELSE NULL END;
  IF why IS NOT NULL THEN
    RAISE EXCEPTION 'entry_token: %', why USING ERRCODE = 'P0403';
  END IF;

  -- valid_until: the earliest instant any time-bound condition above stops holding (token exp, session absolute and
  -- idle expiry, step-up age). The Hero entry re-checks it with the real clock after its own locks (L8–L10).
  RETURN QUERY SELECT 'user:' || st.staff_id, v_sid, st.req,
    st.issued_at AT TIME ZONE 'UTC', st.expires_at AT TIME ZONE 'UTC',
    least(st.expires_at, ss.absolute_expires_at, ss.last_seen_at + interval '30 minutes',
          to_timestamp(v_auth + 600) AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
END;
$$;

-- identity.entry_token_expiry_v1 — IC-R02: the trusted expiry source for the Hero status query (r7
-- site_media_entry_status). Returns the issuance record's expires_at ONLY when the jti was issued for the given
-- audience; any other jti (unknown, or issued for the other entry role) returns no row, so one entry role cannot
-- probe the other role's tokens. Returns no identity data (no staff, session, target or request digest).
CREATE FUNCTION identity.entry_token_expiry_v1(p_jti text, p_aud text) RETURNS timestamptz
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT t.expires_at AT TIME ZONE 'UTC' FROM identity.service_token t WHERE t.jti = p_jti AND t.aud = p_aud
$$;

-- ═══════════════════════════ Privileges: direct grant to the Hero function owner only (S5) ═══════════════════
REVOKE ALL ON FUNCTION identity.entry_token_expiry_v1(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.entry_token_expiry_v1(text, text) TO yy_media_publisher;
-- yy_media_publisher owns the r7 SECURITY DEFINER entry functions; it gets EXECUTE directly (no role membership,
-- so NOINHERIT entry roles are irrelevant) plus USAGE on the schema. Nothing else in identity becomes visible.
REVOKE ALL ON FUNCTION identity.entry_token_check_v1(text, text, jsonb, text, text, text, jsonb) FROM PUBLIC;
GRANT USAGE ON SCHEMA identity TO yy_media_publisher;
GRANT EXECUTE ON FUNCTION identity.entry_token_check_v1(text, text, jsonb, text, text, text, jsonb) TO yy_media_publisher;

-- ═══════════════════════════ Install-time self-check ═══════════════════════════════════
DO $$
DECLARE
  f constant regprocedure := 'identity.entry_token_check_v1(text,text,jsonb,text,text,text,jsonb)'::regprocedure;
  fx constant regprocedure := 'identity.entry_token_expiry_v1(text,text)'::regprocedure;
  p record;
  r text;
  t text;
BEGIN
  SELECT pr.prosecdef, pg_get_userbyid(pr.proowner) AS owner, pr.proconfig INTO p FROM pg_proc pr WHERE pr.oid = fx;
  IF NOT p.prosecdef OR p.owner <> 'yy_identity_owner' OR NOT ('search_path=pg_catalog, pg_temp' = ANY (p.proconfig))
     OR NOT has_function_privilege('yy_media_publisher', fx, 'EXECUTE')
     OR EXISTS (SELECT 1 FROM pg_proc pr, aclexplode(coalesce(pr.proacl, acldefault('f', pr.proowner))) x
                 WHERE pr.oid = fx AND x.grantee = 0) THEN
    RAISE EXCEPTION 'h02-j self-check: entry_token_expiry_v1 must be SECURITY DEFINER, fixed search_path, yy_media_publisher only';
  END IF;
  FOREACH r IN ARRAY ARRAY['yy_app', 'yy_identity_svc', 'yy_media_entry_publish', 'yy_media_entry_takedown'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) AND has_function_privilege(r, fx, 'EXECUTE') THEN
      RAISE EXCEPTION 'h02-j self-check: % must not execute entry_token_expiry_v1', r;
    END IF;
  END LOOP;
  SELECT pr.prosecdef, pg_get_userbyid(pr.proowner) AS owner, pr.proconfig INTO p FROM pg_proc pr WHERE pr.oid = f;
  IF NOT p.prosecdef OR p.owner <> 'yy_identity_owner' OR NOT ('search_path=pg_catalog, pg_temp' = ANY (p.proconfig)) THEN
    RAISE EXCEPTION 'h02-j self-check: entry_token_check_v1 must be SECURITY DEFINER, owned by yy_identity_owner, fixed search_path';
  END IF;
  IF NOT has_function_privilege('yy_media_publisher', f, 'EXECUTE') THEN
    RAISE EXCEPTION 'h02-j self-check: yy_media_publisher must execute entry_token_check_v1';
  END IF;
  FOREACH r IN ARRAY ARRAY['yy_app', 'yy_identity_svc', 'yy_media_entry_publish', 'yy_media_entry_takedown'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) AND has_function_privilege(r, f, 'EXECUTE') THEN
      RAISE EXCEPTION 'h02-j self-check: % must not execute entry_token_check_v1', r;
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_proc pr, aclexplode(coalesce(pr.proacl, acldefault('f', pr.proowner))) x
              WHERE pr.oid = f AND x.grantee = 0) THEN
    RAISE EXCEPTION 'h02-j self-check: PUBLIC must not execute entry_token_check_v1';
  END IF;
  -- The Hero owner sees no identity table directly
  FOREACH t IN ARRAY ARRAY['identity.service_token', 'identity.token_signing_key', 'identity.staff', 'identity.staff_session',
                           'identity.staff_role', 'identity.staff_credential', 'identity.step_up_grant'] LOOP
    IF has_table_privilege('yy_media_publisher', t, 'SELECT') OR has_table_privilege('yy_media_publisher', t, 'INSERT')
       OR has_table_privilege('yy_media_publisher', t, 'UPDATE') OR has_table_privilege('yy_media_publisher', t, 'DELETE') THEN
      RAISE EXCEPTION 'h02-j self-check: yy_media_publisher must not access % directly', t;
    END IF;
  END LOOP;
END;
$$;
