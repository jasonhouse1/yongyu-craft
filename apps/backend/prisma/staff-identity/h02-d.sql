-- WO-H02-K06-IDENTITY-01 · H02-D：Session、登入、登出、停權（SQL 候選）。
--
-- 性質：候選檔，不是 migration；在 h02-b、h02-c 之後以 yy_identity_owner 安裝；只在 CI 拋棄式 PostgreSQL 驗收。
--
-- Session 規則：
--   - 只在 passkey_login_finish（h02-c）同一交易內建立：員工與憑證取自已驗證、已鎖定的憑證（B-F02）。
--   - 只存識別碼與 CSRF token 的 SHA-256；閒置 30 分鐘、絕對 12 小時；過期即標記撤銷（expired）。
--   - 停權／離職、憑證撤銷：同一交易撤銷該員工／該憑證的全部 session（B-F03）；
--     登入與停權／撤銷以列鎖序列化：先停權則登入被拒，先登入則新 session 隨停權一起被撤。
--   - 驗證 session 時同一查詢再檢查員工狀態與憑證狀態（縱深：即使串聯撤銷漏掉也不放行）。
-- 本步開放給 yy_identity_svc：session_validate、session_logout、session_logout_all、session_revoke_own_credential。
-- D 補強（GPT 核定 654c5db）：D-F01 全域鎖定順序 staff → credential → session（同員工多列操作取員工排他鎖）；
--   D-F02 取得全部鎖後才讀時鐘、只允許 READ COMMITTED、statement_timeout 必須有上限、入口函式 lock_timeout=3s；
--   D-F03 狀態變更一律驗 CSRF（只比對雜湊），撤銷 passkey 另需 5 分鐘內 step-up（H02-F 前 fail-closed）。
-- 線上停權他人、撤銷他人 session／憑證需權限＋step-up：留 H02-E／F。

SET search_path = identity, pg_catalog;

-- ═══════════════════════════ 1. Session 建立守門（B-F02）════════════════════════════
-- 不論由哪個入口新增，session 的憑證必須屬於同一員工、未撤銷，且員工在職。
CREATE FUNCTION identity.session_insert_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM identity.staff_credential c JOIN identity.staff s ON s.id = c.staff_id
                  WHERE c.id = NEW.credential_id AND c.staff_id = NEW.staff_id AND c.revoked_at IS NULL AND s.status = 'active') THEN
    RAISE EXCEPTION 'session must belong to an active staff member and one of their unrevoked credentials'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.revoked_at IS NOT NULL OR NEW.step_up_at IS NOT NULL THEN
    RAISE EXCEPTION 'new session must be open and without step-up' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER session_insert_guard BEFORE INSERT ON identity.staff_session
  FOR EACH ROW EXECUTE FUNCTION identity.session_insert_guard();

-- ═══════════════════════════ 2. 停權／離職串聯撤銷（B-F03）════════════════════════════
CREATE FUNCTION identity.staff_status_cascade() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  n int;
BEGIN
  IF NEW.status <> 'active' AND OLD.status = 'active' THEN
    UPDATE identity.staff_session SET revoked_at = clock_timestamp() AT TIME ZONE 'UTC', revoke_reason = 'staff_suspended'
     WHERE staff_id = NEW.id AND revoked_at IS NULL;
    GET DIAGNOSTICS n = ROW_COUNT;
    INSERT INTO identity.audit(actor, action, target, outcome, detail)
    VALUES ('system:identity_db', 'staff.' || NEW.status, NEW.id, 'allow', jsonb_build_object('sessions_revoked', n));
  END IF;
  RETURN NULL;
END;
$$;
CREATE TRIGGER staff_status_cascade AFTER UPDATE OF status ON identity.staff
  FOR EACH ROW EXECUTE FUNCTION identity.staff_status_cascade();

-- ═══════════════════════════ 3. 內部：鎖定並驗證 session ════════════════════════════════
-- D-F01：依全域鎖定順序（staff → credential → session，見 h02-c staff_lock）取得鎖，與停權（UPDATE staff）、
-- 撤銷憑證（credential_revoke_core）方向一致，不會形成循環等待。p_exclusive＝同員工多列操作（全部登出、撤銷
-- 憑證）以員工列排他鎖序列化；持有員工排他鎖時，該員工其餘列不會再被他人爭用。
-- D-F02：所有鎖取得後才讀時鐘判定期限（等待列鎖期間跨過期限即視為過期）。
-- 回傳有效 session（並鎖定）；過期者在此標記撤銷。未授權給任何角色，只供本檔與 E／F 的函式使用。
CREATE FUNCTION identity.session_lock(p_hash text, p_exclusive boolean)
  RETURNS identity.staff_session LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  ss identity.staff_session%ROWTYPE;
  peek_staff text;
  peek_cred text;
  s identity.staff%ROWTYPE;
  cred_revoked timestamp;
  cred_found boolean;
  now_utc timestamp;
