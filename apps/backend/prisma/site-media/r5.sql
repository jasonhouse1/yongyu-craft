-- WO-HERO-SLOT-01 · G2-R5 R5-C：SQL r5 候選（發布／撤下權限分離）。
--
-- 性質：候選檔，不是正式 migration；只在 CI 拋棄式 PostgreSQL 驗收（r5-pg-acceptance.mjs）。
-- 疊加在 r4.sql 之上安裝；r4.sql 保留為歷史驗收基準，本輪不修改。
-- 以 yy_owner 執行本檔（與 r4.sql 相同）。
--
-- 角色與入口（發布服務契約 v2 §5a）：
--   yy_app                   草稿／送審／素材、ensure_slot、read_published；不再能呼叫發布／回退／撤下
--   yy_media_entry_publish   site_media_publish、site_media_rollback（發布授權服務的發布模組）
--   yy_media_entry_takedown  site_media_takedown（撤下模組，獨立憑證）
--   yy_owner                 site_media_set_key_status（人工維運，不在任何線上服務）
-- 任一入口憑證外洩，不得同時取得另一種能力。
--
-- 角色建立（管理者先執行，非本檔範圍；密碼由密鑰管理提供，不寫入版本庫）：
--   CREATE ROLE yy_media_entry_publish  LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD '<密鑰管理>';
--   CREATE ROLE yy_media_entry_takedown LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD '<密鑰管理>';
--   ALTER ROLE yy_media_entry_publish  SET TimeZone = 'UTC';
--   ALTER ROLE yy_media_entry_takedown SET TimeZone = 'UTC';
--   ALTER ROLE yy_media_entry_publish  SET default_transaction_isolation = 'read committed';
--   ALTER ROLE yy_media_entry_takedown SET default_transaction_isolation = 'read committed';
--   -- 兩角色不得是 yy_owner／yy_media_publisher／yy_app 的成員，彼此也不得互為成員。
--
-- 上線順序（未來正式 migration，本輪不執行）：先部署發布授權服務並以新角色驗證 →
-- 同一 migration 內收回 yy_app 的入口 EXECUTE，避免空窗。

-- ═══════════════════════════ 1. 核定檢查：實際交易隔離等級守門 ═══════════════════
-- R4-A 的撤銷語意靠「取共享鑰匙鎖後，再讀最新已提交的鑰匙狀態」。這只在 READ COMMITTED 成立：
-- REPEATABLE READ／SERIALIZABLE 交易沿用第一句的快照，等完撤銷交易的鎖後仍可能讀到「未撤銷」。
-- 角色預設（default_transaction_isolation）可被呼叫端以 BEGIN ISOLATION LEVEL／SET SESSION CHARACTERISTICS
-- 覆寫，不能當作保證；因此在函式內檢查「這筆交易實際的」隔離等級，不符一律拒絕（P0403，整筆回滾）。
-- 其餘內容與 r4.sql 相同（逐字沿用）。
CREATE OR REPLACE FUNCTION site_media_check_approval(
  p jsonb, p_action text, p_slot text, p_target text, p_content_hash text, p_generation int
) RETURNS void
  LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  env text;
  k "site_media_approval_keys"%ROWTYPE;
  issued timestamp(3);
  expires timestamp(3);
  now_ts timestamp(3) := (now() AT TIME ZONE 'UTC');
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'approval check requires READ COMMITTED (transaction is %)', current_setting('transaction_isolation')
      USING ERRCODE = 'P0403';
  END IF;
  SELECT environment INTO env FROM "site_media_settings" WHERE id;
  IF env IS NULL THEN RAISE EXCEPTION 'environment not configured' USING ERRCODE = 'P0403'; END IF;
  IF p->>'action' IS DISTINCT FROM p_action OR p->>'slotKey' IS DISTINCT FROM p_slot
     OR p->>'targetVersionId' IS DISTINCT FROM p_target OR p->>'contentHash' IS DISTINCT FROM p_content_hash
     OR (p->>'generation')::int IS DISTINCT FROM p_generation OR p->>'environment' IS DISTINCT FROM env THEN
    RAISE EXCEPTION 'approval does not match target/content/generation/environment' USING ERRCODE = 'P0403';
  END IF;
  -- R4-A：先取共享鑰匙鎖，再讀最新已提交的鑰匙狀態（READ COMMITTED 下此句取新快照）
  PERFORM pg_advisory_xact_lock_shared(7340, hashtext(coalesce(p->>'keyId', '')));
  SELECT * INTO k FROM "site_media_approval_keys" WHERE "keyId" = p->>'keyId';
  IF NOT FOUND OR k."revokedAt" IS NOT NULL OR k."activatedAt" > now_ts
     OR (k."retiredAt" IS NOT NULL AND k."retiredAt" <= now_ts) THEN
    RAISE EXCEPTION 'approval key unknown, revoked or retired' USING ERRCODE = 'P0403';
  END IF;
  issued := (p->>'issuedAt')::timestamptz AT TIME ZONE 'UTC';
  expires := (p->>'expiresAt')::timestamptz AT TIME ZONE 'UTC';
  IF NOT (expires > issued AND expires - issued <= interval '7 days'
          AND now_ts < expires AND now_ts + interval '5 minutes' >= issued
          AND issued >= k."activatedAt") THEN
    RAISE EXCEPTION 'approval expired or time invalid' USING ERRCODE = 'P0403';
  END IF;
