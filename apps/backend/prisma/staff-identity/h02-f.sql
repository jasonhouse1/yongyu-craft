-- WO-H02-K06-IDENTITY-01 · H02-F: step-up ceremony, trusted operation intent, and dual approval (SQL candidate).
--
-- Nature: a candidate file, not a migration. Installed as yy_identity_owner after h02-b, c, d and e; accepted only
-- against a throwaway PostgreSQL in CI. h02-b..e are a frozen baseline (E-F07, h02-sql-baseline.json): every change
-- to their objects lives here, as DROP/CREATE or CREATE OR REPLACE.
--
-- Principles (GPT 3f00a42 ruling):
--   F-01  The operation digest covers intent id, env, session, actor, action, target, full params, request id and version.
--         Versioned canonical serialization: 'yy-h02-op/v1' + newline + the PostgreSQL jsonb text of a fixed-key
--         object (jsonb sorts keys and drops duplicates). Only the database computes digests.
--   F-02  Trusted operation intent (R6-F04): a back office may only *propose* an operation (op_intent). The H02
--         confirmation page reads the intent back from the database, the staff member confirms it with a passkey
--         assertion whose challenge is bound to the intent digest, and only then the database issues one
--         step-up grant (one operation, one session, 5 minutes). Nothing else can confirm an intent.
--   F-03  Callers name the grant id explicitly; a grant that does not match is denied and nothing else is consumed.
--         Failure policy: mismatch → deny, grant untouched; valid grant but the business check fails → grant burned
--         (the confirmed operation was decided); exception → whole transaction rolled back; success → consumed forever.
--         A grant is dead when its session is gone, its passkey is revoked, or the permission it relied on was
--         (re)granted after the grant was issued.
--   Dual approval: approval_request (immutable content + content digest). Requester proposes with their own step-up;
--   an independent approver confirms the original request with their own step-up; execution is atomic in the
--   approver's transaction and re-checks both parties. Requester, approver and grantee are different staff ids.
--   Recovery revokes every old passkey, session and open invite and issues a fresh invite; reactivation does not
--   revive any session; offboarded staff cannot be reactivated (h02-b staff_guard).
--
-- Global lock order (extends h02-c / h02-e; unchanged for existing rows):
--   challenge → staff rows (ascending id, COLLATE "C"; target exclusive) → enrollment → credential → session →
--   staff_role → op_intent → step_up_grant → approval_request.
--   Once a staff row is held exclusively, rows belonging to that staff member may be touched in any order (nobody
--   else can reach them without that staff lock first).

SET search_path = identity, pg_catalog;

-- ═══════════════════════════ 1. Deployment environment (digest input; no cross-environment reuse) ═══════════════
CREATE TABLE identity.deployment (
    singleton  BOOLEAN PRIMARY KEY DEFAULT true CHECK (singleton),
    env        TEXT NOT NULL CHECK (env ~ '^[a-z][a-z0-9_-]{1,30}$')
);
DO $$
BEGIN
  IF coalesce(current_setting('identity.deployment_env', true), '') = '' THEN
    RAISE EXCEPTION 'set identity.deployment_env before installing h02-f';
  END IF;
  INSERT INTO identity.deployment(env) VALUES (current_setting('identity.deployment_env'));
END;
$$;
CREATE TRIGGER deployment_frozen BEFORE UPDATE OR DELETE ON identity.deployment
  FOR EACH ROW EXECUTE FUNCTION identity.append_only();

CREATE FUNCTION identity.deployment_env() RETURNS text
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT env FROM identity.deployment WHERE singleton
$$;

-- ═══════════════════════════ 2. Canonical operation digest v1 (F-01) ═══════════════════════════════
-- p_intent_id makes every intent (and its challenge binding) unique, even when one session repeats the same operation.
CREATE FUNCTION identity.op_digest_v1(p_intent_id text, p_env text, p_session_hash text, p_actor text, p_action text, p_target text,
                                      p_params jsonb, p_request_id text, p_version integer)
  RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT encode(sha256(convert_to('yy-h02-op/v1' || chr(10) || jsonb_build_object(
    'intent', p_intent_id, 'env', p_env, 'session', p_session_hash, 'actor', p_actor, 'action', p_action, 'target', p_target,
    'params', jsonb_strip_nulls(coalesce(p_params, '{}'::jsonb)), 'request', p_request_id, 'version', p_version)::text,
    'UTF8')), 'hex')
$$;
DROP FUNCTION identity.op_digest(text, text);  -- E's unversioned digest is superseded

