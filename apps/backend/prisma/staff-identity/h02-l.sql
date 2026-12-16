-- WO-H02-HERO-INTEGRATION-01 · I-Z-R2（WEB-GPT 裁定 7779647565）：WebAuthn 挑戰「單一時間來源」修補（候選，未凍結）。
--
-- 缺陷（I-Z-R1 §6，R1）：凍結的 h02-c.sql 中 identity.passkey_registration_begin／identity.passkey_login_begin 以兩次獨立的
-- clock_timestamp() 分別寫入 created_at 與 expires_at；兩欄為 TIMESTAMP(3)（毫秒四捨五入），兩次呼叫跨過 0.5 ms 進位邊界時
-- expires_at − created_at = 5 分 + 1 ms，違反凍結 CHECK（expires_at <= created_at + interval '5 minutes'）→ 23514（偶發 500）。
--
-- 修補：只覆寫這兩個函式的本體——先把時間取進一個 timestamp(3) 變數，再以同一個值寫 created_at 與 expires_at（與 h02-f
-- step_up_begin、h02-i passkey_add_own_begin 相同寫法）。其餘逐字保留：簽名、回傳型別、LANGUAGE、VOLATILE、SECURITY DEFINER、
-- search_path、lock_timeout、所有守門／鎖序／稽核／容量檢查與回傳值。凍結檔 h02-c.sql 與 CHECK 不動。
-- CREATE OR REPLACE 保留 owner 與 ACL；本檔安裝時自我檢查「覆寫前後」的 owner、ACL、prosecdef、proconfig、provolatile、
-- 參數與回傳型別完全一致，且新本體不再含兩次取時。
--
-- 安裝：以 yy_identity_owner、在 h02-k.sql 之後（identity 鏈最後；與 h02-j 互不依賴，可在 h02-j 之前或之後）。
-- 冪等：可重複執行（CREATE OR REPLACE；快照為工作階段暫存表，檔尾刪除）。逐句自動提交或單一交易執行皆可。

DROP TABLE IF EXISTS pg_temp.h02_l_before;
CREATE TEMP TABLE h02_l_before AS
  SELECT p.oid::regprocedure::text AS sig, pg_get_userbyid(p.proowner) AS owner, p.proacl::text AS acl, p.prosecdef,
         p.proconfig::text AS config, p.provolatile, p.proretset, p.prorettype::regtype::text AS rettype,
         pg_get_function_result(p.oid) AS result, p.prolang
    FROM pg_proc p
   WHERE p.oid IN ('identity.passkey_registration_begin(text,text)'::regprocedure, 'identity.passkey_login_begin(text,text)'::regprocedure);

CREATE OR REPLACE FUNCTION identity.passkey_registration_begin(p_token_hash text, p_challenge_hash text)
  RETURNS TABLE (ok boolean, staff_id text, user_handle bytea, display_name text, exclude_credential_ids text[])
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '3s' AS $$
DECLARE
  e identity.staff_enrollment%ROWTYPE;
  s identity.staff%ROWTYPE;
  open_n int;
  now_utc timestamp(3);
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
  -- I-Z-R2：單一時間來源（先依欄位精度 timestamp(3) 取值，created_at 與 expires_at 由同一值導出）
  now_utc := clock_timestamp() AT TIME ZONE 'UTC';
  INSERT INTO identity.webauthn_challenge(challenge_hash, purpose, staff_id, binding, created_at, expires_at)
  VALUES (p_challenge_hash, 'register', s.id, p_token_hash, now_utc, now_utc + interval '5 minutes');
  RETURN QUERY SELECT true, s.id, s.webauthn_handle, s.display_name,
    coalesce((SELECT array_agg(c.credential_id ORDER BY c.created_at) FROM identity.staff_credential c
               WHERE c.staff_id = s.id AND c.revoked_at IS NULL), '{}');
END;
$$;

CREATE OR REPLACE FUNCTION identity.passkey_login_begin(p_challenge_hash text, p_binding text) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '3s' AS $$
DECLARE
  now_utc timestamp(3);
BEGIN
  PERFORM identity.txn_guard();
  PERFORM identity.challenge_sweep();
  IF (SELECT count(*) FROM identity.webauthn_challenge
       WHERE purpose = 'login' AND consumed_at IS NULL AND expires_at > (clock_timestamp() AT TIME ZONE 'UTC')) >= 10000 THEN
    PERFORM identity.audit_write('system:identity_svc', 'passkey.login.begin', NULL, 'deny', '{"reason":"challenge_capacity"}');
    RETURN false;
  END IF;
  -- I-Z-R2：單一時間來源
  now_utc := clock_timestamp() AT TIME ZONE 'UTC';
  INSERT INTO identity.webauthn_challenge(challenge_hash, purpose, binding, created_at, expires_at)
  VALUES (p_challenge_hash, 'login', p_binding, now_utc, now_utc + interval '5 minutes');
  RETURN true;
END;
$$;

-- 安裝時自我檢查：覆寫前後的安全屬性與介面完全一致；新本體為單一時間來源
DO $$
DECLARE
  diff int;
  body text;
BEGIN
  IF (SELECT count(*) FROM h02_l_before) <> 2 THEN
    RAISE EXCEPTION 'h02-l self-check: the two h02-c begin functions must exist before this layer (install after h02-c..k)';
  END IF;
  SELECT count(*) INTO diff
    FROM h02_l_before b
    JOIN pg_proc p ON p.oid = b.sig::regprocedure
   WHERE pg_get_userbyid(p.proowner) IS DISTINCT FROM b.owner OR p.proacl::text IS DISTINCT FROM b.acl
      OR p.prosecdef IS DISTINCT FROM b.prosecdef OR p.proconfig::text IS DISTINCT FROM b.config
      OR p.provolatile IS DISTINCT FROM b.provolatile OR p.proretset IS DISTINCT FROM b.proretset
      OR p.prorettype::regtype::text IS DISTINCT FROM b.rettype OR pg_get_function_result(p.oid) IS DISTINCT FROM b.result
      OR p.prolang IS DISTINCT FROM b.prolang;
  IF diff <> 0 THEN
    RAISE EXCEPTION 'h02-l self-check: owner/ACL/SECURITY DEFINER/config/volatility/result changed on % function(s)', diff;
  END IF;
  FOR body IN SELECT p.prosrc FROM pg_proc p
               WHERE p.oid IN ('identity.passkey_registration_begin(text,text)'::regprocedure, 'identity.passkey_login_begin(text,text)'::regprocedure) LOOP
    IF body ~ 'clock_timestamp\(\) AT TIME ZONE ''UTC'',\s*\(clock_timestamp\(\)' OR body !~ 'now_utc, now_utc \+ interval ''5 minutes''' THEN
      RAISE EXCEPTION 'h02-l self-check: begin function is not single-time-source';
    END IF;
  END LOOP;
  IF NOT has_function_privilege('yy_identity_svc', 'identity.passkey_registration_begin(text,text)', 'EXECUTE')
     OR NOT has_function_privilege('yy_identity_svc', 'identity.passkey_login_begin(text,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'h02-l self-check: yy_identity_svc lost EXECUTE';
  END IF;
  IF has_function_privilege('public', 'identity.passkey_login_begin(text,text)', 'EXECUTE')
     OR (EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yy_app') AND has_function_privilege('yy_app', 'identity.passkey_login_begin(text,text)', 'EXECUTE')) THEN
    RAISE EXCEPTION 'h02-l self-check: PUBLIC/yy_app must not execute begin functions';
  END IF;
END;
$$;

DROP TABLE pg_temp.h02_l_before;