END;
$$;

-- ═══════════════════════════ 2. 入口權限分離 ═══════════════════════════════════
REVOKE EXECUTE ON FUNCTION
  site_media_publish(text, text, int, int, jsonb, text, text, text),
  site_media_rollback(text, text, int, int, jsonb, text, text, text, text),
  site_media_takedown(text, int, text, text, text)
  FROM yy_app;

GRANT EXECUTE ON FUNCTION
  site_media_publish(text, text, int, int, jsonb, text, text, text),
  site_media_rollback(text, text, int, int, jsonb, text, text, text, text)
  TO yy_media_entry_publish;
GRANT EXECUTE ON FUNCTION site_media_takedown(text, int, text, text, text) TO yy_media_entry_takedown;

-- 讀取：只給組出入口參數需要的最小欄位來源（鎖版本、世代、候選版本與內容雜湊；發布另需環境名）。
-- 入口本身是 SECURITY DEFINER，不需要任何表的寫入權；公鑰表、核定表、素材表一律不給。
GRANT USAGE ON SCHEMA public TO yy_media_entry_publish, yy_media_entry_takedown;
GRANT SELECT ON "site_media_slots", "site_media_versions" TO yy_media_entry_publish, yy_media_entry_takedown;
GRANT SELECT ON "site_media_settings" TO yy_media_entry_publish;

