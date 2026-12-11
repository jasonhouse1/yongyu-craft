-- WO-H02-K06-IDENTITY-01 · H02-E：RBAC、CSRF、線上管理入口（SQL 候選）。
--
-- 性質：候選檔，不是 migration；在 h02-b、c、d 之後以 yy_identity_owner 安裝；只在 CI 拋棄式 PostgreSQL 驗收。
--
-- 原則（GPT 654c5db 核定）：
--   - 操作者身分只由有效 session 推導；沒有任何函式接受 actor／staffId／role／permission 作為「我是誰」的輸入。
--   - 預設拒絕：沒有對應權限即拒絕；權限檢查與寫入在同一交易、同一組列鎖下完成（角色授予列 FOR SHARE，
--     撤銷角色的交易與之序列化，E-08）。
--   - 狀態變更一律驗 CSRF（雜湊比對，h02-d session_csrf_ok）。
--   - 敏感權限（permission.sensitive）一律另需「step-up 授權單」：綁定該 session 與操作摘要
--     op_digest(action, target)、5 分鐘、一次性。授權單只能由 H02-F 的 step-up 流程發出；本步沒有任何
--     入口能產生授權單，所以所有敏感操作在 H02-F 完成前 fail-closed（E-12）。驗收以擁有者直接寫入
--     授權單模擬 H02-F，只用來證明放行路徑與一次性。
--   - 跨員工操作依員工 id 遞增取鎖（D-F01）；目標員工取排他鎖。
-- 本步開放給 yy_identity_svc：rbac_authorize、staff_whoami、staff_enrollment_issue、staff_set_status、
--   staff_sessions_revoke、credential_revoke_other。
-- 不在本步：敏感角色授予、既有員工帳號復原（重新邀請已有憑證者）、復權（H02-F，雙人核准）。

SET search_path = identity, pg_catalog;

-- ═══════════════════════════ 1. Step-up 授權單（H02-F 發出；本步只消耗）══════════════════════
CREATE TABLE identity.step_up_grant (
    id            BIGSERIAL PRIMARY KEY,
    session_hash  TEXT NOT NULL REFERENCES identity.staff_session(id_hash) ON DELETE RESTRICT,
    op_digest     TEXT NOT NULL CHECK (op_digest ~ '^[0-9a-f]{64}$'),
    created_at    TIMESTAMP(3) NOT NULL DEFAULT (clock_timestamp() AT TIME ZONE 'UTC'),
    expires_at    TIMESTAMP(3) NOT NULL,
    consumed_at   TIMESTAMP(3),
    CHECK (expires_at > created_at AND expires_at <= created_at + interval '5 minutes')
);
CREATE INDEX step_up_grant_open_idx ON identity.step_up_grant(session_hash, op_digest) WHERE consumed_at IS NULL;

CREATE FUNCTION identity.step_up_grant_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'step-up grants are never deleted' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NEW.id <> OLD.id OR NEW.session_hash <> OLD.session_hash OR NEW.op_digest <> OLD.op_digest
     OR NEW.created_at <> OLD.created_at OR NEW.expires_at <> OLD.expires_at OR OLD.consumed_at IS NOT NULL THEN
    RAISE EXCEPTION 'step-up grant is immutable except a single consumption' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER step_up_grant_guard BEFORE UPDATE OR DELETE ON identity.step_up_grant
  FOR EACH ROW EXECUTE FUNCTION identity.step_up_grant_guard();

-- 操作摘要：資料庫自己計算（服務不能自報摘要）；H02-F 發授權單時使用同一函式
CREATE FUNCTION identity.op_digest(p_action text, p_target text) RETURNS text
  LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT encode(sha256(convert_to(p_action || chr(31) || coalesce(p_target, ''), 'UTF8')), 'hex')
$$;

-- ═══════════════════════════ 2. B-F06：所有身分表禁止 TRUNCATE ═══════════════════════════
CREATE FUNCTION identity.no_truncate() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RAISE EXCEPTION '% cannot be truncated', TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
END;
$$;
DO $$
DECLARE
  t record;
BEGIN
  FOR t IN SELECT c.oid::regclass AS rel, c.relname FROM pg_class c
            WHERE c.relnamespace = 'identity'::regnamespace AND c.relkind = 'r' AND c.relname <> 'audit' LOOP
    EXECUTE format('CREATE TRIGGER no_truncate BEFORE TRUNCATE ON %s FOR EACH STATEMENT EXECUTE FUNCTION identity.no_truncate()', t.rel);
  END LOOP;
