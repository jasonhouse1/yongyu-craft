-- WO-H02-K06-IDENTITY-01 · H02-G: service-token issuance, public-key source, audit de-sensitization (B-F07)
--
-- Candidate SQL for the isolated MVP. Installed after h02-b..f by the throwaway-PostgreSQL CI only;
-- not a Prisma migration, not run against any shared database (identity cutover / migration remain HOLD).
--
-- Trust boundary (hero-slot R6 §3, GPT ruling):
--   - H02 holds the service-token signing PRIVATE key (outside the database: deployment secret, never stored here).
--   - The PUBLIC keys live only in identity.token_signing_key: the single trusted source for entry programs
--     (no second, deployment-maintained list). Entry programs read them through identity.token_public_keys()
--     as members of yy_identity_keyread; nothing else in the identity schema is visible to them.
--   - Keys are registered / retired / revoked only by the offline owner (offline_context()), each change audited.
--   - A token is issued only by consuming one step-up grant for exactly that operation (content.hero.publish|rollback|
--     takedown, target, params): one passkey confirmation → one token. The issuance row (jti) is written in the same
--     transaction, so an issued token is always traceable to the grant, the intent, the session and the passkey.
--   - The service passes its own public key; the database refuses to issue if it is not the active key for that kid
--     (a stale or foreign private key can never sign a token the entry programs would accept).
-- Lock order (extends the global order): token_signing_key (FOR SHARE, leaf) → staff → session → staff_role → op_intent
--   → step_up_grant → service_token. Key retire/revoke locks only the key row.
--
-- B-F07: audit rows may carry only ids, reasons and short enum-like values — never secrets, tokens, challenge/session
-- values or their hashes. audit_write normalizes the target; a BEFORE INSERT guard rejects any other detail shape.

-- ═══════════════════════════ 1. B-F07: audit de-sensitization ═══════════════════════════════════════
-- Target: an identity id (prefix_…), or a short lowercase key (role, slot, kid). Anything else (caller-supplied junk,
-- a pasted token, a 64-hex hash) is stored as 'redacted'.
CREATE FUNCTION identity.audit_safe_target(p_target text) RETURNS text
  LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE
    WHEN p_target IS NULL THEN NULL
    WHEN p_target ~ '^[a-z]{3}_[A-Za-z0-9]{16,32}$' THEN p_target
    WHEN p_target ~ '^[a-z][a-z0-9_.:-]{0,39}$' AND p_target !~ '[0-9a-f]{32}' THEN p_target
    ELSE 'redacted'
  END
$$;

CREATE OR REPLACE FUNCTION identity.audit_write(p_actor text, p_action text, p_target text, p_outcome text, p_detail jsonb)
  RETURNS void LANGUAGE sql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
  INSERT INTO identity.audit(actor, action, target, outcome, detail)
  VALUES (p_actor, p_action, identity.audit_safe_target(p_target), p_outcome, coalesce(p_detail, '{}'::jsonb))
$$;