-- ═══════════════════════════ 2a. 提交時不變量檢查：與觸發者無關 ═══════════════════
-- 版位不變量由 DEFERRABLE INITIALLY DEFERRED 的約束觸發器在 COMMIT 時呼叫 site_media_check_slot。
-- PostgreSQL 16 在 COMMIT 時以「session 使用者」執行延後觸發器；17 起改以「排入事件的角色」執行
-- （在 SECURITY DEFINER 入口內即 yy_media_publisher）。因此在 16 上，入口角色提交時會以自己的身分
-- 執行檢查而缺權限（CI PG16 實測：permission denied for function site_media_check_slot）。
-- 修正：檢查函式改為 SECURITY DEFINER、擁有者 yy_media_publisher（已具所需唯讀權限），
-- 讓不變量在任何版本、任何觸發者下都以同一組固定權限判定；入口角色只得到此唯讀檢查的 EXECUTE，
-- 不需另給素材、核定、稽核表的讀取權。函式內容與 r4 相同（純讀取、不符即 RAISE）。
-- 安裝前提：與 r4 相同，安裝期間 yy_media_publisher 暫有 public 的 CREATE（移轉擁有權需要）。
ALTER FUNCTION site_media_check_slot(text) SECURITY DEFINER;
ALTER FUNCTION site_media_check_slot(text) OWNER TO yy_media_publisher;
REVOKE ALL ON FUNCTION site_media_check_slot(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION site_media_check_slot(text) TO yy_app, yy_media_publisher, yy_media_entry_publish, yy_media_entry_takedown;

-- ═══════════════════════════ 3. 安裝時自我檢查（不符即中止安裝）═══════════════════
DO $$
DECLARE
  pub constant text := 'site_media_publish(text, text, integer, integer, jsonb, text, text, text)';
  rb  constant text := 'site_media_rollback(text, text, integer, integer, jsonb, text, text, text, text)';
  td  constant text := 'site_media_takedown(text, integer, text, text, text)';
  ks  constant text := 'site_media_set_key_status(text, text)';
  r text;
  other text;
BEGIN
  IF has_function_privilege('yy_app', pub, 'EXECUTE') OR has_function_privilege('yy_app', rb, 'EXECUTE')
     OR has_function_privilege('yy_app', td, 'EXECUTE') THEN
    RAISE EXCEPTION 'r5 self-check: yy_app still has an entry EXECUTE';
  END IF;
  IF NOT has_function_privilege('yy_media_entry_publish', pub, 'EXECUTE')
     OR NOT has_function_privilege('yy_media_entry_publish', rb, 'EXECUTE')
     OR has_function_privilege('yy_media_entry_publish', td, 'EXECUTE')
     OR has_function_privilege('yy_media_entry_publish', ks, 'EXECUTE') THEN
    RAISE EXCEPTION 'r5 self-check: yy_media_entry_publish privileges wrong';
  END IF;
  IF NOT has_function_privilege('yy_media_entry_takedown', td, 'EXECUTE')
     OR has_function_privilege('yy_media_entry_takedown', pub, 'EXECUTE')
     OR has_function_privilege('yy_media_entry_takedown', rb, 'EXECUTE')
     OR has_function_privilege('yy_media_entry_takedown', ks, 'EXECUTE') THEN
    RAISE EXCEPTION 'r5 self-check: yy_media_entry_takedown privileges wrong';
  END IF;
  FOREACH r IN ARRAY ARRAY['yy_media_entry_publish', 'yy_media_entry_takedown'] LOOP
    FOREACH other IN ARRAY ARRAY['yy_owner', 'yy_media_publisher', 'yy_app', 'yy_media_entry_publish', 'yy_media_entry_takedown'] LOOP
      IF other <> r AND pg_has_role(r, other, 'MEMBER') THEN
        RAISE EXCEPTION 'r5 self-check: % must not be a member of %', r, other;
      END IF;
    END LOOP;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolinherit)) THEN
      RAISE EXCEPTION 'r5 self-check: % has forbidden attributes', r;
    END IF;
  END LOOP;
  IF NOT (SELECT prosecdef FROM pg_proc WHERE oid = 'site_media_check_slot(text)'::regprocedure)
     OR NOT has_function_privilege('yy_media_entry_publish', 'site_media_check_slot(text)', 'EXECUTE')
     OR NOT has_function_privilege('yy_media_entry_takedown', 'site_media_check_slot(text)', 'EXECUTE')
     OR NOT has_function_privilege('yy_app', 'site_media_check_slot(text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'r5 self-check: site_media_check_slot must be SECURITY DEFINER and executable by commit-time callers';
  END IF;
  IF pg_has_role('yy_app', 'yy_media_entry_publish', 'MEMBER') OR pg_has_role('yy_app', 'yy_media_entry_takedown', 'MEMBER') THEN
    RAISE EXCEPTION 'r5 self-check: yy_app must not be a member of an entry role';
  END IF;
END;
$$;