END;
$$;

-- ═══════════════════════════ 3. 內部：取鎖與授權核心 ═══════════════════════════════════
-- 跨員工：依 id 遞增取鎖；目標員工排他、操作者共享（同一人時只取排他）
CREATE FUNCTION identity.staff_lock_pair(p_actor text, p_target text) RETURNS void
  LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF p_target IS NULL OR p_actor = p_target THEN
    PERFORM identity.staff_lock(coalesce(p_target, p_actor), p_target IS NOT NULL);
  ELSIF p_actor < p_target THEN
    PERFORM identity.staff_lock(p_actor, false);
    PERFORM identity.staff_lock(p_target, true);
  ELSE
    PERFORM identity.staff_lock(p_target, true);
    PERFORM identity.staff_lock(p_actor, false);
  END IF;
END;
$$;

-- 授權核心：session（操作者）→ CSRF → 權限（鎖住授予列）→ 敏感權限另消耗 step-up 授權單。
-- 失敗回 NULL 並稽核拒絕原因（不 raise，稽核才不會被回滾）。未授權給任何角色。
CREATE FUNCTION identity.authorize(p_session_hash text, p_csrf_hash text, p_csrf_required boolean,
                                   p_permission text, p_action text, p_target_staff text, p_target text)
  RETURNS identity.staff_session LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  ss identity.staff_session%ROWTYPE;
  actor text;
  is_sensitive boolean;
  grant_id bigint;
BEGIN
  SELECT p.sensitive INTO is_sensitive FROM identity.permission p WHERE p.key = p_permission;
  IF is_sensitive IS NULL THEN
    RAISE EXCEPTION 'unknown permission' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF p_session_hash ~ '^[0-9a-f]{64}$' THEN
    SELECT x.staff_id INTO actor FROM identity.staff_session x WHERE x.id_hash = p_session_hash;
  END IF;
  IF actor IS NOT NULL THEN PERFORM identity.staff_lock_pair(actor, p_target_staff); END IF;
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
    UPDATE identity.step_up_grant g SET consumed_at = clock_timestamp() AT TIME ZONE 'UTC'
     WHERE g.id = (SELECT g2.id FROM identity.step_up_grant g2
                    WHERE g2.session_hash = ss.id_hash AND g2.op_digest = identity.op_digest(p_action, p_target)
                      AND g2.consumed_at IS NULL AND g2.expires_at > clock_timestamp() AT TIME ZONE 'UTC'
                    ORDER BY g2.id LIMIT 1 FOR UPDATE)
    RETURNING g.id INTO grant_id;
    IF grant_id IS NULL THEN
      PERFORM identity.audit_write('user:' || ss.staff_id, p_action, p_target, 'deny',
        jsonb_build_object('reason', 'step_up_required', 'permission', p_permission));
      RETURN NULL;
    END IF;
  END IF;
  RETURN ss;
END;
$$;

-- ═══════════════════════════ 4. 服務可呼叫的函式 ════════════════════════════════════
-- 一般權限判定（給其他模組的路由守門用）。只接受非敏感權限；敏感權限必須走專用入口（同交易內重驗＋step-up）。
-- p_state_changing=true 時必須帶 CSRF。拒絕回 ok=false。
CREATE FUNCTION identity.rbac_authorize(p_session_hash text, p_csrf_hash text, p_permission text, p_state_changing boolean)
  RETURNS TABLE (ok boolean, staff_id text)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '3s' AS $$
DECLARE
  ss identity.staff_session%ROWTYPE;
  sens boolean;
BEGIN
  PERFORM identity.txn_guard();
  SELECT p.sensitive INTO sens FROM identity.permission p WHERE p.key = p_permission;
  IF sens IS DISTINCT FROM false THEN
    PERFORM identity.audit_write('system:identity_svc', 'rbac.authorize', NULL, 'deny',
      jsonb_build_object('reason', CASE WHEN sens THEN 'sensitive_needs_dedicated_entry' ELSE 'unknown_permission' END));
    RETURN QUERY SELECT false, NULL::text; RETURN;
  END IF;
  ss := identity.authorize(p_session_hash, p_csrf_hash, p_state_changing IS NOT FALSE, p_permission, 'rbac.authorize', NULL, p_permission);
  IF ss.id_hash IS NULL THEN RETURN QUERY SELECT false, NULL::text; RETURN; END IF;
  RETURN QUERY SELECT true, ss.staff_id;
