-- WO-H02-HERO-INTEGRATION-01 · I-C3: residual I-A items (SQL candidate; not a migration).
--
-- Installed as yy_identity_owner after h02-b..i (frozen baseline, h02-sql-baseline.json) and before h02-j.
-- GPT ruling #56 comment 7736078982, items carried into I-C:
--   IA-R03  Security generation as a MONOTONIC COUNTER, not clock time. h02-i compared timestamps
--           (greatest(status_at, revoked_at…) > step_up_grant.created_at); created_at is TIMESTAMP(3) (rounded to the
--           millisecond), so a revocation in the same millisecond right after a grant could compare equal and be missed.
--           Now every status change, role revocation and passkey revocation increments identity.staff_security_gen, and
--           every step-up grant / dual-approval request snapshots the generation when it is created. Any difference is
--           stale. The timestamp checks stay in place (defence in depth); the counter is what closes the gap.
--   IA-R03  passkey_add_own_finish re-checks the original add_own grant against the generation (a passkey revoked,
--           a role revoked or a suspension between begin and finish ends the ceremony).
--   IA-R02  Last-holder race: two concurrent revocations of the two remaining holders each saw the other still active.
--           staff_role_revoke now takes one global exclusive advisory lock before counting the remaining holders, and a
--           DEFERRED constraint trigger re-checks at commit, under the same lock, for every online path (role revocation
--           and status change through yy_identity_svc). The offline owner (any other session user) is not restricted:
--           removing the last identity manager or approver stays an offline, owner-only maintenance action.

SET search_path = identity, pg_catalog;

-- ═══════════════════════════ 1. Monotonic security generation ═══════════════════════════════════
CREATE TABLE identity.staff_security_gen (
    staff_id  TEXT PRIMARY KEY REFERENCES identity.staff(id) ON DELETE RESTRICT,
    gen       BIGINT NOT NULL DEFAULT 1 CHECK (gen >= 1)
);
CREATE TABLE identity.step_up_grant_gen (
    grant_id  BIGINT PRIMARY KEY REFERENCES identity.step_up_grant(id) ON DELETE RESTRICT,
    gen       BIGINT NOT NULL CHECK (gen >= 0)
);
CREATE TABLE identity.approval_request_gen (
    request_id TEXT PRIMARY KEY REFERENCES identity.approval_request(id) ON DELETE RESTRICT,
    gen        BIGINT NOT NULL CHECK (gen >= 0)
);

-- generation rows only ever go up; snapshots are immutable
CREATE FUNCTION identity.security_gen_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND TG_TABLE_NAME = 'staff_security_gen' AND NEW.staff_id = OLD.staff_id AND NEW.gen > OLD.gen THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION '%: % not allowed', TG_TABLE_NAME, TG_OP USING ERRCODE = 'insufficient_privilege';
END;
$$;
CREATE TRIGGER security_gen_guard BEFORE UPDATE OR DELETE ON identity.staff_security_gen
  FOR EACH ROW EXECUTE FUNCTION identity.security_gen_guard();
CREATE TRIGGER grant_gen_guard BEFORE UPDATE OR DELETE ON identity.step_up_grant_gen
  FOR EACH ROW EXECUTE FUNCTION identity.security_gen_guard();
CREATE TRIGGER request_gen_guard BEFORE UPDATE OR DELETE ON identity.approval_request_gen
  FOR EACH ROW EXECUTE FUNCTION identity.security_gen_guard();
CREATE TRIGGER no_truncate BEFORE TRUNCATE ON identity.staff_security_gen FOR EACH STATEMENT EXECUTE FUNCTION identity.no_truncate();
CREATE TRIGGER no_truncate BEFORE TRUNCATE ON identity.step_up_grant_gen FOR EACH STATEMENT EXECUTE FUNCTION identity.no_truncate();
CREATE TRIGGER no_truncate BEFORE TRUNCATE ON identity.approval_request_gen FOR EACH STATEMENT EXECUTE FUNCTION identity.no_truncate();

-- current generation (a staff member nobody has ever revoked anything of is at 1)
CREATE FUNCTION identity.security_gen(p_staff text) RETURNS bigint
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce((SELECT g.gen FROM identity.staff_security_gen g WHERE g.staff_id = p_staff), 1)
$$;

