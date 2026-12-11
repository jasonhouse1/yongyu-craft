-- WO-H02-K06-IDENTITY-01 · H02-C: passkey registration, verification and credential revocation (SQL candidate).
--
-- Nature: candidate file, not a migration. Install as yy_identity_owner after h02-b.sql;
-- acceptance runs only in a throwaway CI PostgreSQL.
--
-- Division of labor:
--   - WebAuthn cryptographic verification (challenge, origin, RP ID, UV, signature, COSE) is done by the H02
--     service with @simplewebauthn/server.
--   - The database enforces, atomically: one-time challenges, purpose binding, registration authorization (invite),
--     revoked/suspended state, counter rules, and audit.
--   - yy_identity_svc can only EXECUTE the SECURITY DEFINER functions below; it still has no table privileges.
--     Expected failures return ok=false plus a reason, without raising, so the deny audit is not rolled back.
--     The service collapses every reason into one generic error and does not reveal whether an account exists.
-- Not opened to svc in this step: online invite issuance (needs a session; H02-D/E), self-service extra passkey
-- (needs step-up; H02-F), online revocation (needs session plus permission; H02-D/E).
-- At this step invites and revocation are offline-owner only.

SET search_path = identity, pg_catalog;

-- (offline_context() is defined in h02-b.sql and shared by bootstrap, the catalog, and this file's invites/revocation)

-- ═══════════════════════════ 2. Registration authorization: controlled invite ═══════════════════════════
-- Stores only the SHA-256 of the invite token. Valid ≤ 24 hours. Consumed once (bound to the resulting
-- credential) or revoked once. Never deleted.
CREATE TABLE identity.staff_enrollment (
    id             TEXT PRIMARY KEY CHECK (id ~ '^enr_[A-Za-z0-9]{16,32}$'),
    staff_id       TEXT NOT NULL REFERENCES identity.staff(id) ON DELETE RESTRICT,
    token_hash     TEXT NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
    issued_by      TEXT NOT NULL CHECK (issued_by ~ '^(user:stf_[A-Za-z0-9]{16,32}|bootstrap:offline)$'),
    issued_at      TIMESTAMP(3) NOT NULL DEFAULT (now() AT TIME ZONE 'UTC'),
    expires_at     TIMESTAMP(3) NOT NULL,
    consumed_at    TIMESTAMP(3),
    credential_pk  TEXT REFERENCES identity.staff_credential(id) ON DELETE RESTRICT,
    revoked_at     TIMESTAMP(3),
    CHECK (expires_at > issued_at AND expires_at <= issued_at + interval '24 hours'),
    CHECK ((consumed_at IS NULL) = (credential_pk IS NULL)),
    CHECK (consumed_at IS NULL OR revoked_at IS NULL),
    CHECK (issued_by <> 'user:' || staff_id)
);

CREATE FUNCTION identity.enrollment_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'enrollments are never deleted' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (SELECT 1 FROM identity.staff WHERE id = NEW.staff_id AND status = 'active') THEN
      RAISE EXCEPTION 'enrollment target must be active staff' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.consumed_at IS NOT NULL OR NEW.revoked_at IS NOT NULL THEN
      RAISE EXCEPTION 'new enrollment must be open' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.issued_by = 'bootstrap:offline' THEN
      IF NOT identity.offline_context() THEN
        RAISE EXCEPTION 'offline enrollment only from an offline owner session' USING ERRCODE = 'insufficient_privilege';
      END IF;
    ELSIF NOT identity.staff_has_permission(substr(NEW.issued_by, 6), 'identity.staff.manage') THEN
      RAISE EXCEPTION 'issuer lacks identity.staff.manage' USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.id <> OLD.id OR NEW.staff_id <> OLD.staff_id OR NEW.token_hash <> OLD.token_hash OR NEW.issued_by <> OLD.issued_by
     OR NEW.issued_at <> OLD.issued_at OR NEW.expires_at <> OLD.expires_at
     OR OLD.consumed_at IS NOT NULL OR OLD.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'enrollment is immutable except a single consume or revoke' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER enrollment_guard BEFORE INSERT OR UPDATE OR DELETE ON identity.staff_enrollment
  FOR EACH ROW EXECUTE FUNCTION identity.enrollment_guard();

-- ═══════════════════════════ 3. Internal helpers ═══════════════════════════════════
CREATE FUNCTION identity.new_id(p_prefix text) RETURNS text
  LANGUAGE sql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
  SELECT p_prefix || '_' || substr(encode(uuid_send(gen_random_uuid()), 'hex'), 1, 24)
$$;

CREATE FUNCTION identity.audit_write(p_actor text, p_action text, p_target text, p_outcome text, p_detail jsonb)
  RETURNS void LANGUAGE sql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
  INSERT INTO identity.audit(actor, action, target, outcome, detail) VALUES (p_actor, p_action, p_target, p_outcome, p_detail)
$$;

-- Atomic challenge consumption (B-F01): purpose, binding, not expired, and unconsumed are all checked in one UPDATE.
-- Under concurrency only one transaction can succeed.
CREATE FUNCTION identity.challenge_consume(p_hash text, p_purpose text, p_binding text)
  RETURNS TABLE (staff_id text, expires_at timestamp) LANGUAGE sql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
  UPDATE identity.webauthn_challenge c
     SET consumed_at = clock_timestamp() AT TIME ZONE 'UTC'
   WHERE c.challenge_hash = p_hash AND c.purpose = p_purpose AND c.consumed_at IS NULL
     AND c.expires_at > clock_timestamp() AT TIME ZONE 'UTC'
     AND c.binding IS NOT DISTINCT FROM p_binding
  RETURNING c.staff_id, c.expires_at
$$;

-- Transaction guard (D-F02): every svc entry point runs only under READ COMMITTED (re-reads the latest row
-- after a lock wait; RR/SERIALIZABLE would check against an old snapshot), and the caller must bound
-- statement_timeout (1 ms to 15 s). Entry functions also carry their own lock_timeout = 3s.
CREATE FUNCTION identity.txn_guard() RETURNS void
  LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  st bigint := (SELECT setting::bigint FROM pg_catalog.pg_settings WHERE name = 'statement_timeout');
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'identity functions run only under READ COMMITTED' USING ERRCODE = 'invalid_transaction_state';
  END IF;
  IF st IS NULL OR st < 1 OR st > 15000 THEN
    RAISE EXCEPTION 'identity functions require statement_timeout between 1ms and 15s' USING ERRCODE = 'invalid_transaction_state';
  END IF;
END;
$$;

-- Global lock order (D-F01). The staff row is the serialization unit:
--   1. a one-time challenge may be consumed first (its own row only; nothing waits on it afterwards);
--   2. then staff rows — when more than one, in ascending id order;
--   3. only then rows belonging to the locked staff: enrollment → credential → session → staff_role → step_up_grant.
-- Operations touching several rows of one staff member (suspension, revoking a credential, logging out all
-- devices, issuing an invite, cross-staff admin actions on the target) take that staff row exclusively
-- (FOR NO KEY UPDATE, the same lock an UPDATE of staff.status takes); single-row operations (validate, logout,
-- login, registration) take it FOR SHARE. Unlocked peeks are only used to learn which staff row to lock and
-- read immutable columns (staff_id of a credential/session/enrollment).
CREATE FUNCTION identity.staff_lock(p_staff text, p_exclusive boolean) RETURNS identity.staff
  LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  s identity.staff%ROWTYPE;
BEGIN
  IF p_exclusive THEN
    SELECT * INTO s FROM identity.staff WHERE id = p_staff FOR NO KEY UPDATE;
  ELSE
    SELECT * INTO s FROM identity.staff WHERE id = p_staff FOR SHARE;
  END IF;
  RETURN s;
END;
$$;

-- Expired challenges can be cleaned up; bounded per call, to avoid unbounded table growth.
CREATE FUNCTION identity.challenge_sweep() RETURNS void
  LANGUAGE sql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
  DELETE FROM identity.webauthn_challenge
   WHERE challenge_hash IN (SELECT challenge_hash FROM identity.webauthn_challenge
                             WHERE expires_at < (now() AT TIME ZONE 'UTC') - interval '1 hour' LIMIT 200)
$$;

-- ═══════════════════════════ 4. Registration ═══════════════════════════════════════
-- Begin: the invite must be valid and the staff member active. Creates a 5-minute register challenge bound
-- to the invite. Returns the opaque user handle (no PII), the display name, and the staff member's existing
-- credentials (excludeCredentials).
CREATE FUNCTION identity.passkey_registration_begin(p_token_hash text, p_challenge_hash text)
  RETURNS TABLE (ok boolean, staff_id text, user_handle bytea, display_name text, exclude_credential_ids text[])
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '3s' AS $$
DECLARE
  e identity.staff_enrollment%ROWTYPE;
  s identity.staff%ROWTYPE;
  open_n int;
BEGIN
  PERFORM identity.txn_guard();
  PERFORM identity.challenge_sweep();
  -- lock order: staff before its enrollment (peek the immutable staff_id first)
  PERFORM identity.staff_lock(x.staff_id, false) FROM identity.staff_enrollment x WHERE x.token_hash = p_token_hash;
  SELECT * INTO e FROM identity.staff_enrollment
   WHERE token_hash = p_token_hash AND consumed_at IS NULL AND revoked_at IS NULL
     AND expires_at > (clock_timestamp() AT TIME ZONE 'UTC')
   FOR UPDATE;
  IF FOUND THEN SELECT * INTO s FROM identity.staff WHERE id = e.staff_id AND status = 'active'; END IF;
  IF e.id IS NULL OR s.id IS NULL THEN
    PERFORM identity.audit_write('system:identity_svc', 'passkey.register.begin', NULL, 'deny', '{"reason":"enrollment_invalid"}');
    RETURN QUERY SELECT false, NULL::text, NULL::bytea, NULL::text, NULL::text[];
    RETURN;
  END IF;
  SELECT count(*) INTO open_n FROM identity.webauthn_challenge c
   WHERE c.binding = p_token_hash AND c.consumed_at IS NULL AND c.expires_at > (clock_timestamp() AT TIME ZONE 'UTC');
  IF open_n >= 5 THEN
    PERFORM identity.audit_write('system:identity_svc', 'passkey.register.begin', e.id, 'deny', '{"reason":"too_many_open_challenges"}');
    RETURN QUERY SELECT false, NULL::text, NULL::bytea, NULL::text, NULL::text[];
    RETURN;
  END IF;
  INSERT INTO identity.webauthn_challenge(challenge_hash, purpose, staff_id, binding, created_at, expires_at)
  VALUES (p_challenge_hash, 'register', s.id, p_token_hash,
          clock_timestamp() AT TIME ZONE 'UTC', (clock_timestamp() AT TIME ZONE 'UTC') + interval '5 minutes');
  RETURN QUERY SELECT true, s.id, s.webauthn_handle, s.display_name,
    coalesce((SELECT array_agg(c.credential_id ORDER BY c.created_at) FROM identity.staff_credential c
               WHERE c.staff_id = s.id AND c.revoked_at IS NULL), '{}');
END;
$$;

-- Finish: called only after the service has verified the attestation with SimpleWebAuthn.
-- Consumes the challenge (consumed even on failure), revalidates the invite and the staff member,
-- inserts the credential, consumes the invite, and audits.
CREATE FUNCTION identity.passkey_registration_finish(
    p_challenge_hash text, p_token_hash text, p_credential_id text, p_public_key bytea, p_algorithm integer,
    p_sign_count bigint, p_transports text[], p_user_verified boolean, p_label text)
  RETURNS TABLE (ok boolean, reason text, staff_id text, credential_pk text)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '3s' AS $$
DECLARE
  ch_staff text;
  ch_exp timestamp;
  e identity.staff_enrollment%ROWTYPE;
  new_pk text := identity.new_id('crd');
  why text;
  s identity.staff%ROWTYPE;
BEGIN
  PERFORM identity.txn_guard();
  SELECT c.staff_id, c.expires_at INTO ch_staff, ch_exp FROM identity.challenge_consume(p_challenge_hash, 'register', p_token_hash) c;
  IF ch_staff IS NULL THEN
    why := 'challenge_invalid';
  ELSE
    s := identity.staff_lock(ch_staff, false);  -- lock order: challenge → staff → enrollment
    SELECT * INTO e FROM identity.staff_enrollment
     WHERE token_hash = p_token_hash AND consumed_at IS NULL AND revoked_at IS NULL
       AND expires_at > (clock_timestamp() AT TIME ZONE 'UTC')
     FOR UPDATE;
    IF e.id IS NULL OR e.staff_id <> ch_staff THEN
      why := 'enrollment_invalid';
    END IF;
    IF why IS NOT NULL THEN
      NULL;
    ELSIF s.id IS NULL OR s.status <> 'active' THEN
      why := 'staff_inactive';
    -- D-F02: re-check validity windows against the clock after every lock is held
    ELSIF clock_timestamp() AT TIME ZONE 'UTC' >= least(ch_exp, e.expires_at) THEN
      why := 'challenge_invalid';
    ELSIF p_user_verified IS NOT TRUE THEN
      why := 'user_verification_required';
    ELSIF p_algorithm NOT IN (-7, -8, -257) THEN
      why := 'algorithm_unsupported';
    END IF;
  END IF;
  IF why IS NULL THEN
    BEGIN
      INSERT INTO identity.staff_credential(id, staff_id, credential_id, public_key, algorithm, sign_count, transports, label)
      VALUES (new_pk, ch_staff, p_credential_id, p_public_key, p_algorithm, p_sign_count,
              coalesce(p_transports, '{}'), p_label);
    EXCEPTION
      WHEN unique_violation THEN why := 'credential_exists';
      WHEN check_violation THEN why := 'credential_malformed';
    END;
  END IF;
  IF why IS NOT NULL THEN
    PERFORM identity.audit_write('system:identity_svc', 'passkey.register.finish', e.id, 'deny', jsonb_build_object('reason', why));
    RETURN QUERY SELECT false, why, NULL::text, NULL::text;
    RETURN;
  END IF;
  UPDATE identity.staff_enrollment SET consumed_at = clock_timestamp() AT TIME ZONE 'UTC', credential_pk = new_pk WHERE id = e.id;
  PERFORM identity.audit_write('user:' || ch_staff, 'passkey.register', new_pk, 'allow',
    jsonb_build_object('enrollment', e.id, 'algorithm', p_algorithm));
  RETURN QUERY SELECT true, NULL::text, ch_staff, new_pk;
END;
$$;

-- ═══════════════════════════ 5. Login (usernameless, discoverable credential) ═══════════════════
-- No account is specified at login, so account enumeration has no foothold.
-- D-F03: the challenge is bound to the SHA-256 of a pre-login browser id (a random __Host- cookie set at begin);
-- finish must present the same browser, so a login started in one browser cannot be completed in another
-- (login CSRF / session fixation).
CREATE FUNCTION identity.passkey_login_begin(p_challenge_hash text, p_binding text) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '3s' AS $$
BEGIN
  PERFORM identity.txn_guard();
  PERFORM identity.challenge_sweep();
  IF (SELECT count(*) FROM identity.webauthn_challenge
       WHERE purpose = 'login' AND consumed_at IS NULL AND expires_at > (clock_timestamp() AT TIME ZONE 'UTC')) >= 10000 THEN
    PERFORM identity.audit_write('system:identity_svc', 'passkey.login.begin', NULL, 'deny', '{"reason":"challenge_capacity"}');
    RETURN false;
  END IF;
  INSERT INTO identity.webauthn_challenge(challenge_hash, purpose, binding, created_at, expires_at)
  VALUES (p_challenge_hash, 'login', p_binding, clock_timestamp() AT TIME ZONE 'UTC', (clock_timestamp() AT TIME ZONE 'UTC') + interval '5 minutes');
  RETURN true;
END;
$$;

-- Fetches the public key needed for verification. Returns nothing unless the credential is valid and the staff
-- member is active. Unknown, revoked and suspended look identical; nothing is consumed.
CREATE FUNCTION identity.passkey_login_credential(p_credential_id text)
  RETURNS TABLE (public_key bytea, sign_count bigint, transports text[])
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '3s' AS $$
  SELECT c.public_key, c.sign_count, c.transports
    FROM identity.staff_credential c JOIN identity.staff s ON s.id = c.staff_id
   WHERE c.credential_id = p_credential_id AND c.revoked_at IS NULL AND s.status = 'active'
$$;

-- Finish: called only after the service has verified the signature with SimpleWebAuthn.
-- In one transaction: consume the challenge, lock the credential and the staff member (serializes against
-- revocation and suspension), check UV, the user handle and the counter, update the counter, audit, and
-- create the session.
-- H02-D (B-F02/B-F03): a session can only be created here. Its staff member and credential come from the
-- verified, locked credential, never from caller-supplied parameters. Absolute lifetime is 12 hours.
-- The session id and CSRF token are generated by the service; only their SHA-256 is passed in and stored.
-- Counter rule (passkeys may stay at 0): if both are 0, allow. Otherwise the new value must be strictly greater.
-- A regression is audited as a possible clone. The counter is not the only clone-detection signal.
CREATE FUNCTION identity.passkey_login_finish(
    p_challenge_hash text, p_binding text, p_credential_id text, p_new_count bigint, p_user_verified boolean, p_user_handle bytea,
    p_session_hash text, p_csrf_hash text)
  RETURNS TABLE (ok boolean, reason text, staff_id text, credential_pk text, session_expires_at timestamptz)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '3s' AS $$
DECLARE
  ch_exp timestamp;
  c identity.staff_credential%ROWTYPE;
  s identity.staff%ROWTYPE;
  why text;
  now_utc timestamp;
  owner_id text;
BEGIN
  PERFORM identity.txn_guard();
  SELECT x.expires_at INTO ch_exp FROM identity.challenge_consume(p_challenge_hash, 'login', p_binding) x;
  IF ch_exp IS NULL THEN
    why := 'challenge_invalid';
  ELSE
    -- D-F01 lock order: staff (FOR SHARE) before the credential. staff_id of a credential is immutable,
    -- so the unlocked peek cannot point at the wrong staff row.
    SELECT cr.staff_id INTO owner_id FROM identity.staff_credential cr WHERE cr.credential_id = p_credential_id;
    IF owner_id IS NOT NULL THEN
      s := identity.staff_lock(owner_id, false);
      SELECT * INTO c FROM identity.staff_credential WHERE credential_id = p_credential_id FOR UPDATE;
    END IF;
    IF c.id IS NULL THEN why := 'credential_unknown';
    ELSIF c.revoked_at IS NOT NULL THEN why := 'credential_revoked';
    ELSIF s.status <> 'active' THEN why := 'staff_inactive';
    ELSIF clock_timestamp() AT TIME ZONE 'UTC' >= ch_exp THEN why := 'challenge_invalid';  -- D-F02: after the locks
    ELSIF p_user_verified IS NOT TRUE THEN why := 'user_verification_required';
    ELSIF p_user_handle IS DISTINCT FROM s.webauthn_handle THEN why := 'user_handle_mismatch';
    ELSIF p_new_count IS NULL OR p_new_count < 0 THEN why := 'counter_invalid';
    ELSIF (p_new_count > 0 OR c.sign_count > 0) AND p_new_count <= c.sign_count THEN why := 'counter_regression';
    ELSIF p_session_hash IS NULL OR p_session_hash !~ '^[0-9a-f]{64}$' OR p_csrf_hash IS NULL OR p_csrf_hash !~ '^[0-9a-f]{64}$'
          OR p_session_hash = p_csrf_hash THEN why := 'session_malformed';
    END IF;
  END IF;
  IF why IS NOT NULL THEN
    PERFORM identity.audit_write('system:identity_svc', 'passkey.login', c.id, 'deny', jsonb_build_object('reason', why));
    RETURN QUERY SELECT false, why, NULL::text, NULL::text, NULL::timestamptz;
    RETURN;
  END IF;
  now_utc := clock_timestamp() AT TIME ZONE 'UTC';  -- D-F02: read the clock only after every lock is held
  UPDATE identity.staff_credential SET sign_count = greatest(c.sign_count, p_new_count),
         last_used_at = now_utc WHERE id = c.id;
  INSERT INTO identity.staff_session(id_hash, staff_id, credential_id, created_at, last_seen_at, absolute_expires_at, csrf_hash)
  VALUES (p_session_hash, s.id, c.id, now_utc, now_utc, now_utc + interval '12 hours', p_csrf_hash);
  PERFORM identity.audit_write('user:' || s.id, 'passkey.login', c.id, 'allow', '{"session":"created"}');
  RETURN QUERY SELECT true, NULL::text, s.id, c.id, (now_utc + interval '12 hours') AT TIME ZONE 'UTC';
END;
$$;

-- When service-side verification fails (wrong origin, bad signature, library-detected counter regression, etc.)
-- the challenge is consumed anyway, so it cannot be retried within its validity window, and the attempt is audited.
CREATE FUNCTION identity.passkey_challenge_burn(p_challenge_hash text, p_purpose text, p_reason text)
  RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '3s' AS $$
BEGIN
  PERFORM identity.txn_guard();
  IF p_purpose NOT IN ('register', 'login')
     OR p_reason NOT IN ('verification_failed', 'counter_regression', 'credential_unknown', 'response_malformed') THEN
    RAISE EXCEPTION 'invalid burn request' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  UPDATE identity.webauthn_challenge SET consumed_at = clock_timestamp() AT TIME ZONE 'UTC'
   WHERE challenge_hash = p_challenge_hash AND purpose = p_purpose AND consumed_at IS NULL;
  PERFORM identity.audit_write('system:identity_svc', 'passkey.' || p_purpose, NULL, 'deny', jsonb_build_object('reason', p_reason));
END;
$$;

-- ═══════════════════════════ 6. Credential revocation (core) ═════════════════════════════════
-- Revoking a credential also revokes every session established with it, in the same transaction (immediately blocks later verification and use).
-- Not granted to svc at this step: only the offline owner can call it. H02-D/E/F add session-authenticated, permission-checked wrappers.
-- Core (not granted to anyone; only callable by this file's offline wrapper and by H02-D/E/F session-authenticated functions)
CREATE FUNCTION identity.credential_revoke_core(p_actor text, p_credential_pk text, p_reason text)
  RETURNS boolean LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  c identity.staff_credential%ROWTYPE;
  n int;
  owner_id text;
BEGIN
  IF p_reason IS NULL OR p_reason !~ '^[a-z_]{3,40}$' THEN
    RAISE EXCEPTION 'revocation reason required' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  -- D-F01 lock order: staff exclusively (per-staff serialization), then the credential, then its sessions
  SELECT cr.staff_id INTO owner_id FROM identity.staff_credential cr WHERE cr.id = p_credential_pk;
  IF owner_id IS NULL THEN RETURN false; END IF;
  PERFORM identity.staff_lock(owner_id, true);
  SELECT * INTO c FROM identity.staff_credential WHERE id = p_credential_pk FOR UPDATE;
  IF c.id IS NULL OR c.revoked_at IS NOT NULL THEN RETURN false; END IF;
  UPDATE identity.staff_credential SET revoked_at = clock_timestamp() AT TIME ZONE 'UTC', revoked_by = p_actor WHERE id = c.id;
  UPDATE identity.staff_session SET revoked_at = clock_timestamp() AT TIME ZONE 'UTC', revoke_reason = 'credential_revoked'
   WHERE credential_id = c.id AND revoked_at IS NULL;
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM identity.audit_write(p_actor, 'passkey.revoke', c.id, 'allow',
    jsonb_build_object('staff', c.staff_id, 'reason', p_reason, 'sessions_revoked', n));
  RETURN true;
END;
$$;

-- Offline wrapper: only the offline owner (session_user is an owner member) may call it
CREATE FUNCTION identity.credential_revoke(p_actor text, p_credential_pk text, p_reason text)
  RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF p_actor IS DISTINCT FROM 'bootstrap:offline' OR NOT identity.offline_context() THEN
    RAISE EXCEPTION 'offline revocation only from an offline owner session' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN identity.credential_revoke_core(p_actor, p_credential_pk, p_reason);
END;
$$;

-- ═══════════════════════════ 7. Privileges ════════════════════════════════════════════
REVOKE ALL ON ALL TABLES IN SCHEMA identity FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA identity FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
  identity.passkey_registration_begin(text, text),
  identity.passkey_registration_finish(text, text, text, bytea, integer, bigint, text[], boolean, text),
  identity.passkey_login_begin(text, text),
  identity.passkey_login_credential(text),
  identity.passkey_login_finish(text, text, text, bigint, boolean, bytea, text, text),
  identity.passkey_challenge_burn(text, text, text)
TO yy_identity_svc;

-- ═══════════════════════════ 8. Install-time self-check ═══════════════════════════════════
DO $$
DECLARE
  f record;
  allowed text[] := ARRAY['passkey_registration_begin', 'passkey_registration_finish', 'passkey_login_begin',
                          'passkey_login_credential', 'passkey_login_finish', 'passkey_challenge_burn'];
BEGIN
  FOR f IN SELECT p.oid, p.proname, p.prosecdef FROM pg_proc p WHERE p.pronamespace = 'identity'::regnamespace LOOP
    IF has_function_privilege('yy_identity_svc', f.oid, 'EXECUTE') <> (f.proname = ANY (allowed)) THEN
      RAISE EXCEPTION 'h02-c self-check: yy_identity_svc EXECUTE on % is wrong', f.proname;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yy_app') AND has_function_privilege('yy_app', f.oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'h02-c self-check: yy_app must not execute %', f.proname;
    END IF;
    IF f.prosecdef AND NOT (f.proname = ANY (allowed) OR f.proname = 'credential_revoke') THEN
      RAISE EXCEPTION 'h02-c self-check: unexpected SECURITY DEFINER %', f.proname;
    END IF;
  END LOOP;
END;
$$;