END;
$$;

-- 目前登入者與其權限清單（唯讀；給介面顯示，不作為授權依據）
CREATE FUNCTION identity.staff_whoami(p_session_hash text)
  RETURNS TABLE (ok boolean, staff_id text, display_name text, permissions text[])
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '3s' AS $$
DECLARE
  ss identity.staff_session%ROWTYPE;
BEGIN
  PERFORM identity.txn_guard();
  ss := identity.session_lock(p_session_hash, false);
  IF ss.id_hash IS NULL THEN RETURN QUERY SELECT false, NULL::text, NULL::text, NULL::text[]; RETURN; END IF;
  RETURN QUERY SELECT true, s.id, s.display_name,
    coalesce((SELECT array_agg(DISTINCT rp.permission_key ORDER BY rp.permission_key)
                FROM identity.staff_role sr JOIN identity.role_permission rp ON rp.role_key = sr.role_key
               WHERE sr.staff_id = s.id AND sr.revoked_at IS NULL), '{}')
    FROM identity.staff s WHERE s.id = ss.staff_id;
END;
$$;

-- 線上首次註冊邀請：identity.staff.manage＋step-up。只能邀請從未有過任何 passkey 的在職員工
-- （已有／曾有憑證者重新邀請＝帳號復原，屬 H02-F 雙人核准）。同一人先前未用的邀請一併作廢。
-- 邀請 token 由服務產生，只傳雜湊進來。
CREATE FUNCTION identity.staff_enrollment_issue(p_session_hash text, p_csrf_hash text, p_target_staff text, p_token_hash text)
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
  ss := identity.authorize(p_session_hash, p_csrf_hash, true, 'identity.staff.manage', 'identity.enrollment.issue', p_target_staff, p_target_staff);
  IF ss.id_hash IS NULL THEN RETURN QUERY SELECT false, 'denied', NULL::text, NULL::timestamptz; RETURN; END IF;
  SELECT * INTO t FROM identity.staff WHERE id = p_target_staff;  -- 已在 authorize 取排他鎖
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

-- 線上停權／離職：identity.staff.manage＋step-up。不可對自己；復權不在此（H02-F）。
-- 狀態變更觸發 h02-d 串聯：同交易撤銷目標全部 session。
CREATE FUNCTION identity.staff_set_status(p_session_hash text, p_csrf_hash text, p_target_staff text, p_status text)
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
  ss := identity.authorize(p_session_hash, p_csrf_hash, true, 'identity.staff.manage', act, p_target_staff, p_target_staff);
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

-- 撤銷他人全部 session：identity.session.revoke＋step-up。不可對自己（自己用 session_logout_all）。
CREATE FUNCTION identity.staff_sessions_revoke(p_session_hash text, p_csrf_hash text, p_target_staff text)
  RETURNS TABLE (ok boolean, reason text, sessions_revoked integer)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '3s' AS $$
DECLARE
  ss identity.staff_session%ROWTYPE;
  n int;
BEGIN
  PERFORM identity.txn_guard();
  ss := identity.authorize(p_session_hash, p_csrf_hash, true, 'identity.session.revoke', 'identity.session.revoke', p_target_staff, p_target_staff);
  IF ss.id_hash IS NULL THEN RETURN QUERY SELECT false, 'denied', 0; RETURN; END IF;
  IF p_target_staff = ss.staff_id OR NOT EXISTS (SELECT 1 FROM identity.staff WHERE id = p_target_staff) THEN
    PERFORM identity.audit_write('user:' || ss.staff_id, 'identity.session.revoke', p_target_staff, 'deny',
      jsonb_build_object('reason', CASE WHEN p_target_staff = ss.staff_id THEN 'self_target' ELSE 'target_invalid' END));
    RETURN QUERY SELECT false, CASE WHEN p_target_staff = ss.staff_id THEN 'self_target' ELSE 'target_invalid' END, 0; RETURN;
  END IF;
  UPDATE identity.staff_session SET revoked_at = clock_timestamp() AT TIME ZONE 'UTC', revoke_reason = 'admin_revoke'
   WHERE staff_id = p_target_staff AND revoked_at IS NULL;
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM identity.audit_write('user:' || ss.staff_id, 'identity.session.revoke', p_target_staff, 'allow', jsonb_build_object('sessions_revoked', n));
  RETURN QUERY SELECT true, NULL::text, n;