-- fail closed: a grant without a snapshot (created before this file) is stale
CREATE FUNCTION identity.grant_gen_stale(p_grant_id bigint, p_staff text) RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce((SELECT s.gen FROM identity.step_up_grant_gen s WHERE s.grant_id = p_grant_id), -1) <> identity.security_gen(p_staff)
$$;

CREATE FUNCTION identity.security_gen_bump(p_staff text) RETURNS void
  LANGUAGE sql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
  INSERT INTO identity.staff_security_gen AS g (staff_id, gen) VALUES (p_staff, 2)
  ON CONFLICT (staff_id) DO UPDATE SET gen = g.gen + 1
$$;

CREATE FUNCTION identity.security_gen_on_change() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_TABLE_NAME = 'staff' THEN
    PERFORM identity.security_gen_bump(NEW.id);
  ELSE
    PERFORM identity.security_gen_bump(NEW.staff_id);
  END IF;
  RETURN NULL;
END;
$$;
CREATE TRIGGER staff_security_gen AFTER UPDATE OF status ON identity.staff
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION identity.security_gen_on_change();
CREATE TRIGGER staff_role_security_gen AFTER UPDATE OF revoked_at ON identity.staff_role
  FOR EACH ROW WHEN (OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL) EXECUTE FUNCTION identity.security_gen_on_change();
CREATE TRIGGER credential_security_gen AFTER UPDATE OF revoked_at ON identity.staff_credential
  FOR EACH ROW WHEN (OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL) EXECUTE FUNCTION identity.security_gen_on_change();

CREATE FUNCTION identity.grant_gen_snapshot() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_TABLE_NAME = 'step_up_grant' THEN
    INSERT INTO identity.step_up_grant_gen(grant_id, gen)
    SELECT NEW.id, identity.security_gen(s.staff_id) FROM identity.staff_session s WHERE s.id_hash = NEW.session_hash;
  ELSE
    INSERT INTO identity.approval_request_gen(request_id, gen) VALUES (NEW.id, identity.security_gen(NEW.requested_by));
  END IF;
  RETURN NULL;
END;
$$;
CREATE TRIGGER step_up_grant_gen AFTER INSERT ON identity.step_up_grant
  FOR EACH ROW EXECUTE FUNCTION identity.grant_gen_snapshot();
CREATE TRIGGER approval_request_gen AFTER INSERT ON identity.approval_request
  FOR EACH ROW EXECUTE FUNCTION identity.grant_gen_snapshot();

-- ═══════════════════════════ 2. grant_consume v4 (generation) ═══════════════════════════════════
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
  IF identity.grant_gen_stale(g.id, p_ss.staff_id) THEN RETURN 'step_up_stale'; END IF;              -- IA-R03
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

-- ═══════════════════════════ 3. approval_request_approve v3 (requester generation) ═══════════════════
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
  ELSIF coalesce((SELECT q.gen FROM identity.approval_request_gen q WHERE q.request_id = r.id), -1) <> identity.security_gen(r.requested_by)  -- IA-R03
        OR identity.staff_security_epoch(r.requested_by) > r.requested_at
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

-- ═══════════════════════════ 4. passkey_add_own_finish v2 (re-check the add_own grant) ═══════════════
CREATE OR REPLACE FUNCTION identity.passkey_add_own_finish(p_session_hash text, p_csrf_hash text, p_grant_id bigint, p_challenge_hash text,
    p_credential_id text, p_public_key bytea, p_algorithm integer, p_sign_count bigint, p_transports text[],
    p_user_verified boolean, p_label text)
  RETURNS TABLE (ok boolean, reason text, credential_pk text)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '3s' AS $$