-- Operation catalog: action → permission ('' = an operation on the actor's own account; NULL = unknown action)
CREATE FUNCTION identity.op_permission(p_action text) RETURNS text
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
  END
$$;

-- ═══════════════════════════ 3. Operation intent (proposed; confirmed only by a passkey ceremony) ═══════════════
CREATE TABLE identity.op_intent (
    id            TEXT PRIMARY KEY CHECK (id ~ '^int_[A-Za-z0-9]{16,32}$'),
    session_hash  TEXT NOT NULL REFERENCES identity.staff_session(id_hash) ON DELETE RESTRICT,
    actor         TEXT NOT NULL REFERENCES identity.staff(id) ON DELETE RESTRICT,
    env           TEXT NOT NULL,
    action        TEXT NOT NULL CHECK (identity.op_permission(action) IS NOT NULL),
    target        TEXT NOT NULL CHECK (length(target) BETWEEN 1 AND 120),
    params        JSONB NOT NULL CHECK (jsonb_typeof(params) = 'object' AND octet_length(params::text) <= 1000),
    request_id    TEXT,
    version       INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
    digest        TEXT NOT NULL UNIQUE CHECK (digest ~ '^[0-9a-f]{64}$'),
    created_at    TIMESTAMP(3) NOT NULL DEFAULT (clock_timestamp() AT TIME ZONE 'UTC'),
    expires_at    TIMESTAMP(3) NOT NULL,
    confirmed_at  TIMESTAMP(3),
    CHECK (expires_at > created_at AND expires_at <= created_at + interval '5 minutes'),
    CHECK (digest = identity.op_digest_v1(id, env, session_hash, actor, action, target, params, request_id, version))
);
CREATE INDEX op_intent_open_idx ON identity.op_intent(session_hash) WHERE confirmed_at IS NULL;

CREATE FUNCTION identity.op_intent_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'operation intents are never deleted' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NEW.id <> OLD.id OR NEW.session_hash <> OLD.session_hash OR NEW.actor <> OLD.actor OR NEW.env <> OLD.env
     OR NEW.action <> OLD.action OR NEW.target <> OLD.target OR NEW.params <> OLD.params
     OR NEW.request_id IS DISTINCT FROM OLD.request_id OR NEW.version <> OLD.version OR NEW.digest <> OLD.digest
     OR NEW.created_at <> OLD.created_at OR NEW.expires_at <> OLD.expires_at
     OR OLD.confirmed_at IS NOT NULL OR NEW.confirmed_at IS NULL THEN
    RAISE EXCEPTION 'operation intent is immutable except a single confirmation' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER op_intent_guard BEFORE UPDATE OR DELETE ON identity.op_intent
  FOR EACH ROW EXECUTE FUNCTION identity.op_intent_guard();

-- ═══════════════════════════ 4. Step-up grant: bound to the intent, the passkey and the challenge ═══════════════
ALTER TABLE identity.step_up_grant
  ADD COLUMN intent_id       TEXT NOT NULL UNIQUE REFERENCES identity.op_intent(id) ON DELETE RESTRICT,
  ADD COLUMN credential_id   TEXT NOT NULL REFERENCES identity.staff_credential(id) ON DELETE RESTRICT,
  ADD COLUMN challenge_hash  TEXT NOT NULL UNIQUE CHECK (challenge_hash ~ '^[0-9a-f]{64}$');  -- no FK: challenges are swept

CREATE OR REPLACE FUNCTION identity.step_up_grant_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'step-up grants are never deleted' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NEW.id <> OLD.id OR NEW.session_hash <> OLD.session_hash OR NEW.op_digest <> OLD.op_digest
     OR NEW.created_at <> OLD.created_at OR NEW.expires_at <> OLD.expires_at OR NEW.intent_id <> OLD.intent_id
     OR NEW.credential_id <> OLD.credential_id OR NEW.challenge_hash <> OLD.challenge_hash
     OR OLD.consumed_at IS NOT NULL OR NEW.consumed_at IS NULL THEN
    RAISE EXCEPTION 'step-up grant is immutable except a single consumption' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

-- A grant must carry its intent's digest and session (checked on insert, also for owner-side test inserts)
CREATE FUNCTION identity.step_up_grant_insert_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM identity.op_intent i WHERE i.id = NEW.intent_id AND i.digest = NEW.op_digest
                    AND i.session_hash = NEW.session_hash)
     OR NOT EXISTS (SELECT 1 FROM identity.staff_credential c JOIN identity.staff_session s ON s.staff_id = c.staff_id
                     WHERE c.id = NEW.credential_id AND s.id_hash = NEW.session_hash)
     OR NEW.consumed_at IS NOT NULL THEN
    RAISE EXCEPTION 'step-up grant must match its intent, session and passkey owner' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER step_up_grant_insert_guard BEFORE INSERT ON identity.step_up_grant
  FOR EACH ROW EXECUTE FUNCTION identity.step_up_grant_insert_guard();

-- ═══════════════════════════ 5. Dual-approval requests ═══════════════════════════════════════════
CREATE TABLE identity.approval_request (
    id                TEXT PRIMARY KEY CHECK (id ~ '^apr_[A-Za-z0-9]{16,32}$'),
    kind              TEXT NOT NULL CHECK (kind IN ('role_grant', 'account_recovery', 'staff_reactivate')),
    target_staff      TEXT NOT NULL REFERENCES identity.staff(id) ON DELETE RESTRICT,
    role_key          TEXT REFERENCES identity.role(key) ON DELETE RESTRICT,
    reason            TEXT NOT NULL CHECK (length(reason) BETWEEN 4 AND 200),
    version           INTEGER NOT NULL DEFAULT 1 CHECK (version = 1),
    env               TEXT NOT NULL,
    requested_by      TEXT NOT NULL REFERENCES identity.staff(id) ON DELETE RESTRICT,
    request_grant_id  BIGINT NOT NULL UNIQUE REFERENCES identity.step_up_grant(id) ON DELETE RESTRICT,
    content_digest    TEXT NOT NULL CHECK (content_digest ~ '^[0-9a-f]{64}$'),
    requested_at      TIMESTAMP(3) NOT NULL,
    expires_at        TIMESTAMP(3) NOT NULL,
    status            TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'executed')),
    approved_by       TEXT REFERENCES identity.staff(id) ON DELETE RESTRICT,
    approve_grant_id  BIGINT UNIQUE REFERENCES identity.step_up_grant(id) ON DELETE RESTRICT,
    executed_at       TIMESTAMP(3),
    CHECK ((kind = 'role_grant') = (role_key IS NOT NULL)),
    CHECK (requested_by <> target_staff),
    CHECK (approved_by IS NULL OR (approved_by <> requested_by AND approved_by <> target_staff)),
    CHECK ((status = 'executed') = (approved_by IS NOT NULL AND approve_grant_id IS NOT NULL AND executed_at IS NOT NULL)),
    CHECK (expires_at > requested_at AND expires_at <= requested_at + interval '24 hours')
);
CREATE INDEX approval_request_pending_idx ON identity.approval_request(target_staff) WHERE status = 'pending';

CREATE FUNCTION identity.approval_content_digest(p_id text, p_kind text, p_target text, p_role text, p_reason text,
                                                 p_requested_by text, p_version integer, p_env text)
  RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT encode(sha256(convert_to('yy-h02-approval/v1' || chr(10) || jsonb_build_object(
    'id', p_id, 'kind', p_kind, 'target', p_target, 'role', p_role, 'reason', p_reason,
    'requested_by', p_requested_by, 'version', p_version, 'env', p_env)::text, 'UTF8')), 'hex')
$$;
ALTER TABLE identity.approval_request ADD CHECK (content_digest = identity.approval_content_digest(
  id, kind, target_staff, role_key, reason, requested_by, version, env));

CREATE FUNCTION identity.approval_request_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'approval requests are never deleted' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NEW.id <> OLD.id OR NEW.kind <> OLD.kind OR NEW.target_staff <> OLD.target_staff
     OR NEW.role_key IS DISTINCT FROM OLD.role_key OR NEW.reason <> OLD.reason OR NEW.version <> OLD.version
     OR NEW.env <> OLD.env OR NEW.requested_by <> OLD.requested_by OR NEW.request_grant_id <> OLD.request_grant_id
     OR NEW.content_digest <> OLD.content_digest OR NEW.requested_at <> OLD.requested_at OR NEW.expires_at <> OLD.expires_at
     OR OLD.status <> 'pending' OR NEW.status <> 'executed' THEN
    RAISE EXCEPTION 'approval request content is immutable; only a single execution is recorded' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER approval_request_guard BEFORE UPDATE OR DELETE ON identity.approval_request
  FOR EACH ROW EXECUTE FUNCTION identity.approval_request_guard();