END;
$$;

-- 撤銷他人 passkey：identity.credential.revoke＋step-up。不可對自己的憑證（自己用 session_revoke_own_credential）。
CREATE FUNCTION identity.credential_revoke_other(p_session_hash text, p_csrf_hash text, p_credential_pk text)
  RETURNS TABLE (ok boolean, reason text)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '3s' AS $$
DECLARE
  ss identity.staff_session%ROWTYPE;
  owner_id text;
  why text;
BEGIN
  PERFORM identity.txn_guard();
  SELECT c.staff_id INTO owner_id FROM identity.staff_credential c WHERE c.id = p_credential_pk;  -- staff_id 不可變
  ss := identity.authorize(p_session_hash, p_csrf_hash, true, 'identity.credential.revoke', 'identity.credential.revoke', owner_id, p_credential_pk);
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

-- ═══════════════════════════ 5. 權限 ════════════════════════════════════════════
REVOKE ALL ON ALL TABLES IN SCHEMA identity FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA identity FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA identity FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
  identity.rbac_authorize(text, text, text, boolean),
  identity.staff_whoami(text),
  identity.staff_enrollment_issue(text, text, text, text),
  identity.staff_set_status(text, text, text, text),
  identity.staff_sessions_revoke(text, text, text),
  identity.credential_revoke_other(text, text, text)
TO yy_identity_svc;

-- ═══════════════════════════ 6. 安裝時自我檢查：權限矩陣（B-F06／E-11）═══════════════════
DO $$
DECLARE
  f record;
  t record;
  allowed text[] := ARRAY['passkey_registration_begin', 'passkey_registration_finish', 'passkey_login_begin',
                          'passkey_login_credential', 'passkey_login_finish', 'passkey_challenge_burn',
                          'session_validate', 'session_logout', 'session_logout_all', 'session_revoke_own_credential',
                          'rbac_authorize', 'staff_whoami', 'staff_enrollment_issue', 'staff_set_status',
                          'staff_sessions_revoke', 'credential_revoke_other'];
BEGIN
  FOR f IN SELECT p.oid, p.proname, p.prosecdef, p.proowner::regrole::text AS owner, coalesce(p.proconfig, '{}') AS cfg
             FROM pg_proc p WHERE p.pronamespace = 'identity'::regnamespace LOOP
    IF has_function_privilege('yy_identity_svc', f.oid, 'EXECUTE') <> (f.proname = ANY (allowed)) THEN
      RAISE EXCEPTION 'h02-e self-check: yy_identity_svc EXECUTE on % is wrong', f.proname;
    END IF;
    IF has_function_privilege('public', f.oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'h02-e self-check: PUBLIC must not execute %', f.proname;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yy_app') AND has_function_privilege('yy_app', f.oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'h02-e self-check: yy_app must not execute %', f.proname;
    END IF;
    IF f.prosecdef AND NOT (f.proname = ANY (allowed) OR f.proname = 'credential_revoke') THEN
      RAISE EXCEPTION 'h02-e self-check: unexpected SECURITY DEFINER %', f.proname;
    END IF;
    IF f.owner <> 'yy_identity_owner' THEN
      RAISE EXCEPTION 'h02-e self-check: % must be owned by yy_identity_owner', f.proname;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM unnest(f.cfg) c WHERE c LIKE 'search_path=%pg_temp') THEN
      RAISE EXCEPTION 'h02-e self-check: % must pin search_path with pg_temp last', f.proname;
    END IF;
    IF f.prosecdef AND f.proname <> 'credential_revoke' AND NOT ('lock_timeout=3s' = ANY (f.cfg)) THEN
      RAISE EXCEPTION 'h02-e self-check: % must carry lock_timeout', f.proname;
    END IF;
  END LOOP;
  FOR t IN SELECT c.oid::regclass AS rel, c.relname FROM pg_class c WHERE c.relnamespace = 'identity'::regnamespace AND c.relkind = 'r' LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_trigger g WHERE g.tgrelid = t.rel AND (g.tgtype & 32) <> 0) THEN
      RAISE EXCEPTION 'h02-e self-check: % has no TRUNCATE guard', t.relname;
    END IF;
    IF has_table_privilege('yy_identity_svc', t.rel, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN
      RAISE EXCEPTION 'h02-e self-check: yy_identity_svc must not access % directly', t.relname;
    END IF;
  END LOOP;
END;
$$;