-- Detail: allow-listed keys; scalar values only; strings short, charset-restricted, and not token- or hash-shaped.
CREATE FUNCTION identity.audit_detail_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  e record;
BEGIN
  IF NEW.target IS DISTINCT FROM identity.audit_safe_target(NEW.target) THEN
    RAISE EXCEPTION 'audit target must be an id or a short key (B-F07)' USING ERRCODE = 'check_violation';
  END IF;
  FOR e IN SELECT key, value FROM jsonb_each(NEW.detail) LOOP
    IF e.key NOT IN ('reason', 'action', 'permission', 'kind', 'role', 'role_key', 'target', 'target_staff', 'staff',
                     'requested_by', 'request', 'enrollment', 'credential', 'grant', 'algorithm', 'burned', 'from',
                     'sessions_revoked', 'session', 'jti', 'kid', 'aud', 'op') THEN
      RAISE EXCEPTION 'audit detail key % is not allowed (B-F07)', e.key USING ERRCODE = 'check_violation';
    END IF;
    IF jsonb_typeof(e.value) NOT IN ('string', 'number', 'boolean', 'null') THEN
      RAISE EXCEPTION 'audit detail % must be a scalar (B-F07)', e.key USING ERRCODE = 'check_violation';
    END IF;
    IF jsonb_typeof(e.value) = 'string' AND (
         e.value #>> '{}' !~ '^[A-Za-z0-9_.:-]{0,48}$'
         OR e.value #>> '{}' ~ '^[A-Za-z0-9_-]{40,}$'
         OR (e.value #>> '{}' ~ '[0-9a-f]{40}' )) THEN
      RAISE EXCEPTION 'audit detail % looks like a secret or is not a short value (B-F07)', e.key USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;
  RETURN NEW;
END;
$$;
CREATE TRIGGER audit_detail_guard BEFORE INSERT ON identity.audit FOR EACH ROW EXECUTE FUNCTION identity.audit_detail_guard();

-- ═══════════════════════════ 2. Operation catalog: content operations that need a service token ═══════════
CREATE OR REPLACE FUNCTION identity.op_permission(p_action text) RETURNS text
  LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE p_action
    WHEN 'identity.enrollment.issue'          THEN 'identity.staff.manage'
    WHEN 'identity.staff.suspended'           THEN 'identity.staff.manage'
    WHEN 'identity.staff.offboarded'          THEN 'identity.staff.manage'
    WHEN 'identity.session.revoke'            THEN 'identity.session.revoke'
    WHEN 'identity.credential.revoke'         THEN 'identity.credential.revoke'
    WHEN 'identity.role.grant'                THEN 'identity.role.grant'
    WHEN 'identity.role_grant.request'        THEN 'identity.role.grant'
    WHEN 'identity.account_recovery.request'  THEN 'identity.staff.manage'
    WHEN 'identity.staff_reactivate.request'  THEN 'identity.staff.manage'
    WHEN 'identity.approval.approve'          THEN 'identity.role.approve'
    WHEN 'passkey.revoke_own'                 THEN ''
    WHEN 'content.hero.publish'               THEN 'content.hero.publish'
    WHEN 'content.hero.rollback'              THEN 'content.hero.publish'
    WHEN 'content.hero.takedown'              THEN 'content.hero.takedown'
  END
$$;

-- ═══════════════════════════ 3. Public-key source (single trusted source) ═══════════════════════════════
CREATE TABLE identity.token_signing_key (
    kid           TEXT PRIMARY KEY CHECK (kid ~ '^h02-[a-z0-9-]{4,32}$'),
    alg           TEXT NOT NULL DEFAULT 'EdDSA' CHECK (alg = 'EdDSA'),
    public_key    TEXT NOT NULL UNIQUE CHECK (public_key ~ '^[A-Za-z0-9_-]{43}$'),   -- raw Ed25519 public key, base64url
    activated_at  TIMESTAMP(3) NOT NULL,
    retired_at    TIMESTAMP(3),     -- no new tokens from this instant; tokens issued before stay verifiable until exp
    revoked_at    TIMESTAMP(3),     -- compromise: nothing signed by this key is accepted any more
    created_at    TIMESTAMP(3) NOT NULL DEFAULT (clock_timestamp() AT TIME ZONE 'UTC'),
    CHECK (retired_at IS NULL OR retired_at >= activated_at)
);

-- Offline owner only; after insert only retire once / revoke once; never delete.
CREATE FUNCTION identity.token_signing_key_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NOT identity.offline_context() THEN
    RAISE EXCEPTION 'signing keys are managed offline only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'signing keys are never deleted' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.kid, NEW.alg, NEW.public_key, NEW.activated_at, NEW.created_at)
                          IS DISTINCT FROM (OLD.kid, OLD.alg, OLD.public_key, OLD.activated_at, OLD.created_at)
     OR TG_OP = 'UPDATE' AND OLD.retired_at IS NOT NULL AND NEW.retired_at IS DISTINCT FROM OLD.retired_at
     OR TG_OP = 'UPDATE' AND OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at THEN
    RAISE EXCEPTION 'signing key rows are immutable except one retire and one revoke' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'INSERT' AND (NEW.retired_at IS NOT NULL OR NEW.revoked_at IS NOT NULL) THEN
    RAISE EXCEPTION 'a new signing key starts active' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER token_signing_key_guard BEFORE INSERT OR UPDATE OR DELETE ON identity.token_signing_key
  FOR EACH ROW EXECUTE FUNCTION identity.token_signing_key_guard();

CREATE FUNCTION identity.token_signing_key_audit() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM identity.audit_write('bootstrap:offline',
    CASE WHEN TG_OP = 'INSERT' THEN 'token_key.register'
         WHEN NEW.revoked_at IS DISTINCT FROM OLD.revoked_at THEN 'token_key.revoke'
         ELSE 'token_key.retire' END,
    NEW.kid, 'allow', jsonb_build_object('kid', NEW.kid));
  RETURN NULL;
END;
$$;
CREATE TRIGGER token_signing_key_audit AFTER INSERT OR UPDATE ON identity.token_signing_key
  FOR EACH ROW EXECUTE FUNCTION identity.token_signing_key_audit();

-- ═══════════════════════════ 4. Issued tokens (append-only; one per consumed grant) ═══════════════════════
CREATE TABLE identity.service_token (
    jti           TEXT PRIMARY KEY CHECK (jti ~ '^[0-9a-f]{32}$'),
    kid           TEXT NOT NULL REFERENCES identity.token_signing_key(kid) ON DELETE RESTRICT,
    staff_id      TEXT NOT NULL REFERENCES identity.staff(id) ON DELETE RESTRICT,
    session_hash  TEXT NOT NULL REFERENCES identity.staff_session(id_hash) ON DELETE RESTRICT,
    grant_id      BIGINT NOT NULL UNIQUE REFERENCES identity.step_up_grant(id) ON DELETE RESTRICT,
    aud           TEXT NOT NULL CHECK (aud IN ('media-publish-service', 'media-takedown-service')),
    op            TEXT NOT NULL CHECK (op IN ('publish', 'rollback', 'takedown')),
    env           TEXT NOT NULL,
    target        TEXT NOT NULL CHECK (length(target) BETWEEN 1 AND 120),
    req           TEXT NOT NULL CHECK (req ~ '^[0-9a-f]{64}$'),
    issued_at     TIMESTAMP(3) NOT NULL,
    expires_at    TIMESTAMP(3) NOT NULL,
    CHECK ((op = 'takedown') = (aud = 'media-takedown-service')),
    CHECK (expires_at > issued_at AND expires_at - issued_at <= interval '60 seconds')
);
CREATE TRIGGER service_token_append_only BEFORE UPDATE OR DELETE ON identity.service_token
  FOR EACH ROW EXECUTE FUNCTION identity.append_only();

-- Every row must trace to a consumed grant of the same session, for the same operation, target and environment,
-- signed with a key that is active right now. (Owner inserts cannot fabricate an unbacked token row.)
CREATE FUNCTION identity.service_token_insert_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  now_utc timestamp := clock_timestamp() AT TIME ZONE 'UTC';
BEGIN
  IF NOT EXISTS (SELECT 1 FROM identity.step_up_grant g JOIN identity.op_intent i ON i.id = g.intent_id
                  WHERE g.id = NEW.grant_id AND g.session_hash = NEW.session_hash AND g.consumed_at IS NOT NULL
                    AND i.actor = NEW.staff_id AND i.action = 'content.hero.' || NEW.op AND i.target = NEW.target
                    AND i.env = NEW.env AND NEW.env = identity.deployment_env()) THEN
    RAISE EXCEPTION 'service token must be backed by a consumed grant for this exact operation' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM identity.token_signing_key k WHERE k.kid = NEW.kid AND k.activated_at <= now_utc
                    AND k.retired_at IS NULL AND k.revoked_at IS NULL) THEN
    RAISE EXCEPTION 'service token must use an active signing key' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER service_token_insert_guard BEFORE INSERT ON identity.service_token
  FOR EACH ROW EXECUTE FUNCTION identity.service_token_insert_guard();

CREATE TRIGGER no_truncate BEFORE TRUNCATE ON identity.token_signing_key FOR EACH STATEMENT EXECUTE FUNCTION identity.no_truncate();
CREATE TRIGGER no_truncate BEFORE TRUNCATE ON identity.service_token FOR EACH STATEMENT EXECUTE FUNCTION identity.no_truncate();

-- ═══════════════════════════ 5. Request digest v1 (req claim) ═══════════════════════════════════════
-- sha256('yy-h02-req/v1' LF, then one line per field sorted by key in byte order: key '=' utf8-byte-length ':' value LF)
-- Fields: op, target, and every param as 'p.<key>'. Length-prefixed, so no escaping ambiguity; the TypeScript
-- serviceRequestDigest() is the same function (the acceptance test compares both on the same inputs).
CREATE FUNCTION identity.service_request_digest_v1(p_op text, p_target text, p_params jsonb) RETURNS text
  LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT encode(sha256(convert_to('yy-h02-req/v1' || E'\n' ||
           string_agg(x.k || '=' || octet_length(convert_to(x.v, 'UTF8')) || ':' || x.v || E'\n', '' ORDER BY x.k COLLATE "C"),
           'UTF8')), 'hex')
    FROM (SELECT 'op' AS k, p_op AS v
          UNION ALL SELECT 'target', p_target
          UNION ALL SELECT 'p.' || e.key, e.value FROM jsonb_each_text(coalesce(p_params, '{}'::jsonb)) e) x
$$;

-- ═══════════════════════════ 6. Issue (service-callable) ═══════════════════════════════════════════
CREATE FUNCTION identity.service_token_issue(p_session_hash text, p_csrf_hash text, p_grant_id bigint, p_op text,
                                             p_target text, p_params jsonb, p_kid text, p_public_key text)
  RETURNS TABLE (ok boolean, reason text, iss text, aud text, env text, op text, req text, sid text, sub text,
                 auth_at bigint, iat bigint, exp bigint, jti text, kid text)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '3s' AS $$
DECLARE
  act text;
  v_aud text;
  k identity.token_signing_key%ROWTYPE;
  ss identity.staff_session%ROWTYPE;
  prm jsonb := jsonb_strip_nulls(coalesce(p_params, '{}'::jsonb));
  v_auth timestamp;
  now_utc timestamp;
  v_iat bigint;
  v_jti text := encode(uuid_send(gen_random_uuid()), 'hex');
  v_req text;
BEGIN
  PERFORM identity.txn_guard();
  IF p_op IS NULL OR p_op NOT IN ('publish', 'rollback', 'takedown') THEN
    RAISE EXCEPTION 'unknown token operation' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  act := 'content.hero.' || p_op;
  v_aud := CASE p_op WHEN 'takedown' THEN 'media-takedown-service' ELSE 'media-publish-service' END;
  -- Key first (leaf lock): unavailable key → refuse without touching the grant
  SELECT * INTO k FROM identity.token_signing_key t WHERE t.kid = p_kid FOR SHARE;
  now_utc := clock_timestamp() AT TIME ZONE 'UTC';
  IF k.kid IS NULL OR k.revoked_at IS NOT NULL OR k.retired_at IS NOT NULL OR k.activated_at > now_utc
     OR k.public_key IS DISTINCT FROM p_public_key THEN
    PERFORM identity.audit_write('system:identity_svc', 'service_token.issue', NULL, 'deny', '{"reason":"signing_key_unavailable"}');
    RETURN QUERY SELECT false, 'signing_key_unavailable', NULL::text, NULL::text, NULL::text, NULL::text, NULL::text, NULL::text,
                        NULL::text, NULL::bigint, NULL::bigint, NULL::bigint, NULL::text, NULL::text;
    RETURN;
  END IF;
  IF p_target IS NULL OR length(p_target) NOT BETWEEN 1 AND 120 OR jsonb_typeof(prm) <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_each(prm) e WHERE jsonb_typeof(e.value) <> 'string') THEN
    RETURN QUERY SELECT false, 'denied', NULL::text, NULL::text, NULL::text, NULL::text, NULL::text, NULL::text,
                        NULL::text, NULL::bigint, NULL::bigint, NULL::bigint, NULL::text, NULL::text;
    RETURN;
  END IF;
  -- Session → CSRF → permission → consume exactly this grant for exactly this operation (F-03 policy, audited)
  ss := identity.authorize(p_session_hash, p_csrf_hash, true, identity.op_permission(act), act, NULL, p_target, prm, NULL, 1, p_grant_id);
  IF ss.id_hash IS NULL THEN
    RETURN QUERY SELECT false, 'denied', NULL::text, NULL::text, NULL::text, NULL::text, NULL::text, NULL::text,
                        NULL::text, NULL::bigint, NULL::bigint, NULL::bigint, NULL::text, NULL::text;
    RETURN;
  END IF;
  SELECT g.created_at INTO v_auth FROM identity.step_up_grant g WHERE g.id = p_grant_id;
  now_utc := clock_timestamp() AT TIME ZONE 'UTC';
  v_iat := floor(extract(epoch FROM now_utc))::bigint;
  v_req := identity.service_request_digest_v1(p_op, p_target, prm);
  INSERT INTO identity.service_token(jti, kid, staff_id, session_hash, grant_id, aud, op, env, target, req, issued_at, expires_at)
  VALUES (v_jti, k.kid, ss.staff_id, ss.id_hash, p_grant_id, v_aud, p_op, identity.deployment_env(), p_target, v_req,
          to_timestamp(v_iat) AT TIME ZONE 'UTC', to_timestamp(v_iat + 60) AT TIME ZONE 'UTC');
  PERFORM identity.audit_write('user:' || ss.staff_id, 'service_token.issue', p_target, 'allow',
    jsonb_build_object('jti', v_jti, 'kid', k.kid, 'aud', v_aud, 'op', p_op, 'grant', p_grant_id));
  RETURN QUERY SELECT true, NULL::text, 'h02-identity'::text, v_aud, identity.deployment_env(), p_op, v_req,
    encode(sha256(convert_to('yy-h02-sid/v1' || E'\n' || ss.id_hash, 'UTF8')), 'hex'),
    'user:' || ss.staff_id, floor(extract(epoch FROM v_auth))::bigint, v_iat, v_iat + 60, v_jti, k.kid;