-- B-F06: the new tables cannot be truncated either
CREATE TRIGGER no_truncate BEFORE TRUNCATE ON identity.deployment FOR EACH STATEMENT EXECUTE FUNCTION identity.no_truncate();
CREATE TRIGGER no_truncate BEFORE TRUNCATE ON identity.op_intent FOR EACH STATEMENT EXECUTE FUNCTION identity.no_truncate();
CREATE TRIGGER no_truncate BEFORE TRUNCATE ON identity.approval_request FOR EACH STATEMENT EXECUTE FUNCTION identity.no_truncate();

-- ═══════════════════════════ 6. Internal: locking, grant consumption, authorization ═══════════════════════
-- Several staff rows: ascending id (byte order), the target exclusively, the others shared
CREATE FUNCTION identity.staff_lock_many(p_ids text[], p_exclusive text) RETURNS void
  LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  x text;
BEGIN
  FOR x IN SELECT DISTINCT u COLLATE "C" FROM unnest(p_ids) u WHERE u IS NOT NULL ORDER BY 1 LOOP
    PERFORM identity.staff_lock(x, x = coalesce(p_exclusive, ''));
  END LOOP;
END;
$$;

-- Consume one named grant for exactly this operation. Returns NULL on success, otherwise the deny reason.
-- Mismatch / expired / used → nothing is consumed (F-03).
CREATE FUNCTION identity.grant_consume(p_ss identity.staff_session, p_grant_id bigint, p_permission text, p_action text,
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
  -- F-06: the permission must come from a grant of role that already existed when the step-up happened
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

-- Authorization core v2: session (actor) → CSRF → permission (role grants FOR SHARE) → for sensitive permissions,
-- consume the named grant bound to this exact operation. Defaults keep non-sensitive callers (rbac_authorize) unchanged.
DROP FUNCTION identity.authorize(text, text, boolean, text, text, text, text);
CREATE FUNCTION identity.authorize(p_session_hash text, p_csrf_hash text, p_csrf_required boolean,
                                   p_permission text, p_action text, p_target_staff text, p_target text,
                                   p_params jsonb DEFAULT '{}'::jsonb, p_request_id text DEFAULT NULL,
                                   p_version integer DEFAULT 1, p_grant_id bigint DEFAULT NULL, p_extra_staff text DEFAULT NULL)
  RETURNS identity.staff_session LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  ss identity.staff_session%ROWTYPE;
  actor text;
  is_sensitive boolean;
  why text;
BEGIN
  SELECT p.sensitive INTO is_sensitive FROM identity.permission p WHERE p.key = p_permission;
  IF is_sensitive IS NULL THEN
    RAISE EXCEPTION 'unknown permission' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF p_session_hash ~ '^[0-9a-f]{64}$' THEN
    SELECT x.staff_id INTO actor FROM identity.staff_session x WHERE x.id_hash = p_session_hash;
  END IF;
  IF actor IS NOT NULL THEN PERFORM identity.staff_lock_many(ARRAY[actor, p_target_staff, p_extra_staff], p_target_staff); END IF;
  ss := identity.session_lock(p_session_hash, false);
  IF ss.id_hash IS NULL THEN
    PERFORM identity.audit_write('system:identity_svc', p_action, p_target, 'deny', '{"reason":"session_invalid"}');
    RETURN NULL;
  END IF;
  IF (p_csrf_required OR p_csrf_hash IS NOT NULL) AND NOT identity.session_csrf_ok(ss, p_csrf_hash, p_action) THEN
    RETURN NULL;
  END IF;
  PERFORM 1 FROM identity.staff_role sr
    JOIN identity.role_permission rp ON rp.role_key = sr.role_key AND rp.permission_key = p_permission
   WHERE sr.staff_id = ss.staff_id AND sr.revoked_at IS NULL
   FOR SHARE OF sr;
  IF NOT FOUND THEN
    PERFORM identity.audit_write('user:' || ss.staff_id, p_action, p_target, 'deny',
      jsonb_build_object('reason', 'permission_denied', 'permission', p_permission));
    RETURN NULL;
  END IF;
  IF is_sensitive THEN
    why := identity.grant_consume(ss, p_grant_id, p_permission, p_action, p_target, p_params, p_request_id, p_version);
    IF why IS NOT NULL THEN
      PERFORM identity.audit_write('user:' || ss.staff_id, p_action, p_target, 'deny',
        jsonb_build_object('reason', why, 'permission', p_permission));
      RETURN NULL;
    END IF;
  END IF;
  RETURN ss;
END;
$$;

-- ═══════════════════════════ 7. E-F01: failure burns are bound to the original flow ═══════════════════════
DROP FUNCTION identity.passkey_challenge_burn(text, text, text);
CREATE FUNCTION identity.passkey_challenge_burn(p_challenge_hash text, p_purpose text, p_binding text, p_reason text)
  RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '3s' AS $$
DECLARE
  n int;
BEGIN
  PERFORM identity.txn_guard();
  IF p_purpose NOT IN ('register', 'login')
     OR p_reason NOT IN ('verification_failed', 'counter_regression', 'credential_unknown', 'response_malformed') THEN
    RAISE EXCEPTION 'invalid burn request' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  -- only the flow that owns the challenge (invite hash / pre-login browser hash) can burn it
  UPDATE identity.webauthn_challenge SET consumed_at = clock_timestamp() AT TIME ZONE 'UTC'
   WHERE challenge_hash = p_challenge_hash AND purpose = p_purpose AND binding = p_binding AND consumed_at IS NULL;
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM identity.audit_write('system:identity_svc', 'passkey.' || p_purpose, NULL, 'deny',
    jsonb_build_object('reason', p_reason, 'burned', n = 1));
  RETURN n = 1;
END;
$$;

-- ═══════════════════════════ 8. Step-up ceremony (service-callable) ═════════════════════════════════
-- Propose: any back office may propose an operation for the current session. Proposing grants nothing.
-- For identity.approval.approve the params are taken from the stored request (the caller's params are ignored).
CREATE FUNCTION identity.step_up_propose(p_session_hash text, p_csrf_hash text, p_action text, p_target text, p_params jsonb)
  RETURNS TABLE (ok boolean, reason text, intent_id text, expires_at timestamptz)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '3s' AS $$
DECLARE
  ss identity.staff_session%ROWTYPE;
  perm text := identity.op_permission(p_action);
  prm jsonb;
  req identity.approval_request%ROWTYPE;
  ver int := 1;
  why text;
  new_id text := identity.new_id('int');
  now_utc timestamp;
BEGIN
  PERFORM identity.txn_guard();
  IF perm IS NULL THEN RAISE EXCEPTION 'unknown operation' USING ERRCODE = 'invalid_parameter_value'; END IF;
  ss := identity.session_lock(p_session_hash, false);
  IF ss.id_hash IS NULL THEN RETURN QUERY SELECT false, 'denied', NULL::text, NULL::timestamptz; RETURN; END IF;
  IF NOT identity.session_csrf_ok(ss, p_csrf_hash, 'step_up.propose') THEN
    RETURN QUERY SELECT false, 'denied', NULL::text, NULL::timestamptz; RETURN;
  END IF;
  IF p_target IS NULL OR length(p_target) NOT BETWEEN 1 AND 120 THEN why := 'target_invalid';
  ELSIF p_action = 'identity.approval.approve' THEN
    SELECT * INTO req FROM identity.approval_request r WHERE r.id = p_target;
    IF req.id IS NULL THEN why := 'target_invalid';
    ELSE
      prm := jsonb_build_object('kind', req.kind, 'target_staff', req.target_staff, 'role_key', req.role_key,
                                'reason', req.reason, 'requested_by', req.requested_by, 'content_digest', req.content_digest);
      ver := req.version;
    END IF;
  ELSE
    prm := jsonb_strip_nulls(coalesce(p_params, '{}'::jsonb));
    IF jsonb_typeof(prm) <> 'object' OR octet_length(prm::text) > 1000
       OR EXISTS (SELECT 1 FROM jsonb_each(prm) e WHERE jsonb_typeof(e.value) <> 'string' OR e.key !~ '^[a-z][a-z_]{0,30}$')
       OR (SELECT count(*) FROM jsonb_object_keys(prm)) > 8 THEN
      why := 'params_invalid';
    END IF;
  END IF;
  IF why IS NULL AND perm <> '' AND NOT identity.staff_has_permission(ss.staff_id, perm) THEN why := 'permission_denied'; END IF;
  IF why IS NULL AND (SELECT count(*) FROM identity.op_intent i WHERE i.session_hash = ss.id_hash AND i.confirmed_at IS NULL
                        AND i.expires_at > clock_timestamp() AT TIME ZONE 'UTC') >= 5 THEN
    why := 'too_many_open_intents';
  END IF;
  IF why IS NOT NULL THEN
    PERFORM identity.audit_write('user:' || ss.staff_id, 'step_up.propose', left(p_target, 120), 'deny', jsonb_build_object('reason', why));
    RETURN QUERY SELECT false, why, NULL::text, NULL::timestamptz; RETURN;
  END IF;
  now_utc := clock_timestamp() AT TIME ZONE 'UTC';
  INSERT INTO identity.op_intent(id, session_hash, actor, env, action, target, params, request_id, version, digest, created_at, expires_at)
  VALUES (new_id, ss.id_hash, ss.staff_id, identity.deployment_env(), p_action, p_target, prm, req.id, ver,
          identity.op_digest_v1(new_id, identity.deployment_env(), ss.id_hash, ss.staff_id, p_action, p_target, prm, req.id, ver),
          now_utc, now_utc + interval '5 minutes');
  PERFORM identity.audit_write('user:' || ss.staff_id, 'step_up.propose', new_id, 'allow', jsonb_build_object('action', p_action));
  RETURN QUERY SELECT true, NULL::text, new_id, (now_utc + interval '5 minutes') AT TIME ZONE 'UTC';
END;
$$;

-- Trusted confirmation page: H02 reads the intent back from the database (never from the proposing back office).
-- Only the session that proposed it can see it.
CREATE FUNCTION identity.step_up_intent_view(p_session_hash text, p_intent_id text)
  RETURNS TABLE (ok boolean, action text, target text, target_label text, params jsonb, expires_at timestamptz, confirmed boolean)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '3s' AS $$
DECLARE
  ss identity.staff_session%ROWTYPE;
  it identity.op_intent%ROWTYPE;
  label text;
BEGIN
  PERFORM identity.txn_guard();
  ss := identity.session_lock(p_session_hash, false);
  IF ss.id_hash IS NOT NULL THEN
    SELECT * INTO it FROM identity.op_intent i WHERE i.id = p_intent_id AND i.session_hash = ss.id_hash;
  END IF;
  IF it.id IS NULL THEN
    RETURN QUERY SELECT false, NULL::text, NULL::text, NULL::text, NULL::jsonb, NULL::timestamptz, NULL::boolean; RETURN;
  END IF;
  SELECT s.display_name INTO label FROM identity.staff s
   WHERE s.id = coalesce((SELECT c.staff_id FROM identity.staff_credential c WHERE c.id = it.target),
                         (SELECT r.target_staff FROM identity.approval_request r WHERE r.id = it.target), it.target);
  RETURN QUERY SELECT true, it.action, it.target, label, it.params, it.expires_at AT TIME ZONE 'UTC', it.confirmed_at IS NOT NULL;
END;
$$;

-- Begin: a 5-minute step_up challenge for the acting staff member, bound to the intent digest.
-- Returns the actor's active passkeys (allowCredentials).
CREATE FUNCTION identity.step_up_begin(p_session_hash text, p_csrf_hash text, p_intent_id text, p_challenge_hash text)
  RETURNS TABLE (ok boolean, credential_ids text[])
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '3s' AS $$
DECLARE
  ss identity.staff_session%ROWTYPE;
  it identity.op_intent%ROWTYPE;
  now_utc timestamp;
BEGIN
  PERFORM identity.txn_guard();
  PERFORM identity.challenge_sweep();
  ss := identity.session_lock(p_session_hash, false);
  IF ss.id_hash IS NULL OR NOT identity.session_csrf_ok(ss, p_csrf_hash, 'step_up.begin') THEN
    RETURN QUERY SELECT false, NULL::text[]; RETURN;
  END IF;
  SELECT * INTO it FROM identity.op_intent i WHERE i.id = p_intent_id AND i.session_hash = ss.id_hash FOR SHARE;
  now_utc := clock_timestamp() AT TIME ZONE 'UTC';
  IF it.id IS NULL OR it.confirmed_at IS NOT NULL OR now_utc >= it.expires_at
     OR p_challenge_hash IS NULL OR p_challenge_hash !~ '^[0-9a-f]{64}$'
     OR (SELECT count(*) FROM identity.webauthn_challenge c WHERE c.binding = it.digest AND c.consumed_at IS NULL
           AND c.expires_at > now_utc) >= 3 THEN
    PERFORM identity.audit_write('user:' || ss.staff_id, 'step_up.begin', p_intent_id, 'deny', '{"reason":"intent_invalid"}');
    RETURN QUERY SELECT false, NULL::text[]; RETURN;
  END IF;
  INSERT INTO identity.webauthn_challenge(challenge_hash, purpose, staff_id, binding, created_at, expires_at)
  VALUES (p_challenge_hash, 'step_up', ss.staff_id, it.digest, now_utc, least(now_utc + interval '5 minutes', it.expires_at));
  RETURN QUERY SELECT true, coalesce((SELECT array_agg(c.credential_id ORDER BY c.created_at) FROM identity.staff_credential c
                                       WHERE c.staff_id = ss.staff_id AND c.revoked_at IS NULL), '{}');
END;
$$;

-- Finish: called only after the service verified the assertion with SimpleWebAuthn (expectedChallenge = the
-- challenge whose hash is passed here). Consumes the challenge, re-checks session, CSRF, intent, passkey owner,
-- user verification and counter after all locks, then confirms the intent and issues exactly one grant.
CREATE FUNCTION identity.step_up_finish(p_session_hash text, p_csrf_hash text, p_intent_id text, p_challenge_hash text,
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
  SELECT i.digest INTO it_digest FROM identity.op_intent i WHERE i.id = p_intent_id;               -- immutable
  SELECT x.staff_id, x.expires_at INTO ch_staff, ch_exp FROM identity.challenge_consume(p_challenge_hash, 'step_up', it_digest) x;
  IF p_session_hash ~ '^[0-9a-f]{64}$' THEN
    SELECT x.staff_id INTO actor FROM identity.staff_session x WHERE x.id_hash = p_session_hash;     -- immutable
  END IF;
  IF actor IS NOT NULL THEN
    s := identity.staff_lock(actor, true);  -- per-staff serialization: credential and session rows of this staff follow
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
    now_utc := clock_timestamp() AT TIME ZONE 'UTC';  -- D-F02: after every lock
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

-- Verification failed in the service: burn the challenge, only for the session that owns the intent (E-F01)
CREATE FUNCTION identity.step_up_abort(p_session_hash text, p_csrf_hash text, p_intent_id text, p_challenge_hash text, p_reason text)
  RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '3s' AS $$
DECLARE
  ss identity.staff_session%ROWTYPE;
  dg text;
  n int;
BEGIN
  PERFORM identity.txn_guard();
  IF p_reason NOT IN ('verification_failed', 'counter_regression', 'credential_unknown', 'response_malformed') THEN
    RAISE EXCEPTION 'invalid abort reason' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  ss := identity.session_lock(p_session_hash, false);
  IF ss.id_hash IS NULL OR NOT identity.session_csrf_ok(ss, p_csrf_hash, 'step_up.abort') THEN RETURN false; END IF;
  SELECT i.digest INTO dg FROM identity.op_intent i WHERE i.id = p_intent_id AND i.session_hash = ss.id_hash;
  UPDATE identity.webauthn_challenge SET consumed_at = clock_timestamp() AT TIME ZONE 'UTC'
   WHERE challenge_hash = p_challenge_hash AND purpose = 'step_up' AND binding = dg AND staff_id = ss.staff_id AND consumed_at IS NULL;
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM identity.audit_write('user:' || ss.staff_id, 'step_up.finish', left(p_intent_id, 120), 'deny',
    jsonb_build_object('reason', p_reason, 'burned', n = 1));
  RETURN n = 1;
END;
$$;

-- ═══════════════════════════ 9. E entry points, now with an explicit grant id (F-03) ═══════════════════════
DROP FUNCTION identity.staff_enrollment_issue(text, text, text, text);
DROP FUNCTION identity.staff_set_status(text, text, text, text);
DROP FUNCTION identity.staff_sessions_revoke(text, text, text);
DROP FUNCTION identity.credential_revoke_other(text, text, text);
DROP FUNCTION identity.staff_lock_pair(text, text);

CREATE FUNCTION identity.staff_enrollment_issue(p_session_hash text, p_csrf_hash text, p_target_staff text, p_token_hash text, p_grant_id bigint)
  RETURNS TABLE (ok boolean, reason text, enrollment_id text, expires_at timestamptz)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '3s' AS $$
DECLARE
  ss identity.staff_session%ROWTYPE;
  t identity.staff%ROWTYPE;
  new_id text := identity.new_id('enr');
  exp timestamp;
  why text;
BEGIN
  PERFORM identity.txn_guard();
  ss := identity.authorize(p_session_hash, p_csrf_hash, true, 'identity.staff.manage', 'identity.enrollment.issue',
                           p_target_staff, p_target_staff, '{}'::jsonb, NULL, 1, p_grant_id);
  IF ss.id_hash IS NULL THEN RETURN QUERY SELECT false, 'denied', NULL::text, NULL::timestamptz; RETURN; END IF;
  SELECT * INTO t FROM identity.staff WHERE id = p_target_staff;
  IF t.id IS NULL OR t.status <> 'active' THEN why := 'target_invalid';
  ELSIF t.id = ss.staff_id THEN why := 'self_target';
  ELSIF EXISTS (SELECT 1 FROM identity.staff_credential c WHERE c.staff_id = t.id) THEN why := 'not_first_enrollment';
  ELSIF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN why := 'token_malformed';
  END IF;
  IF why IS NOT NULL THEN
    PERFORM identity.audit_write('user:' || ss.staff_id, 'identity.enrollment.issue', p_target_staff, 'deny', jsonb_build_object('reason', why));
    RETURN QUERY SELECT false, why, NULL::text, NULL::timestamptz; RETURN;
  END IF;
  UPDATE identity.staff_enrollment SET revoked_at = clock_timestamp() AT TIME ZONE 'UTC'
   WHERE staff_id = t.id AND consumed_at IS NULL AND revoked_at IS NULL;
  exp := (clock_timestamp() AT TIME ZONE 'UTC') + interval '24 hours';
  INSERT INTO identity.staff_enrollment(id, staff_id, token_hash, issued_by, issued_at, expires_at)
  VALUES (new_id, t.id, p_token_hash, 'user:' || ss.staff_id, exp - interval '24 hours', exp);
  PERFORM identity.audit_write('user:' || ss.staff_id, 'identity.enrollment.issue', t.id, 'allow', jsonb_build_object('enrollment', new_id));
  RETURN QUERY SELECT true, NULL::text, new_id, exp AT TIME ZONE 'UTC';
END;
$$;

CREATE FUNCTION identity.staff_set_status(p_session_hash text, p_csrf_hash text, p_target_staff text, p_status text, p_grant_id bigint)
  RETURNS TABLE (ok boolean, reason text)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '3s' AS $$
DECLARE
  ss identity.staff_session%ROWTYPE;
  t identity.staff%ROWTYPE;
  act text;
  why text;
BEGIN
  PERFORM identity.txn_guard();
  IF p_status IS NULL OR p_status NOT IN ('suspended', 'offboarded') THEN
    RAISE EXCEPTION 'status must be suspended or offboarded' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  act := 'identity.staff.' || p_status;
  ss := identity.authorize(p_session_hash, p_csrf_hash, true, 'identity.staff.manage', act, p_target_staff, p_target_staff,
                           '{}'::jsonb, NULL, 1, p_grant_id);
  IF ss.id_hash IS NULL THEN RETURN QUERY SELECT false, 'denied'; RETURN; END IF;
  SELECT * INTO t FROM identity.staff WHERE id = p_target_staff;
  IF t.id IS NULL THEN why := 'target_invalid';
  ELSIF t.id = ss.staff_id THEN why := 'self_target';
  ELSIF t.status = p_status OR t.status = 'offboarded' THEN why := 'no_change';
  END IF;
  IF why IS NOT NULL THEN
    PERFORM identity.audit_write('user:' || ss.staff_id, act, p_target_staff, 'deny', jsonb_build_object('reason', why));
    RETURN QUERY SELECT false, why; RETURN;
  END IF;
  UPDATE identity.staff SET status = p_status WHERE id = t.id;
  PERFORM identity.audit_write('user:' || ss.staff_id, act, t.id, 'allow', jsonb_build_object('from', t.status));
  RETURN QUERY SELECT true, NULL::text;
END;
$$;

CREATE FUNCTION identity.staff_sessions_revoke(p_session_hash text, p_csrf_hash text, p_target_staff text, p_grant_id bigint)
  RETURNS TABLE (ok boolean, reason text, sessions_revoked integer)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '3s' AS $$
DECLARE
  ss identity.staff_session%ROWTYPE;
  n int;
  why text;
BEGIN
  PERFORM identity.txn_guard();
  ss := identity.authorize(p_session_hash, p_csrf_hash, true, 'identity.session.revoke', 'identity.session.revoke',
                           p_target_staff, p_target_staff, '{}'::jsonb, NULL, 1, p_grant_id);
  IF ss.id_hash IS NULL THEN RETURN QUERY SELECT false, 'denied', 0; RETURN; END IF;
  IF p_target_staff = ss.staff_id THEN why := 'self_target';
  ELSIF NOT EXISTS (SELECT 1 FROM identity.staff WHERE id = p_target_staff) THEN why := 'target_invalid';
  END IF;
  IF why IS NOT NULL THEN
    PERFORM identity.audit_write('user:' || ss.staff_id, 'identity.session.revoke', p_target_staff, 'deny', jsonb_build_object('reason', why));
    RETURN QUERY SELECT false, why, 0; RETURN;
  END IF;
  UPDATE identity.staff_session SET revoked_at = clock_timestamp() AT TIME ZONE 'UTC', revoke_reason = 'admin_revoke'
   WHERE staff_id = p_target_staff AND revoked_at IS NULL;
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM identity.audit_write('user:' || ss.staff_id, 'identity.session.revoke', p_target_staff, 'allow', jsonb_build_object('sessions_revoked', n));
  RETURN QUERY SELECT true, NULL::text, n;
END;
$$;

CREATE FUNCTION identity.credential_revoke_other(p_session_hash text, p_csrf_hash text, p_credential_pk text, p_grant_id bigint)
  RETURNS TABLE (ok boolean, reason text)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '3s' AS $$
DECLARE
  ss identity.staff_session%ROWTYPE;
  owner_id text;
  why text;
BEGIN
  PERFORM identity.txn_guard();
  SELECT c.staff_id INTO owner_id FROM identity.staff_credential c WHERE c.id = p_credential_pk;  -- staff_id is immutable
  ss := identity.authorize(p_session_hash, p_csrf_hash, true, 'identity.credential.revoke', 'identity.credential.revoke',
                           owner_id, p_credential_pk, '{}'::jsonb, NULL, 1, p_grant_id);
  IF ss.id_hash IS NULL THEN RETURN QUERY SELECT false, 'denied'; RETURN; END IF;
  IF owner_id IS NULL THEN why := 'target_invalid';
  ELSIF owner_id = ss.staff_id THEN why := 'self_target';
  ELSIF NOT identity.credential_revoke_core('user:' || ss.staff_id, p_credential_pk, 'admin_revoked') THEN why := 'already_revoked';
  END IF;
  IF why IS NOT NULL THEN
    PERFORM identity.audit_write('user:' || ss.staff_id, 'identity.credential.revoke', p_credential_pk, 'deny', jsonb_build_object('reason', why));
    RETURN QUERY SELECT false, why; RETURN;
  END IF;
  RETURN QUERY SELECT true, NULL::text;
END;
$$;

-- ═══════════════════════════ 10. F-16: revoking your own passkey uses a one-time grant ═══════════════════════
DROP FUNCTION identity.session_revoke_own_credential(text, text, text);
CREATE FUNCTION identity.session_revoke_own_credential(p_session_hash text, p_csrf_hash text, p_credential_pk text, p_grant_id bigint)
  RETURNS TABLE (ok boolean, reason text)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '3s' AS $$
DECLARE
  ss identity.staff_session%ROWTYPE;
  owner_id text;
  remaining int;
  why text;
BEGIN
  PERFORM identity.txn_guard();
  ss := identity.session_lock(p_session_hash, true);  -- staff exclusive: this staff's rows are serialized
  IF ss.id_hash IS NULL THEN RETURN QUERY SELECT false, 'session_invalid'; RETURN; END IF;
  IF NOT identity.session_csrf_ok(ss, p_csrf_hash, 'passkey.revoke_own') THEN RETURN QUERY SELECT false, 'csrf_invalid'; RETURN; END IF;
  SELECT c.staff_id INTO owner_id FROM identity.staff_credential c WHERE c.id = p_credential_pk AND c.revoked_at IS NULL FOR UPDATE;
  why := identity.grant_consume(ss, p_grant_id, '', 'passkey.revoke_own', p_credential_pk, '{}'::jsonb, NULL, 1);
  IF why IS NULL THEN
    IF owner_id IS DISTINCT FROM ss.staff_id THEN why := 'not_own_credential';
    ELSE
      SELECT count(*) INTO remaining FROM identity.staff_credential c WHERE c.staff_id = ss.staff_id AND c.revoked_at IS NULL;
      IF remaining <= 1 THEN why := 'last_credential'; END IF;
    END IF;
  END IF;
  IF why IS NOT NULL THEN
    PERFORM identity.audit_write('user:' || ss.staff_id, 'passkey.revoke_own', left(p_credential_pk, 120), 'deny', jsonb_build_object('reason', why));
    RETURN QUERY SELECT false, why; RETURN;
  END IF;
  PERFORM identity.credential_revoke_core('user:' || ss.staff_id, p_credential_pk, 'self_revoked');
  RETURN QUERY SELECT true, NULL::text;
END;
$$;

-- ═══════════════════════════ 11. Role grants and dual approval (service-callable) ═══════════════════════
-- Non-sensitive role: one authorized manager (identity.role.grant + step-up). Sensitive roles need dual approval.
CREATE FUNCTION identity.staff_role_grant(p_session_hash text, p_csrf_hash text, p_target_staff text, p_role_key text, p_grant_id bigint)
  RETURNS TABLE (ok boolean, reason text)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '3s' AS $$
DECLARE
  ss identity.staff_session%ROWTYPE;
  sens boolean;
  why text;
BEGIN
  PERFORM identity.txn_guard();
  ss := identity.authorize(p_session_hash, p_csrf_hash, true, 'identity.role.grant', 'identity.role.grant', p_target_staff, p_target_staff,
                           jsonb_build_object('role_key', p_role_key), NULL, 1, p_grant_id);
  IF ss.id_hash IS NULL THEN RETURN QUERY SELECT false, 'denied'; RETURN; END IF;
  SELECT rs.sensitive INTO sens FROM identity.role_sensitivity rs WHERE rs.role_key = p_role_key;
  IF p_target_staff = ss.staff_id THEN why := 'self_target';
  ELSIF NOT EXISTS (SELECT 1 FROM identity.staff WHERE id = p_target_staff AND status = 'active') THEN why := 'target_invalid';
  ELSIF sens IS NULL THEN why := 'role_invalid';
  ELSIF sens THEN why := 'requires_dual_approval';
  ELSIF EXISTS (SELECT 1 FROM identity.staff_role WHERE staff_id = p_target_staff AND role_key = p_role_key AND revoked_at IS NULL) THEN
    why := 'already_granted';
  END IF;
  IF why IS NOT NULL THEN
    PERFORM identity.audit_write('user:' || ss.staff_id, 'identity.role.grant', p_target_staff, 'deny', jsonb_build_object('reason', why, 'role', p_role_key));
    RETURN QUERY SELECT false, why; RETURN;
  END IF;
  INSERT INTO identity.staff_role(id, staff_id, role_key, granted_by) VALUES (identity.new_id('grt'), p_target_staff, p_role_key, 'user:' || ss.staff_id);
  PERFORM identity.audit_write('user:' || ss.staff_id, 'identity.role.grant', p_target_staff, 'allow', jsonb_build_object('role', p_role_key));
  RETURN QUERY SELECT true, NULL::text;
END;
$$;

CREATE FUNCTION identity.approval_kind_permission(p_kind text) RETURNS text
  LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE p_kind WHEN 'role_grant' THEN 'identity.role.grant'
                     WHEN 'account_recovery' THEN 'identity.staff.manage'
                     WHEN 'staff_reactivate' THEN 'identity.staff.manage' END
$$;

-- Requester (A): files an immutable request with their own operation step-up
CREATE FUNCTION identity.approval_request_create(p_session_hash text, p_csrf_hash text, p_kind text, p_target_staff text,
                                                 p_role_key text, p_reason text, p_grant_id bigint)
  RETURNS TABLE (ok boolean, reason text, request_id text, expires_at timestamptz)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '3s' AS $$
DECLARE
  ss identity.staff_session%ROWTYPE;
  perm text := identity.approval_kind_permission(p_kind);
  t identity.staff%ROWTYPE;
  sens boolean;
  why text;
  new_id text := identity.new_id('apr');
  now_utc timestamp;
  env text := identity.deployment_env();
BEGIN
  PERFORM identity.txn_guard();
  IF perm IS NULL THEN RAISE EXCEPTION 'unknown approval kind' USING ERRCODE = 'invalid_parameter_value'; END IF;
  ss := identity.authorize(p_session_hash, p_csrf_hash, true, perm, 'identity.' || p_kind || '.request', p_target_staff, p_target_staff,
                           jsonb_build_object('kind', p_kind, 'role_key', p_role_key, 'reason', p_reason), NULL, 1, p_grant_id);
  IF ss.id_hash IS NULL THEN RETURN QUERY SELECT false, 'denied', NULL::text, NULL::timestamptz; RETURN; END IF;
  SELECT * INTO t FROM identity.staff WHERE id = p_target_staff;
  IF t.id IS NULL THEN why := 'target_invalid';
  ELSIF t.id = ss.staff_id THEN why := 'self_target';
  ELSIF p_reason IS NULL OR length(p_reason) NOT BETWEEN 4 AND 200 THEN why := 'reason_invalid';
  ELSIF p_kind = 'role_grant' THEN
    SELECT rs.sensitive INTO sens FROM identity.role_sensitivity rs WHERE rs.role_key = p_role_key;
    IF sens IS NULL THEN why := 'role_invalid';
    ELSIF NOT sens THEN why := 'use_direct_grant';
    ELSIF t.status <> 'active' THEN why := 'target_invalid';
    ELSIF EXISTS (SELECT 1 FROM identity.staff_role WHERE staff_id = t.id AND role_key = p_role_key AND revoked_at IS NULL) THEN why := 'already_granted';
    END IF;
  ELSIF p_role_key IS NOT NULL THEN why := 'role_invalid';
  ELSIF p_kind = 'account_recovery' THEN
    IF t.status <> 'active' THEN why := 'target_invalid';
    ELSIF NOT EXISTS (SELECT 1 FROM identity.staff_credential c WHERE c.staff_id = t.id) THEN why := 'use_enrollment';
    END IF;
  ELSIF p_kind = 'staff_reactivate' THEN
    IF t.status = 'offboarded' THEN why := 'offboarded_final';
    ELSIF t.status <> 'suspended' THEN why := 'target_invalid';
    END IF;
  END IF;
  IF why IS NULL AND EXISTS (SELECT 1 FROM identity.approval_request r WHERE r.target_staff = t.id AND r.kind = p_kind
                               AND r.role_key IS NOT DISTINCT FROM p_role_key AND r.status = 'pending'
                               AND r.expires_at > clock_timestamp() AT TIME ZONE 'UTC') THEN
    why := 'duplicate_pending';
  END IF;
  IF why IS NOT NULL THEN
    PERFORM identity.audit_write('user:' || ss.staff_id, 'identity.' || p_kind || '.request', p_target_staff, 'deny', jsonb_build_object('reason', why));
    RETURN QUERY SELECT false, why, NULL::text, NULL::timestamptz; RETURN;
  END IF;
  now_utc := clock_timestamp() AT TIME ZONE 'UTC';
  INSERT INTO identity.approval_request(id, kind, target_staff, role_key, reason, version, env, requested_by, request_grant_id,
                                        content_digest, requested_at, expires_at)
  VALUES (new_id, p_kind, t.id, p_role_key, p_reason, 1, env, ss.staff_id, p_grant_id,
          identity.approval_content_digest(new_id, p_kind, t.id, p_role_key, p_reason, ss.staff_id, 1, env),
          now_utc, now_utc + interval '24 hours');
  PERFORM identity.audit_write('user:' || ss.staff_id, 'identity.' || p_kind || '.request', t.id, 'allow',
    jsonb_build_object('request', new_id, 'role', p_role_key));
  RETURN QUERY SELECT true, NULL::text, new_id, (now_utc + interval '24 hours') AT TIME ZONE 'UTC';
END;
$$;

-- Pending requests the caller may act on (approvers see all; requesters see their own). Read-only.
CREATE FUNCTION identity.approval_request_list(p_session_hash text)
  RETURNS TABLE (request_id text, kind text, target_staff text, target_name text, role_key text, reason text,
                 requested_by text, requested_at timestamptz, expires_at timestamptz)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '3s' AS $$
DECLARE
  ss identity.staff_session%ROWTYPE;
  approver boolean;
BEGIN
  PERFORM identity.txn_guard();
  ss := identity.session_lock(p_session_hash, false);
  IF ss.id_hash IS NULL THEN RETURN; END IF;
  approver := identity.staff_has_permission(ss.staff_id, 'identity.role.approve');
  RETURN QUERY SELECT r.id, r.kind, r.target_staff, s.display_name, r.role_key, r.reason, r.requested_by,
                      r.requested_at AT TIME ZONE 'UTC', r.expires_at AT TIME ZONE 'UTC'
    FROM identity.approval_request r JOIN identity.staff s ON s.id = r.target_staff
   WHERE r.status = 'pending' AND r.expires_at > clock_timestamp() AT TIME ZONE 'UTC'
     AND (approver OR r.requested_by = ss.staff_id)
   ORDER BY r.requested_at
   LIMIT 100;
END;
$$;

-- Approver (B): confirms the original request with their own step-up; execution is atomic here.
-- Re-checks: approver ≠ requester ≠ grantee, requester still eligible, request unchanged and unexpired, target state.
CREATE FUNCTION identity.approval_request_approve(p_session_hash text, p_csrf_hash text, p_request_id text, p_token_hash text, p_grant_id bigint)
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
  ELSIF NOT identity.staff_has_permission(r.requested_by, identity.approval_kind_permission(r.kind)) THEN why := 'requester_ineligible';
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
    -- every old passkey (and its sessions), every remaining session and every open invite goes; then a fresh invite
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
    UPDATE identity.staff SET status = 'active' WHERE id = t.id;  -- sessions revoked at suspension stay revoked
  END IF;
  UPDATE identity.approval_request SET status = 'executed', approved_by = ss.staff_id, approve_grant_id = p_grant_id, executed_at = now_utc
   WHERE id = r.id;
  PERFORM identity.audit_write('user:' || ss.staff_id, 'identity.approval.approve', r.id, 'allow',
    jsonb_build_object('kind', r.kind, 'target', t.id, 'role', r.role_key, 'requested_by', r.requested_by, 'enrollment', enr));
  RETURN QUERY SELECT true, NULL::text, enr, exp AT TIME ZONE 'UTC';
END;
$$;

-- ═══════════════════════════ 12. Privileges ═══════════════════════════════════════════
REVOKE ALL ON ALL TABLES IN SCHEMA identity FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA identity FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA identity FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
  identity.passkey_challenge_burn(text, text, text, text),
  identity.session_revoke_own_credential(text, text, text, bigint),
  identity.staff_enrollment_issue(text, text, text, text, bigint),
  identity.staff_set_status(text, text, text, text, bigint),
  identity.staff_sessions_revoke(text, text, text, bigint),
  identity.credential_revoke_other(text, text, text, bigint),
  identity.step_up_propose(text, text, text, text, jsonb),
  identity.step_up_intent_view(text, text),
  identity.step_up_begin(text, text, text, text),
  identity.step_up_finish(text, text, text, text, text, bigint, boolean, bytea),
  identity.step_up_abort(text, text, text, text, text),
  identity.staff_role_grant(text, text, text, text, bigint),
  identity.approval_request_create(text, text, text, text, text, text, bigint),
  identity.approval_request_list(text),
  identity.approval_request_approve(text, text, text, text, bigint)
TO yy_identity_svc;

-- ═══════════════════════════ 13. Install-time self-check: privilege matrix ═══════════════════════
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
                          'staff_role_grant', 'approval_request_create', 'approval_request_list', 'approval_request_approve'];
BEGIN
  IF (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'identity'::regnamespace AND p.proname = ANY (allowed))
     <> array_length(allowed, 1) THEN
    RAISE EXCEPTION 'h02-f self-check: every service function must exist exactly once (no stale overloads)';
  END IF;
  FOR f IN SELECT p.oid, p.proname, p.prosecdef, p.proowner::regrole::text AS owner, coalesce(p.proconfig, '{}') AS cfg
             FROM pg_proc p WHERE p.pronamespace = 'identity'::regnamespace LOOP
    IF has_function_privilege('yy_identity_svc', f.oid, 'EXECUTE') <> (f.proname = ANY (allowed)) THEN
      RAISE EXCEPTION 'h02-f self-check: yy_identity_svc EXECUTE on % is wrong', f.proname;
    END IF;
    IF has_function_privilege('public', f.oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'h02-f self-check: PUBLIC must not execute %', f.proname;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yy_app') AND has_function_privilege('yy_app', f.oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'h02-f self-check: yy_app must not execute %', f.proname;
    END IF;
    IF f.prosecdef AND NOT (f.proname = ANY (allowed) OR f.proname = 'credential_revoke') THEN
      RAISE EXCEPTION 'h02-f self-check: unexpected SECURITY DEFINER %', f.proname;
    END IF;
    IF f.owner <> 'yy_identity_owner' THEN
      RAISE EXCEPTION 'h02-f self-check: % must be owned by yy_identity_owner', f.proname;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM unnest(f.cfg) c WHERE c LIKE 'search_path=%pg_temp') THEN
      RAISE EXCEPTION 'h02-f self-check: % must pin search_path with pg_temp last', f.proname;
    END IF;
    IF f.prosecdef AND f.proname <> 'credential_revoke' AND NOT ('lock_timeout=3s' = ANY (f.cfg)) THEN
      RAISE EXCEPTION 'h02-f self-check: % must carry lock_timeout', f.proname;
    END IF;
  END LOOP;
  FOR t IN SELECT c.oid::regclass AS rel, c.relname FROM pg_class c WHERE c.relnamespace = 'identity'::regnamespace AND c.relkind = 'r' LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_trigger g WHERE g.tgrelid = t.rel AND (g.tgtype & 32) <> 0) THEN
      RAISE EXCEPTION 'h02-f self-check: % has no TRUNCATE guard', t.relname;
    END IF;
    IF has_table_privilege('yy_identity_svc', t.rel, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN
      RAISE EXCEPTION 'h02-f self-check: yy_identity_svc must not access % directly', t.relname;
    END IF;
  END LOOP;
END;
$$;
