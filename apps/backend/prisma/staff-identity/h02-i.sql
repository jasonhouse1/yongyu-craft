-- WO-H02-HERO-INTEGRATION-01 · I-A: H02 reinforcement (SQL candidate; not a migration).
--
-- Installed as yy_identity_owner after h02-b..g. h02-b..g are a frozen baseline (h02-sql-baseline.json): every change
-- to their objects lives here, as CREATE OR REPLACE (same signature) or new objects.
--
-- GPT ruling (#56 comment 7618898948), I-A items handled in this file:
--   I-A3  F finish checks session, CSRF and intent ownership BEFORE the challenge is consumed: a caller that cannot
--         present the proposing session and its CSRF token can no longer burn somebody else's step-up challenge.
--   I-A4  Authorization security generation: identity.staff_security_epoch(staff) = the latest status change, role
--         revocation or passkey revocation of that staff member (clock time). A step-up grant created before the
--         actor's epoch is stale; a dual-approval request filed before the requester's epoch cannot be executed —
--         revoking and re-granting the requester's role, suspending and reactivating them, or recovering their account
--         never revives an old request. The requester's qualifying role must also predate the request.
--   I-A5  Self-service extra passkey (passkey.add_own): a one-time step-up grant, then a register ceremony bound to that
--         grant; the session and CSRF token are checked before the challenge is consumed.
--   I-A6  Controlled role revocation (identity.role.revoke): one identity manager with a step-up grant; never self; the
--         last active holder of identity_admin / identity_approver cannot be removed online (offline owner only).
--   I-A7  service_token insert guard v2: recomputes req from the confirmed intent, requires that the grant was consumed
--         by this very transaction, that the session belongs to the staff member, and that iat/exp are the issuing
--         instant + exactly 60 s. This is a consistency guard against the service role and against mistakes; it does
--         NOT make the table tamper-proof against yy_identity_owner (an owner can disable triggers). See the I-A doc.

SET search_path = identity, pg_catalog;

-- ═══════════════════════════ 1. Operation catalog (adds passkey.add_own, identity.role.revoke) ═══════════════
CREATE OR REPLACE FUNCTION identity.op_permission(p_action text) RETURNS text
  LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE p_action
    WHEN 'identity.enrollment.issue'          THEN 'identity.staff.manage'
    WHEN 'identity.staff.suspended'           THEN 'identity.staff.manage'
    WHEN 'identity.staff.offboarded'          THEN 'identity.staff.manage'
    WHEN 'identity.session.revoke'            THEN 'identity.session.revoke'
    WHEN 'identity.credential.revoke'         THEN 'identity.credential.revoke'
    WHEN 'identity.role.grant'                THEN 'identity.role.grant'
    WHEN 'identity.role.revoke'               THEN 'identity.role.grant'
    WHEN 'identity.role_grant.request'        THEN 'identity.role.grant'
    WHEN 'identity.account_recovery.request'  THEN 'identity.staff.manage'
    WHEN 'identity.staff_reactivate.request'  THEN 'identity.staff.manage'
    WHEN 'identity.approval.approve'          THEN 'identity.role.approve'
    WHEN 'passkey.revoke_own'                 THEN ''
    WHEN 'passkey.add_own'                    THEN ''
    WHEN 'content.hero.publish'               THEN 'content.hero.publish'
    WHEN 'content.hero.rollback'              THEN 'content.hero.publish'
    WHEN 'content.hero.takedown'              THEN 'content.hero.takedown'
  END
$$;

-- ═══════════════════════════ 2. Security generation (I-A4) ═══════════════════════════════════
-- staff_guard (h02-b) stamps status_at with now(), i.e. the start of the changing transaction. A transaction that
-- started earlier but obtained the staff lock later would then stamp a time *before* work that was already committed.
-- This trigger runs after staff_guard (trigger names fire in order) and restamps with the clock after the row lock.
CREATE FUNCTION identity.staff_status_clock() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.status <> OLD.status THEN NEW.status_at := clock_timestamp() AT TIME ZONE 'UTC'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER staff_zz_status_clock BEFORE UPDATE ON identity.staff
  FOR EACH ROW EXECUTE FUNCTION identity.staff_status_clock();

-- Latest security-relevant change of a staff member (status change, role revocation, passkey revocation).
-- Role and passkey revocations are stamped with clock_timestamp() under the staff lock by every writer.
CREATE FUNCTION identity.staff_security_epoch(p_staff text) RETURNS timestamp
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT greatest(s.status_at,
                  (SELECT max(r.revoked_at) FROM identity.staff_role r WHERE r.staff_id = s.id),
                  (SELECT max(c.revoked_at) FROM identity.staff_credential c WHERE c.staff_id = s.id))
    FROM identity.staff s WHERE s.id = p_staff
$$;

-- grant_consume v3 (same contract as h02-f): additionally stale when the actor's security generation moved after the
-- grant was issued.
CREATE OR REPLACE FUNCTION identity.grant_consume(p_ss identity.staff_session, p_grant_id bigint, p_permission text, p_action text,
                                                  p_target text, p_params jsonb, p_request_id text, p_version integer)
  RETURNS text LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  g identity.step_up_grant%ROWTYPE;
  cred_revoked timestamp;
BEGIN
  IF p_grant_id IS NULL THEN RETURN 'step_up_required'; END IF;
  SELECT * INTO g FROM identity.step_up_grant WHERE id = p_grant_id FOR UPDATE;
  IF g.id IS NULL OR g.session_hash <> p_ss.id_hash THEN RETURN 'step_up_mismatch'; END IF;
  IF g.consumed_at IS NOT NULL THEN RETURN 'step_up_used'; END IF;
  IF g.op_digest <> identity.op_digest_v1(g.intent_id, identity.deployment_env(), p_ss.id_hash, p_ss.staff_id, p_action, p_target,
                                          p_params, p_request_id, p_version) THEN
    RETURN 'step_up_mismatch';
  END IF;
  IF clock_timestamp() AT TIME ZONE 'UTC' >= g.expires_at THEN RETURN 'step_up_expired'; END IF;
  SELECT c.revoked_at INTO cred_revoked FROM identity.staff_credential c WHERE c.id = g.credential_id;
  IF cred_revoked IS NOT NULL THEN RETURN 'step_up_stale'; END IF;
  IF identity.staff_security_epoch(p_ss.staff_id) > g.created_at THEN RETURN 'step_up_stale'; END IF;
  IF p_permission <> '' AND NOT EXISTS (
       SELECT 1 FROM identity.staff_role sr JOIN identity.role_permission rp ON rp.role_key = sr.role_key
        WHERE sr.staff_id = p_ss.staff_id AND sr.revoked_at IS NULL AND rp.permission_key = p_permission
          AND sr.granted_at <= g.created_at) THEN
    RETURN 'step_up_stale';
  END IF;
  UPDATE identity.step_up_grant SET consumed_at = clock_timestamp() AT TIME ZONE 'UTC' WHERE id = g.id;
  RETURN NULL;
END;
$$;

-- ═══════════════════════════ 3. Lock-free prechecks (I-A3) ═══════════════════════════════════
-- Read-only and lock-free on purpose: they run before the challenge is consumed (the global lock order puts the
-- challenge first), so they only gate the burn. Every condition is checked again under locks afterwards.
CREATE FUNCTION identity.session_peek(p_session_hash text, p_csrf_hash text) RETURNS text
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT x.staff_id FROM identity.staff_session x
    JOIN identity.staff s ON s.id = x.staff_id
    JOIN identity.staff_credential c ON c.id = x.credential_id
   WHERE p_session_hash ~ '^[0-9a-f]{64}$' AND x.id_hash = p_session_hash
     AND p_csrf_hash ~ '^[0-9a-f]{64}$' AND x.csrf_hash = p_csrf_hash
     AND x.revoked_at IS NULL AND c.revoked_at IS NULL AND s.status = 'active'
     AND clock_timestamp() AT TIME ZONE 'UTC' < x.absolute_expires_at
     AND clock_timestamp() AT TIME ZONE 'UTC' < x.last_seen_at + interval '30 minutes'
$$;

CREATE FUNCTION identity.step_up_precheck(p_session_hash text, p_csrf_hash text, p_intent_id text) RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT identity.session_peek(p_session_hash, p_csrf_hash) IS NOT NULL
     AND EXISTS (SELECT 1 FROM identity.op_intent i
                  WHERE i.id = p_intent_id AND i.session_hash = p_session_hash AND i.confirmed_at IS NULL
                    AND clock_timestamp() AT TIME ZONE 'UTC' < i.expires_at)
$$;

-- step_up_finish v2: identical to h02-f except the precheck before the challenge is consumed.
CREATE OR REPLACE FUNCTION identity.step_up_finish(p_session_hash text, p_csrf_hash text, p_intent_id text, p_challenge_hash text,
                                                   p_credential_id text, p_new_count bigint, p_user_verified boolean, p_user_handle bytea)
  RETURNS TABLE (ok boolean, reason text, grant_id bigint, expires_at timestamptz)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '3s' AS $$
DECLARE
  it_digest text;
  ch_staff text;
  ch_exp timestamp;
  actor text;
  owner_id text;
  c identity.staff_credential%ROWTYPE;
  ss identity.staff_session%ROWTYPE;
  it identity.op_intent%ROWTYPE;
  s identity.staff%ROWTYPE;
  why text;
  now_utc timestamp;
  gid bigint;
BEGIN
  PERFORM identity.txn_guard();
  IF NOT identity.step_up_precheck(p_session_hash, p_csrf_hash, p_intent_id) THEN
    PERFORM identity.audit_write('system:identity_svc', 'step_up.finish', left(p_intent_id, 120), 'deny', '{"reason":"precheck_failed"}');
    RETURN QUERY SELECT false, 'precheck_failed', NULL::bigint, NULL::timestamptz; RETURN;
  END IF;
  SELECT i.digest INTO it_digest FROM identity.op_intent i WHERE i.id = p_intent_id;               -- immutable
  SELECT x.staff_id, x.expires_at INTO ch_staff, ch_exp FROM identity.challenge_consume(p_challenge_hash, 'step_up', it_digest) x;
  SELECT x.staff_id INTO actor FROM identity.staff_session x WHERE x.id_hash = p_session_hash;        -- immutable
  IF actor IS NOT NULL THEN
    s := identity.staff_lock(actor, true);
    SELECT cr.staff_id INTO owner_id FROM identity.staff_credential cr WHERE cr.credential_id = p_credential_id;
    IF owner_id = actor THEN
      SELECT * INTO c FROM identity.staff_credential WHERE credential_id = p_credential_id FOR UPDATE;
    END IF;
  END IF;
  ss := identity.session_lock(p_session_hash, true);
  IF ss.id_hash IS NULL THEN why := 'session_invalid';
  ELSIF NOT identity.session_csrf_ok(ss, p_csrf_hash, 'step_up.finish') THEN why := 'csrf_invalid';
  END IF;
  IF why IS NULL THEN
    SELECT * INTO it FROM identity.op_intent WHERE id = p_intent_id FOR UPDATE;
    now_utc := clock_timestamp() AT TIME ZONE 'UTC';
    IF ch_exp IS NULL OR ch_staff IS DISTINCT FROM ss.staff_id OR now_utc >= ch_exp THEN why := 'challenge_invalid';
    ELSIF it.id IS NULL OR it.session_hash <> ss.id_hash THEN why := 'intent_invalid';
    ELSIF it.confirmed_at IS NOT NULL THEN why := 'intent_used';
    ELSIF now_utc >= it.expires_at THEN why := 'intent_expired';
    ELSIF c.id IS NULL THEN why := 'credential_unknown';
    ELSIF c.revoked_at IS NOT NULL THEN why := 'credential_revoked';
    ELSIF p_user_verified IS NOT TRUE THEN why := 'user_verification_required';
    ELSIF p_user_handle IS NOT NULL AND p_user_handle IS DISTINCT FROM s.webauthn_handle THEN why := 'user_handle_mismatch';
    ELSIF p_new_count IS NULL OR p_new_count < 0 THEN why := 'counter_invalid';
    ELSIF (p_new_count > 0 OR c.sign_count > 0) AND p_new_count <= c.sign_count THEN why := 'counter_regression';
    END IF;
  END IF;
  IF why IS NOT NULL THEN
    PERFORM identity.audit_write(CASE WHEN ss.staff_id IS NULL THEN 'system:identity_svc' ELSE 'user:' || ss.staff_id END,
      'step_up.finish', left(p_intent_id, 120), 'deny', jsonb_build_object('reason', why));
    RETURN QUERY SELECT false, why, NULL::bigint, NULL::timestamptz; RETURN;
  END IF;
  UPDATE identity.staff_credential SET sign_count = greatest(c.sign_count, p_new_count), last_used_at = now_utc WHERE id = c.id;
  UPDATE identity.staff_session SET step_up_at = now_utc WHERE id_hash = ss.id_hash;
  UPDATE identity.op_intent SET confirmed_at = now_utc WHERE id = it.id;
  INSERT INTO identity.step_up_grant(session_hash, op_digest, created_at, expires_at, intent_id, credential_id, challenge_hash)
  VALUES (ss.id_hash, it.digest, now_utc, now_utc + interval '5 minutes', it.id, c.id, p_challenge_hash)
  RETURNING id INTO gid;
  PERFORM identity.audit_write('user:' || ss.staff_id, 'step_up.finish', it.id, 'allow',
    jsonb_build_object('action', it.action, 'grant', gid, 'credential', c.id));
  RETURN QUERY SELECT true, NULL::text, gid, (now_utc + interval '5 minutes') AT TIME ZONE 'UTC';
END;
$$;

-- ═══════════════════════════ 4. Dual approval: requester security generation (I-A4) ═══════════════════
-- approval_request_approve v2: identical to h02-f except the requester check, which now also requires that the
-- requester's security generation did not move after the request and that the qualifying role predates the request.
CREATE OR REPLACE FUNCTION identity.approval_request_approve(p_session_hash text, p_csrf_hash text, p_request_id text, p_token_hash text, p_grant_id bigint)
  RETURNS TABLE (ok boolean, reason text, enrollment_id text, expires_at timestamptz)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '3s' AS $$
DECLARE
  r0 identity.approval_request%ROWTYPE;
  r identity.approval_request%ROWTYPE;
  ss identity.staff_session%ROWTYPE;
  t identity.staff%ROWTYPE;
  why text;
  now_utc timestamp;
  enr text;
  exp timestamp;
  c record;
BEGIN
  PERFORM identity.txn_guard();
  SELECT * INTO r0 FROM identity.approval_request x WHERE x.id = p_request_id;  -- content is immutable
  IF r0.id IS NULL THEN
    PERFORM identity.audit_write('system:identity_svc', 'identity.approval.approve', left(p_request_id, 120), 'deny', '{"reason":"request_invalid"}');
    RETURN QUERY SELECT false, 'denied', NULL::text, NULL::timestamptz; RETURN;
  END IF;
  ss := identity.authorize(p_session_hash, p_csrf_hash, true, 'identity.role.approve', 'identity.approval.approve',
                           r0.target_staff, r0.id,
                           jsonb_build_object('kind', r0.kind, 'target_staff', r0.target_staff, 'role_key', r0.role_key,
                                              'reason', r0.reason, 'requested_by', r0.requested_by, 'content_digest', r0.content_digest),
                           r0.id, r0.version, p_grant_id, r0.requested_by);
  IF ss.id_hash IS NULL THEN RETURN QUERY SELECT false, 'denied', NULL::text, NULL::timestamptz; RETURN; END IF;
  SELECT * INTO r FROM identity.approval_request WHERE id = r0.id FOR UPDATE;
  SELECT * INTO t FROM identity.staff WHERE id = r.target_staff;  -- locked exclusively by authorize
  now_utc := clock_timestamp() AT TIME ZONE 'UTC';
  IF r.status <> 'pending' THEN why := 'request_closed';
  ELSIF now_utc >= r.expires_at THEN why := 'request_expired';
  ELSIF ss.staff_id = r.requested_by THEN why := 'self_approval';
  ELSIF ss.staff_id = r.target_staff THEN why := 'self_target';
  ELSIF r.content_digest <> identity.approval_content_digest(r.id, r.kind, r.target_staff, r.role_key, r.reason, r.requested_by, r.version, r.env)
        OR r.env <> identity.deployment_env() THEN why := 'request_invalid';
  ELSIF identity.staff_security_epoch(r.requested_by) > r.requested_at
        OR NOT EXISTS (SELECT 1 FROM identity.staff s
                         JOIN identity.staff_role sr ON sr.staff_id = s.id AND sr.revoked_at IS NULL
                         JOIN identity.role_permission rp ON rp.role_key = sr.role_key
                        WHERE s.id = r.requested_by AND s.status = 'active'
                          AND rp.permission_key = identity.approval_kind_permission(r.kind)
                          AND sr.granted_at <= r.requested_at) THEN
    why := 'requester_ineligible';
  ELSIF r.kind = 'role_grant' AND (t.status <> 'active'
        OR EXISTS (SELECT 1 FROM identity.staff_role WHERE staff_id = t.id AND role_key = r.role_key AND revoked_at IS NULL)) THEN
    why := 'target_invalid';
  ELSIF r.kind = 'account_recovery' AND t.status <> 'active' THEN why := 'target_invalid';
  ELSIF r.kind = 'account_recovery' AND (p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$') THEN why := 'token_malformed';
  ELSIF r.kind = 'staff_reactivate' AND t.status <> 'suspended' THEN why := 'target_invalid';
  END IF;
  IF why IS NOT NULL THEN
    PERFORM identity.audit_write('user:' || ss.staff_id, 'identity.approval.approve', r.id, 'deny', jsonb_build_object('reason', why));
    RETURN QUERY SELECT false, why, NULL::text, NULL::timestamptz; RETURN;
  END IF;
  IF r.kind = 'role_grant' THEN
    INSERT INTO identity.staff_role(id, staff_id, role_key, granted_by, approved_by)
    VALUES (identity.new_id('grt'), t.id, r.role_key, 'user:' || r.requested_by, 'user:' || ss.staff_id);
  ELSIF r.kind = 'account_recovery' THEN
    FOR c IN SELECT x.id FROM identity.staff_credential x WHERE x.staff_id = t.id AND x.revoked_at IS NULL ORDER BY x.id LOOP
      PERFORM identity.credential_revoke_core('user:' || ss.staff_id, c.id, 'account_recovery');
    END LOOP;
    UPDATE identity.staff_session SET revoked_at = now_utc, revoke_reason = 'admin_revoke' WHERE staff_id = t.id AND revoked_at IS NULL;
    UPDATE identity.staff_enrollment SET revoked_at = now_utc WHERE staff_id = t.id AND consumed_at IS NULL AND revoked_at IS NULL;
    enr := identity.new_id('enr');
    exp := now_utc + interval '24 hours';
    INSERT INTO identity.staff_enrollment(id, staff_id, token_hash, issued_by, issued_at, expires_at)
    VALUES (enr, t.id, p_token_hash, 'user:' || r.requested_by, now_utc, exp);
  ELSE
    UPDATE identity.staff SET status = 'active' WHERE id = t.id;
  END IF;
  UPDATE identity.approval_request SET status = 'executed', approved_by = ss.staff_id, approve_grant_id = p_grant_id, executed_at = now_utc
   WHERE id = r.id;
  PERFORM identity.audit_write('user:' || ss.staff_id, 'identity.approval.approve', r.id, 'allow',
    jsonb_build_object('kind', r.kind, 'target', t.id, 'role', r.role_key, 'requested_by', r.requested_by, 'enrollment', enr));
  RETURN QUERY SELECT true, NULL::text, enr, exp AT TIME ZONE 'UTC';
END;
$$;

-- ═══════════════════════════ 5. Self-service extra passkey (I-A5) ═══════════════════════════════
-- Begin: consumes a passkey.add_own grant (target = the actor's own staff id) and creates a 5-minute register
-- challenge bound to that grant's operation digest. A cancelled ceremony needs a new step-up.
CREATE FUNCTION identity.passkey_add_own_begin(p_session_hash text, p_csrf_hash text, p_grant_id bigint, p_challenge_hash text)
  RETURNS TABLE (ok boolean, reason text, user_handle bytea, display_name text, exclude_credential_ids text[])
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '3s' AS $$
DECLARE
  ss identity.staff_session%ROWTYPE;
  s identity.staff%ROWTYPE;
  dg text;
  why text;
  now_utc timestamp;
BEGIN
  PERFORM identity.txn_guard();
  PERFORM identity.challenge_sweep();
  ss := identity.session_lock(p_session_hash, true);
  IF ss.id_hash IS NULL OR NOT identity.session_csrf_ok(ss, p_csrf_hash, 'passkey.add_own') THEN
    RETURN QUERY SELECT false, 'denied', NULL::bytea, NULL::text, NULL::text[]; RETURN;
  END IF;
  IF p_challenge_hash IS NULL OR p_challenge_hash !~ '^[0-9a-f]{64}$' THEN why := 'challenge_malformed';
  ELSIF (SELECT count(*) FROM identity.staff_credential c WHERE c.staff_id = ss.staff_id AND c.revoked_at IS NULL) >= 10 THEN
    why := 'too_many_credentials';
  ELSE
    why := identity.grant_consume(ss, p_grant_id, '', 'passkey.add_own', ss.staff_id, '{}'::jsonb, NULL, 1);
  END IF;
  IF why IS NOT NULL THEN
    PERFORM identity.audit_write('user:' || ss.staff_id, 'passkey.add_own', ss.staff_id, 'deny', jsonb_build_object('reason', why));
    RETURN QUERY SELECT false, why, NULL::bytea, NULL::text, NULL::text[]; RETURN;
  END IF;
  SELECT g.op_digest INTO dg FROM identity.step_up_grant g WHERE g.id = p_grant_id;
  SELECT * INTO s FROM identity.staff WHERE id = ss.staff_id;
  now_utc := clock_timestamp() AT TIME ZONE 'UTC';
  INSERT INTO identity.webauthn_challenge(challenge_hash, purpose, staff_id, binding, created_at, expires_at)
  VALUES (p_challenge_hash, 'register', s.id, dg, now_utc, now_utc + interval '5 minutes');
  PERFORM identity.audit_write('user:' || s.id, 'passkey.add_own.begin', s.id, 'allow', jsonb_build_object('grant', p_grant_id));
  RETURN QUERY SELECT true, NULL::text, s.webauthn_handle, s.display_name,
    coalesce((SELECT array_agg(c.credential_id ORDER BY c.created_at) FROM identity.staff_credential c
               WHERE c.staff_id = s.id AND c.revoked_at IS NULL), '{}');
END;
$$;

-- The binding of an add_own challenge: the digest of a consumed passkey.add_own grant of this session
CREATE FUNCTION identity.add_own_binding(p_session_hash text, p_grant_id bigint) RETURNS text
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT g.op_digest FROM identity.step_up_grant g JOIN identity.op_intent i ON i.id = g.intent_id
   WHERE g.id = p_grant_id AND g.session_hash = p_session_hash AND g.consumed_at IS NOT NULL AND i.action = 'passkey.add_own'
$$;

-- Finish: after the service verified the attestation. Session + CSRF are checked before the challenge is consumed.
CREATE FUNCTION identity.passkey_add_own_finish(p_session_hash text, p_csrf_hash text, p_grant_id bigint, p_challenge_hash text,
    p_credential_id text, p_public_key bytea, p_algorithm integer, p_sign_count bigint, p_transports text[],
    p_user_verified boolean, p_label text)
  RETURNS TABLE (ok boolean, reason text, credential_pk text)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '3s' AS $$
DECLARE
  dg text;
  ch_staff text;
  ch_exp timestamp;
  ss identity.staff_session%ROWTYPE;
  why text;
  new_pk text := identity.new_id('crd');
BEGIN
  PERFORM identity.txn_guard();
  IF identity.session_peek(p_session_hash, p_csrf_hash) IS NULL THEN
    PERFORM identity.audit_write('system:identity_svc', 'passkey.add_own', NULL, 'deny', '{"reason":"precheck_failed"}');
    RETURN QUERY SELECT false, 'precheck_failed', NULL::text; RETURN;
  END IF;
  dg := identity.add_own_binding(p_session_hash, p_grant_id);
  SELECT x.staff_id, x.expires_at INTO ch_staff, ch_exp FROM identity.challenge_consume(p_challenge_hash, 'register', dg) x;
  ss := identity.session_lock(p_session_hash, true);
  IF ss.id_hash IS NULL THEN why := 'session_invalid';
  ELSIF NOT identity.session_csrf_ok(ss, p_csrf_hash, 'passkey.add_own') THEN why := 'csrf_invalid';
  ELSIF dg IS NULL OR ch_staff IS DISTINCT FROM ss.staff_id OR clock_timestamp() AT TIME ZONE 'UTC' >= ch_exp THEN why := 'challenge_invalid';
  ELSIF p_user_verified IS NOT TRUE THEN why := 'user_verification_required';
  ELSIF p_algorithm IS NULL OR p_algorithm NOT IN (-7, -8, -257) THEN why := 'algorithm_unsupported';
  ELSIF (SELECT count(*) FROM identity.staff_credential c WHERE c.staff_id = ss.staff_id AND c.revoked_at IS NULL) >= 10 THEN
    why := 'too_many_credentials';
  END IF;
  IF why IS NULL THEN
    BEGIN
      INSERT INTO identity.staff_credential(id, staff_id, credential_id, public_key, algorithm, sign_count, transports, label)
      VALUES (new_pk, ss.staff_id, p_credential_id, p_public_key, p_algorithm, p_sign_count, coalesce(p_transports, '{}'), p_label);
    EXCEPTION
      WHEN unique_violation THEN why := 'credential_exists';
      WHEN check_violation THEN why := 'credential_malformed';
    END;
  END IF;
  IF why IS NOT NULL THEN
    PERFORM identity.audit_write(CASE WHEN ss.staff_id IS NULL THEN 'system:identity_svc' ELSE 'user:' || ss.staff_id END,
      'passkey.add_own', NULL, 'deny', jsonb_build_object('reason', why));
    RETURN QUERY SELECT false, why, NULL::text; RETURN;
  END IF;
  PERFORM identity.audit_write('user:' || ss.staff_id, 'passkey.add_own', new_pk, 'allow',
    jsonb_build_object('grant', p_grant_id, 'algorithm', p_algorithm));
  RETURN QUERY SELECT true, NULL::text, new_pk;
END;
$$;

-- Verification failed in the service: burn the add_own challenge, only for the session that owns the grant
CREATE FUNCTION identity.passkey_add_own_abort(p_session_hash text, p_csrf_hash text, p_grant_id bigint, p_challenge_hash text, p_reason text)
  RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '3s' AS $$
DECLARE
  ss identity.staff_session%ROWTYPE;
  n int;
BEGIN
  PERFORM identity.txn_guard();
  IF p_reason NOT IN ('verification_failed', 'response_malformed') THEN
    RAISE EXCEPTION 'invalid abort reason' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  ss := identity.session_lock(p_session_hash, false);
  IF ss.id_hash IS NULL OR NOT identity.session_csrf_ok(ss, p_csrf_hash, 'passkey.add_own') THEN RETURN false; END IF;
  UPDATE identity.webauthn_challenge SET consumed_at = clock_timestamp() AT TIME ZONE 'UTC'
   WHERE challenge_hash = p_challenge_hash AND purpose = 'register' AND staff_id = ss.staff_id AND consumed_at IS NULL
     AND binding = identity.add_own_binding(p_session_hash, p_grant_id);
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM identity.audit_write('user:' || ss.staff_id, 'passkey.add_own', NULL, 'deny', jsonb_build_object('reason', p_reason, 'burned', n = 1));
  RETURN n = 1;
END;
$$;

-- ═══════════════════════════ 6. Controlled role revocation (I-A6) ═══════════════════════════════
CREATE FUNCTION identity.staff_role_revoke(p_session_hash text, p_csrf_hash text, p_target_staff text, p_role_key text, p_grant_id bigint)
  RETURNS TABLE (ok boolean, reason text)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '3s' AS $$
DECLARE
  ss identity.staff_session%ROWTYPE;
  rid text;
  why text;
BEGIN
  PERFORM identity.txn_guard();
  ss := identity.authorize(p_session_hash, p_csrf_hash, true, 'identity.role.grant', 'identity.role.revoke', p_target_staff, p_target_staff,
                           jsonb_build_object('role_key', p_role_key), NULL, 1, p_grant_id);
  IF ss.id_hash IS NULL THEN RETURN QUERY SELECT false, 'denied'; RETURN; END IF;
  -- target staff row is held exclusively (authorize): its role rows are serialized behind it
  SELECT sr.id INTO rid FROM identity.staff_role sr WHERE sr.staff_id = p_target_staff AND sr.role_key = p_role_key AND sr.revoked_at IS NULL FOR UPDATE;
  IF p_target_staff = ss.staff_id THEN why := 'self_target';
  ELSIF rid IS NULL THEN why := 'not_granted';
  ELSIF p_role_key IN ('identity_admin', 'identity_approver') AND NOT EXISTS (
          SELECT 1 FROM identity.staff_role o JOIN identity.staff s ON s.id = o.staff_id AND s.status = 'active'
           WHERE o.role_key = p_role_key AND o.revoked_at IS NULL AND o.staff_id <> p_target_staff) THEN
    why := 'last_holder';
  END IF;
  IF why IS NOT NULL THEN
    PERFORM identity.audit_write('user:' || ss.staff_id, 'identity.role.revoke', p_target_staff, 'deny', jsonb_build_object('reason', why, 'role', p_role_key));
    RETURN QUERY SELECT false, why; RETURN;
  END IF;
  UPDATE identity.staff_role SET revoked_at = clock_timestamp() AT TIME ZONE 'UTC', revoked_by = 'user:' || ss.staff_id WHERE id = rid;
  PERFORM identity.audit_write('user:' || ss.staff_id, 'identity.role.revoke', p_target_staff, 'allow', jsonb_build_object('role', p_role_key));
  RETURN QUERY SELECT true, NULL::text;
END;
$$;

-- ═══════════════════════════ 7. service_token insert guard v2 (I-A7) ═══════════════════════════
CREATE OR REPLACE FUNCTION identity.service_token_insert_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  now_utc timestamp := clock_timestamp() AT TIME ZONE 'UTC';
  this_xid text := (pg_current_xact_id()::text::numeric % 4294967296)::text;
BEGIN
  IF NOT EXISTS (
       SELECT 1 FROM identity.step_up_grant g
         JOIN identity.op_intent i ON i.id = g.intent_id
         JOIN identity.staff_session s ON s.id_hash = g.session_hash
        WHERE g.id = NEW.grant_id AND g.session_hash = NEW.session_hash AND s.staff_id = NEW.staff_id
          AND g.consumed_at IS NOT NULL AND g.xmin::text = this_xid          -- consumed by this very transaction
          AND g.op_digest = i.digest AND i.confirmed_at IS NOT NULL
          AND i.actor = NEW.staff_id AND i.action = 'content.hero.' || NEW.op AND i.target = NEW.target
          AND i.env = NEW.env AND NEW.env = identity.deployment_env()
          AND NEW.req = identity.service_request_digest_v1(NEW.op, NEW.target, i.params)) THEN
    RAISE EXCEPTION 'service token must be backed by a grant consumed in this transaction for this exact request' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.issued_at > now_utc OR NEW.issued_at < date_trunc('second', now_utc) - interval '1 second'
     OR NEW.expires_at <> NEW.issued_at + interval '60 seconds' THEN
    RAISE EXCEPTION 'service token times must be the issuing instant and exactly 60 seconds' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM identity.token_signing_key k WHERE k.kid = NEW.kid AND k.activated_at <= now_utc
                    AND k.retired_at IS NULL AND k.revoked_at IS NULL) THEN
    RAISE EXCEPTION 'service token must use an active signing key' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

-- ═══════════════════════════ 8. Privileges ═══════════════════════════════════════════
REVOKE ALL ON ALL TABLES IN SCHEMA identity FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA identity FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA identity FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
  identity.passkey_add_own_begin(text, text, bigint, text),
  identity.passkey_add_own_finish(text, text, bigint, text, text, bytea, integer, bigint, text[], boolean, text),
  identity.passkey_add_own_abort(text, text, bigint, text, text),
  identity.staff_role_revoke(text, text, text, text, bigint)
TO yy_identity_svc;

-- ═══════════════════════════ 9. Install-time self-check (supersedes h02-g §9) ═══════════════════════
DO $$
DECLARE
  f record;
  t record;
  allowed text[] := ARRAY['passkey_registration_begin', 'passkey_registration_finish', 'passkey_login_begin',
                          'passkey_login_credential', 'passkey_login_finish', 'passkey_challenge_burn',
                          'session_validate', 'session_logout', 'session_logout_all', 'session_revoke_own_credential',
                          'rbac_authorize', 'staff_whoami', 'staff_enrollment_issue', 'staff_set_status',
                          'staff_sessions_revoke', 'credential_revoke_other',
                          'step_up_propose', 'step_up_intent_view', 'step_up_begin', 'step_up_finish', 'step_up_abort',
                          'staff_role_grant', 'approval_request_create', 'approval_request_list', 'approval_request_approve',
                          'service_token_issue',
                          'passkey_add_own_begin', 'passkey_add_own_finish', 'passkey_add_own_abort', 'staff_role_revoke'];
BEGIN
  IF (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'identity'::regnamespace
        AND p.proname = ANY (allowed || ARRAY['token_public_keys'])) <> array_length(allowed, 1) + 1 THEN
    RAISE EXCEPTION 'h02-i self-check: every service / key-read function must exist exactly once';
  END IF;
  IF (SELECT count(*) FROM pg_trigger g WHERE g.tgrelid = 'identity.staff'::regclass AND NOT g.tgisinternal
        AND g.tgname IN ('staff_guard', 'staff_zz_status_clock')) <> 2 THEN
    RAISE EXCEPTION 'h02-i self-check: staff status clock trigger missing';
  END IF;
  FOR f IN SELECT p.oid, p.proname, p.prosecdef, p.proowner::regrole::text AS owner, coalesce(p.proconfig, '{}') AS cfg
             FROM pg_proc p WHERE p.pronamespace = 'identity'::regnamespace LOOP
    IF has_function_privilege('yy_identity_svc', f.oid, 'EXECUTE') <> (f.proname = ANY (allowed)) THEN
      RAISE EXCEPTION 'h02-i self-check: yy_identity_svc EXECUTE on % is wrong', f.proname;
    END IF;
    IF has_function_privilege('yy_identity_keyread', f.oid, 'EXECUTE') <> (f.proname = 'token_public_keys') THEN
      RAISE EXCEPTION 'h02-i self-check: yy_identity_keyread EXECUTE on % is wrong', f.proname;
    END IF;
    IF has_function_privilege('public', f.oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'h02-i self-check: PUBLIC must not execute %', f.proname;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yy_app') AND has_function_privilege('yy_app', f.oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'h02-i self-check: yy_app must not execute %', f.proname;
    END IF;
    IF f.prosecdef AND NOT (f.proname = ANY (allowed) OR f.proname IN ('credential_revoke', 'token_public_keys')) THEN
      RAISE EXCEPTION 'h02-i self-check: unexpected SECURITY DEFINER %', f.proname;
    END IF;
    IF f.owner <> 'yy_identity_owner' THEN
      RAISE EXCEPTION 'h02-i self-check: % must be owned by yy_identity_owner', f.proname;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM unnest(f.cfg) c WHERE c LIKE 'search_path=%pg_temp') THEN
      RAISE EXCEPTION 'h02-i self-check: % must pin search_path with pg_temp last', f.proname;
    END IF;
    IF f.prosecdef AND f.proname <> 'credential_revoke' AND NOT ('lock_timeout=3s' = ANY (f.cfg)) THEN
      RAISE EXCEPTION 'h02-i self-check: % must carry lock_timeout', f.proname;
    END IF;
  END LOOP;
  FOR t IN SELECT c.oid::regclass AS rel, c.relname FROM pg_class c WHERE c.relnamespace = 'identity'::regnamespace AND c.relkind = 'r' LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_trigger g WHERE g.tgrelid = t.rel AND (g.tgtype & 32) <> 0) THEN
      RAISE EXCEPTION 'h02-i self-check: % has no TRUNCATE guard', t.relname;
    END IF;
    IF has_table_privilege('yy_identity_svc', t.rel, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
       OR has_table_privilege('yy_identity_keyread', t.rel, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN
      RAISE EXCEPTION 'h02-i self-check: svc / keyread must not access % directly', t.relname;
    END IF;
  END LOOP;
END;
$$;