END;
$$;

-- ═══════════════════════════ 7. Public keys for entry programs (yy_identity_keyread only) ═══════════════
CREATE FUNCTION identity.token_public_keys()
  RETURNS TABLE (kid text, alg text, public_key text, activated_at timestamptz, retired_at timestamptz, revoked_at timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '3s' AS $$
  SELECT k.kid, k.alg, k.public_key, k.activated_at AT TIME ZONE 'UTC', k.retired_at AT TIME ZONE 'UTC', k.revoked_at AT TIME ZONE 'UTC'
    FROM identity.token_signing_key k ORDER BY k.activated_at, k.kid
$$;

-- ═══════════════════════════ 8. Privileges ═══════════════════════════════════════════
REVOKE ALL ON ALL TABLES IN SCHEMA identity FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA identity FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA identity FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.service_token_issue(text, text, bigint, text, text, jsonb, text, text) TO yy_identity_svc;
GRANT USAGE ON SCHEMA identity TO yy_identity_keyread;
GRANT EXECUTE ON FUNCTION identity.token_public_keys() TO yy_identity_keyread;

-- ═══════════════════════════ 9. Install-time self-check: privilege matrix (supersedes h02-f §13) ═══════════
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
                          'service_token_issue'];
BEGIN
  IF (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'identity'::regnamespace
        AND p.proname = ANY (allowed || ARRAY['token_public_keys'])) <> array_length(allowed, 1) + 1 THEN
    RAISE EXCEPTION 'h02-g self-check: every service / key-read function must exist exactly once';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yy_identity_keyread' AND (rolcanlogin OR rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls))
     OR pg_has_role('yy_identity_keyread', 'yy_identity_owner', 'MEMBER') OR pg_has_role('yy_identity_svc', 'yy_identity_keyread', 'MEMBER') THEN
    RAISE EXCEPTION 'h02-g self-check: yy_identity_keyread must be a plain NOLOGIN group, apart from owner and svc';
  END IF;
  FOR f IN SELECT p.oid, p.proname, p.prosecdef, p.proowner::regrole::text AS owner, coalesce(p.proconfig, '{}') AS cfg
             FROM pg_proc p WHERE p.pronamespace = 'identity'::regnamespace LOOP
    IF has_function_privilege('yy_identity_svc', f.oid, 'EXECUTE') <> (f.proname = ANY (allowed)) THEN
      RAISE EXCEPTION 'h02-g self-check: yy_identity_svc EXECUTE on % is wrong', f.proname;
    END IF;
    IF has_function_privilege('yy_identity_keyread', f.oid, 'EXECUTE') <> (f.proname = 'token_public_keys') THEN
      RAISE EXCEPTION 'h02-g self-check: yy_identity_keyread EXECUTE on % is wrong', f.proname;
    END IF;
    IF has_function_privilege('public', f.oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'h02-g self-check: PUBLIC must not execute %', f.proname;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yy_app') AND has_function_privilege('yy_app', f.oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'h02-g self-check: yy_app must not execute %', f.proname;
    END IF;
    IF f.prosecdef AND NOT (f.proname = ANY (allowed) OR f.proname IN ('credential_revoke', 'token_public_keys')) THEN
      RAISE EXCEPTION 'h02-g self-check: unexpected SECURITY DEFINER %', f.proname;
    END IF;
    IF f.owner <> 'yy_identity_owner' THEN
      RAISE EXCEPTION 'h02-g self-check: % must be owned by yy_identity_owner', f.proname;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM unnest(f.cfg) c WHERE c LIKE 'search_path=%pg_temp') THEN
      RAISE EXCEPTION 'h02-g self-check: % must pin search_path with pg_temp last', f.proname;
    END IF;
    IF f.prosecdef AND f.proname <> 'credential_revoke' AND NOT ('lock_timeout=3s' = ANY (f.cfg)) THEN
      RAISE EXCEPTION 'h02-g self-check: % must carry lock_timeout', f.proname;
    END IF;
  END LOOP;
  FOR t IN SELECT c.oid::regclass AS rel, c.relname FROM pg_class c WHERE c.relnamespace = 'identity'::regnamespace AND c.relkind = 'r' LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_trigger g WHERE g.tgrelid = t.rel AND (g.tgtype & 32) <> 0) THEN
      RAISE EXCEPTION 'h02-g self-check: % has no TRUNCATE guard', t.relname;
    END IF;
    IF has_table_privilege('yy_identity_svc', t.rel, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
       OR has_table_privilege('yy_identity_keyread', t.rel, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN
      RAISE EXCEPTION 'h02-g self-check: svc / keyread must not access % directly', t.relname;
    END IF;
  END LOOP;
END;
$$;