BEGIN
  IF p_hash IS NULL OR p_hash !~ '^[0-9a-f]{64}$' THEN RETURN NULL; END IF;
  -- 未加鎖的窺看：staff_id／credential_id 不可變（h02-b 守門），只用來決定要鎖哪一列
  SELECT x.staff_id, x.credential_id INTO peek_staff, peek_cred FROM identity.staff_session x WHERE x.id_hash = p_hash;
  IF peek_staff IS NULL THEN RETURN NULL; END IF;
  s := identity.staff_lock(peek_staff, p_exclusive);
  SELECT true, c.revoked_at INTO cred_found, cred_revoked FROM identity.staff_credential c WHERE c.id = peek_cred FOR SHARE;
  SELECT * INTO ss FROM identity.staff_session WHERE id_hash = p_hash FOR UPDATE;
  IF ss.id_hash IS NULL OR ss.revoked_at IS NOT NULL THEN RETURN NULL; END IF;
  -- 縱深：員工在職、憑證未撤銷（串聯撤銷之外再檢查一次，值為取得鎖後的最新版本）
  IF s.id IS NULL OR s.status <> 'active' OR cred_found IS NULL OR cred_revoked IS NOT NULL THEN RETURN NULL; END IF;
  now_utc := clock_timestamp() AT TIME ZONE 'UTC';
  IF now_utc >= ss.absolute_expires_at OR now_utc >= ss.last_seen_at + interval '30 minutes' THEN
    UPDATE identity.staff_session SET revoked_at = now_utc, revoke_reason = 'expired' WHERE id_hash = p_hash;
    RETURN NULL;
  END IF;
  RETURN ss;
END;
$$;

-- CSRF（D-F03）：狀態變更一律要求與該 session 綁定的 CSRF token（只比對雜湊）；缺少、錯誤或拿別的 session 的都拒絕
CREATE FUNCTION identity.session_csrf_ok(p_ss identity.staff_session, p_csrf_hash text, p_action text) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF p_csrf_hash IS NOT NULL AND p_csrf_hash ~ '^[0-9a-f]{64}$' AND p_csrf_hash = p_ss.csrf_hash THEN RETURN true; END IF;
  PERFORM identity.audit_write('user:' || p_ss.staff_id, p_action, NULL, 'deny', '{"reason":"csrf_invalid"}');
  RETURN false;
END;
$$;

-- ═══════════════════════════ 4. 服務可呼叫的 session 函式 ════════════════════════════════
-- 驗證並續期（閒置計時；最多每 60 秒寫一次，絕對期限不變）。唯讀請求用，不需 CSRF。失敗一律回 ok=false，不分原因。
CREATE FUNCTION identity.session_validate(p_session_hash text)
  RETURNS TABLE (ok boolean, staff_id text, credential_pk text, step_up_at timestamptz, absolute_expires_at timestamptz)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '3s' AS $$
DECLARE
  ss identity.staff_session%ROWTYPE;
  now_utc timestamp;
BEGIN
  PERFORM identity.txn_guard();
  ss := identity.session_lock(p_session_hash, false);
  IF ss.id_hash IS NULL THEN
    RETURN QUERY SELECT false, NULL::text, NULL::text, NULL::timestamptz, NULL::timestamptz;
    RETURN;
  END IF;
  now_utc := clock_timestamp() AT TIME ZONE 'UTC';
  IF now_utc - ss.last_seen_at >= interval '60 seconds' THEN
    UPDATE identity.staff_session SET last_seen_at = least(now_utc, ss.absolute_expires_at) WHERE id_hash = ss.id_hash;
  END IF;
  RETURN QUERY SELECT true, ss.staff_id, ss.credential_id, ss.step_up_at AT TIME ZONE 'UTC', ss.absolute_expires_at AT TIME ZONE 'UTC';
END;
$$;

CREATE FUNCTION identity.session_logout(p_session_hash text, p_csrf_hash text) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '3s' AS $$
DECLARE
  ss identity.staff_session%ROWTYPE;
BEGIN
  PERFORM identity.txn_guard();
  ss := identity.session_lock(p_session_hash, false);
  IF ss.id_hash IS NULL OR NOT identity.session_csrf_ok(ss, p_csrf_hash, 'session.logout') THEN RETURN false; END IF;
  UPDATE identity.staff_session SET revoked_at = clock_timestamp() AT TIME ZONE 'UTC', revoke_reason = 'logout' WHERE id_hash = ss.id_hash;
  PERFORM identity.audit_write('user:' || ss.staff_id, 'session.logout', NULL, 'allow', '{}');
  RETURN true;
END;
$$;

-- 登出本人所有裝置（含目前這個）：員工列排他鎖，與另一裝置同時全部登出、停權、撤銷憑證序列化
CREATE FUNCTION identity.session_logout_all(p_session_hash text, p_csrf_hash text) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '3s' AS $$
DECLARE
  ss identity.staff_session%ROWTYPE;
  n int;