DECLARE
  dg text;
  ch_staff text;
  ch_exp timestamp;
  ss identity.staff_session%ROWTYPE;
  g identity.step_up_grant%ROWTYPE;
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
  IF ss.id_hash IS NOT NULL THEN
    SELECT * INTO g FROM identity.step_up_grant x WHERE x.id = p_grant_id;   -- consumed, immutable
  END IF;
  IF ss.id_hash IS NULL THEN why := 'session_invalid';
  ELSIF NOT identity.session_csrf_ok(ss, p_csrf_hash, 'passkey.add_own') THEN why := 'csrf_invalid';
  ELSIF dg IS NULL OR ch_staff IS DISTINCT FROM ss.staff_id OR clock_timestamp() AT TIME ZONE 'UTC' >= ch_exp THEN why := 'challenge_invalid';
  -- IA-R03: the add_own grant must still be current (no suspension / role or passkey revocation since it was issued),
  -- and the passkey that confirmed it must still be active
  ELSIF g.id IS NULL OR identity.grant_gen_stale(g.id, ss.staff_id)
        OR EXISTS (SELECT 1 FROM identity.staff_credential c WHERE c.id = g.credential_id AND c.revoked_at IS NOT NULL) THEN
    why := 'step_up_stale';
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

-- ═══════════════════════════ 5. Last holder of identity_admin / identity_approver (IA-R02) ═══════════════
-- One global exclusive advisory lock serializes every online removal of a critical-role holder (leaf lock: taken
-- after all row locks, never held while waiting for a row lock → no new lock cycle).
CREATE FUNCTION identity.critical_role_lock() RETURNS void
  LANGUAGE sql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
  SELECT pg_advisory_xact_lock(7341, hashtext('identity.critical_role_holders'))
$$;

CREATE FUNCTION identity.critical_role_holders(p_role text) RETURNS bigint
  LANGUAGE sql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
  SELECT count(*) FROM identity.staff_role o JOIN identity.staff s ON s.id = o.staff_id AND s.status = 'active'
   WHERE o.role_key = p_role AND o.revoked_at IS NULL
$$;

-- Codex review #3: authorize() validated the session and the step-up grant BEFORE the staff_role row lock and the
-- global advisory lock; a wait on either could cross an expiry. Contract rule "time is judged after all locks":
-- re-read both with clock_timestamp() once every lock is held; expiry raises (whole transaction, including the grant
-- consumption, rolls back — nothing is half-done).
CREATE FUNCTION identity.recheck_after_locks(p_session_hash text, p_grant_id bigint) RETURNS void
  LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  now_utc timestamp(3) := clock_timestamp() AT TIME ZONE 'UTC';
BEGIN
  IF NOT EXISTS (SELECT 1 FROM identity.staff_session s
                  WHERE s.id_hash = p_session_hash AND s.revoked_at IS NULL
                    AND now_utc < s.absolute_expires_at AND now_utc < s.last_seen_at + interval '30 minutes') THEN
    RAISE EXCEPTION 'session expired while waiting for locks' USING ERRCODE = 'P0401';
  END IF;
  IF p_grant_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM identity.step_up_grant g
                  WHERE g.id = p_grant_id AND now_utc < g.expires_at) THEN
    RAISE EXCEPTION 'step-up grant expired while waiting for locks' USING ERRCODE = 'P0401';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION identity.staff_role_revoke(p_session_hash text, p_csrf_hash text, p_target_staff text, p_role_key text, p_grant_id bigint)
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
  SELECT sr.id INTO rid FROM identity.staff_role sr WHERE sr.staff_id = p_target_staff AND sr.role_key = p_role_key AND sr.revoked_at IS NULL FOR UPDATE;
  IF p_role_key IN ('identity_admin', 'identity_approver') THEN
    PERFORM identity.critical_role_lock();   -- IA-R02: the count below sees every earlier removal (new statement snapshot)
  END IF;
  PERFORM identity.recheck_after_locks(p_session_hash, p_grant_id);   -- T: after every lock (Codex review #3)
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

-- Commit-time backstop for every online path (role revocation, suspension / status change through the service login).
-- SECURITY DEFINER: a DEFERRED trigger fires at COMMIT as the session's role (yy_identity_svc), outside the definer
-- function that made the change; the service login has no EXECUTE on the internal lock / count helpers.
CREATE FUNCTION identity.critical_role_commit_check() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '3s' AS $$
DECLARE
  k text;
BEGIN
  IF session_user::text <> 'yy_identity_svc' THEN RETURN NULL; END IF;   -- offline owner maintenance is not restricted
  PERFORM identity.critical_role_lock();
  IF TG_TABLE_NAME = 'staff_role' THEN
    k := NEW.role_key;
    IF k IN ('identity_admin', 'identity_approver') AND identity.critical_role_holders(k) = 0 THEN
      RAISE EXCEPTION 'last active holder of % cannot be removed online', k USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    FOR k IN SELECT DISTINCT r.role_key FROM identity.staff_role r
              WHERE r.staff_id = NEW.id AND r.revoked_at IS NULL AND r.role_key IN ('identity_admin', 'identity_approver') LOOP
      IF identity.critical_role_holders(k) = 0 THEN
        RAISE EXCEPTION 'last active holder of % cannot be removed online', k USING ERRCODE = 'check_violation';
      END IF;
    END LOOP;
  END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER staff_role_critical_holder AFTER UPDATE OF revoked_at ON identity.staff_role
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL)
  EXECUTE FUNCTION identity.critical_role_commit_check();