BEGIN
  PERFORM identity.txn_guard();
  ss := identity.session_lock(p_session_hash, true);
  IF ss.id_hash IS NULL OR NOT identity.session_csrf_ok(ss, p_csrf_hash, 'session.logout_all') THEN RETURN 0; END IF;
  UPDATE identity.staff_session SET revoked_at = clock_timestamp() AT TIME ZONE 'UTC', revoke_reason = 'logout'
   WHERE staff_id = ss.staff_id AND revoked_at IS NULL;
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM identity.audit_write('user:' || ss.staff_id, 'session.logout_all', NULL, 'allow', jsonb_build_object('sessions_revoked', n));
  RETURN n;
END;
$$;

-- 撤銷自己的 passkey（如手機遺失但另一裝置仍可登入）。要求 CSRF＋5 分鐘內的 step-up（D-F03；step-up 由 H02-F
-- 提供，在那之前此入口 fail-closed）。只能撤銷屬於本人的憑證；不得撤銷最後一把有效憑證（避免自鎖）。
CREATE FUNCTION identity.session_revoke_own_credential(p_session_hash text, p_csrf_hash text, p_credential_pk text)
  RETURNS TABLE (ok boolean, reason text)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '3s' AS $$
DECLARE
  ss identity.staff_session%ROWTYPE;
  owner_id text;
  remaining int;
BEGIN
  PERFORM identity.txn_guard();
  ss := identity.session_lock(p_session_hash, true);
  IF ss.id_hash IS NULL THEN RETURN QUERY SELECT false, 'session_invalid'; RETURN; END IF;
  IF NOT identity.session_csrf_ok(ss, p_csrf_hash, 'passkey.revoke_own') THEN RETURN QUERY SELECT false, 'csrf_invalid'; RETURN; END IF;
  IF ss.step_up_at IS NULL OR clock_timestamp() AT TIME ZONE 'UTC' > ss.step_up_at + interval '5 minutes' THEN
    PERFORM identity.audit_write('user:' || ss.staff_id, 'passkey.revoke_own', NULL, 'deny', '{"reason":"step_up_required"}');
    RETURN QUERY SELECT false, 'step_up_required'; RETURN;
  END IF;
  SELECT c.staff_id INTO owner_id FROM identity.staff_credential c WHERE c.id = p_credential_pk AND c.revoked_at IS NULL FOR UPDATE;
  IF owner_id IS DISTINCT FROM ss.staff_id THEN
    PERFORM identity.audit_write('user:' || ss.staff_id, 'passkey.revoke_own', NULL, 'deny', '{"reason":"not_own_credential"}');
    RETURN QUERY SELECT false, 'not_own_credential'; RETURN;
  END IF;
  SELECT count(*) INTO remaining FROM identity.staff_credential c WHERE c.staff_id = ss.staff_id AND c.revoked_at IS NULL;
  IF remaining <= 1 THEN
    PERFORM identity.audit_write('user:' || ss.staff_id, 'passkey.revoke_own', p_credential_pk, 'deny', '{"reason":"last_credential"}');
    RETURN QUERY SELECT false, 'last_credential'; RETURN;
  END IF;
  PERFORM identity.credential_revoke_core('user:' || ss.staff_id, p_credential_pk, 'self_revoked');
  RETURN QUERY SELECT true, NULL::text;
END;
$$;

-- ═══════════════════════════ 5. 權限 ════════════════════════════════════════════
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA identity FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
  identity.session_validate(text),
  identity.session_logout(text, text),
  identity.session_logout_all(text, text),
  identity.session_revoke_own_credential(text, text, text)
TO yy_identity_svc;

-- ═══════════════════════════ 6. 安裝時自我檢查 ═══════════════════════════════════
DO $$
DECLARE
  f record;
  allowed text[] := ARRAY['passkey_registration_begin', 'passkey_registration_finish', 'passkey_login_begin',
                          'passkey_login_credential', 'passkey_login_finish', 'passkey_challenge_burn',
                          'session_validate', 'session_logout', 'session_logout_all', 'session_revoke_own_credential'];
BEGIN
  FOR f IN SELECT p.oid, p.proname, p.prosecdef FROM pg_proc p WHERE p.pronamespace = 'identity'::regnamespace LOOP
    IF has_function_privilege('yy_identity_svc', f.oid, 'EXECUTE') <> (f.proname = ANY (allowed)) THEN
      RAISE EXCEPTION 'h02-d self-check: yy_identity_svc EXECUTE on % is wrong', f.proname;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yy_app') AND has_function_privilege('yy_app', f.oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'h02-d self-check: yy_app must not execute %', f.proname;
    END IF;
    IF f.prosecdef AND NOT (f.proname = ANY (allowed) OR f.proname = 'credential_revoke') THEN
      RAISE EXCEPTION 'h02-d self-check: unexpected SECURITY DEFINER %', f.proname;
    END IF;
  END LOOP;
END;
$$;