CREATE CONSTRAINT TRIGGER staff_critical_holder AFTER UPDATE OF status ON identity.staff
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (OLD.status = 'active' AND NEW.status <> 'active')
  EXECUTE FUNCTION identity.critical_role_commit_check();

-- ═══════════════════════════ 6. Privileges ═══════════════════════════════════════════
REVOKE ALL ON ALL TABLES IN SCHEMA identity FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA identity FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA identity FROM PUBLIC;
-- (no new service entry points: the 30 functions granted by h02-i stay exactly the same)

-- ═══════════════════════════ 7. Install-time self-check ═══════════════════════════════════
DO $$
DECLARE
  f record;
  t record;
  n int;
BEGIN
  SELECT count(*) INTO n FROM pg_proc p WHERE p.pronamespace = 'identity'::regnamespace
     AND has_function_privilege('yy_identity_svc', p.oid, 'EXECUTE');
  IF n <> 30 THEN RAISE EXCEPTION 'h02-k self-check: yy_identity_svc must execute exactly 30 functions (got %)', n; END IF;
  IF (SELECT count(*) FROM pg_trigger g WHERE NOT g.tgisinternal AND g.tgname IN
        ('staff_security_gen', 'staff_role_security_gen', 'credential_security_gen', 'step_up_grant_gen', 'approval_request_gen',
         'staff_role_critical_holder', 'staff_critical_holder')) <> 7 THEN
    RAISE EXCEPTION 'h02-k self-check: generation / critical-holder triggers missing';
  END IF;
  FOR f IN SELECT p.oid, p.proname, p.proowner::regrole::text AS owner, coalesce(p.proconfig, '{}') AS cfg
             FROM pg_proc p WHERE p.pronamespace = 'identity'::regnamespace LOOP
    IF has_function_privilege('public', f.oid, 'EXECUTE') THEN RAISE EXCEPTION 'h02-k self-check: PUBLIC must not execute %', f.proname; END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yy_app') AND has_function_privilege('yy_app', f.oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'h02-k self-check: yy_app must not execute %', f.proname;
    END IF;
    IF f.owner <> 'yy_identity_owner' THEN RAISE EXCEPTION 'h02-k self-check: % must be owned by yy_identity_owner', f.proname; END IF;
    IF NOT EXISTS (SELECT 1 FROM unnest(f.cfg) c WHERE c LIKE 'search_path=%pg_temp') THEN
      RAISE EXCEPTION 'h02-k self-check: % must pin search_path with pg_temp last', f.proname;
    END IF;
  END LOOP;
  FOR t IN SELECT c.oid::regclass AS rel, c.relname FROM pg_class c WHERE c.relnamespace = 'identity'::regnamespace AND c.relkind = 'r' LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_trigger g WHERE g.tgrelid = t.rel AND (g.tgtype & 32) <> 0) THEN
      RAISE EXCEPTION 'h02-k self-check: % has no TRUNCATE guard', t.relname;
    END IF;
    IF has_table_privilege('yy_identity_svc', t.rel, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
       OR has_table_privilege('yy_identity_keyread', t.rel, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN
      RAISE EXCEPTION 'h02-k self-check: svc / keyread must not access % directly', t.relname;
    END IF;
  END LOOP;
END;
$$;
