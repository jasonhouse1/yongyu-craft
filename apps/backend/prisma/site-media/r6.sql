-- WO-HERO-SLOT-01 · G2-R6-ENTRY：SQL r6 候選（發布服務的唯讀契約＋服務權杖一次性消耗）。
--
-- 性質：候選檔，不是正式 migration；只在 CI 拋棄式 PostgreSQL 驗收（r6-pg-acceptance.mjs）。
-- 安裝順序：r4.sql（歷史基準，不修改）→ r5.sql（候選，不修改）→ 本檔。以 yy_owner 執行。
-- 安裝前提與 r4／r5 相同：安裝期間 yy_media_publisher 暫有 public 的 CREATE（移轉函式擁有權需要）。
--
-- 目的（GPT R5 裁定 §5、§6）：
--   1. 公鑰唯讀介面：DB 內公鑰表是驗章的單一可信來源，發布服務不另維護部署公鑰清單。
--      回傳 activatedAt／retiredAt／revokedAt，讓服務對「新核定」與「歷史核定」套不同規則（規則見文件 §2）。
--   2. 發布候選唯讀介面：發布前重新取得素材私有儲存位置與雜湊，供服務重算檔案雜湊（素材完整性）。
--   3. 回退歷史證據唯讀介面：來源版本「當初合法發布」的核定全文，供服務以歷史規則重驗 Ed25519。
--   4. 服務權杖一次性消耗：jti 去重持久化於 DB、以主鍵原子判定，不靠程序記憶體（重啟／多實例仍有效）。
-- 原則：不為新服務重新開放任何內部表。入口角色只得到這些函式的 EXECUTE；函式只回需要的欄位。
--
-- 共同規則：SECURITY DEFINER、擁有者 yy_media_publisher（已有所需唯讀權）、固定 search_path（pg_temp 最後）、
-- 唯讀函式宣告 STABLE；REVOKE ALL FROM PUBLIC 後只授權給需要的入口角色。

-- ═══════════════════════════ 1. 公鑰唯讀介面 ═══════════════════════════════════
-- 時間一律回 timestamptz（表內為 UTC 的 timestamp(3)），避免呼叫端時區設定造成誤判。
-- p_key_ids 為 NULL 時回全部鑰匙（含已退役、已撤銷：撤銷資訊本身就是驗章需要的）。
CREATE OR REPLACE FUNCTION site_media_read_approval_keys(p_key_ids text[] DEFAULT NULL)
RETURNS TABLE ("keyId" text, "algorithm" text, "publicKey" text,
               "activatedAt" timestamptz, "retiredAt" timestamptz, "revokedAt" timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT k."keyId", k."algorithm", k."publicKey",
         k."activatedAt" AT TIME ZONE 'UTC', k."retiredAt" AT TIME ZONE 'UTC', k."revokedAt" AT TIME ZONE 'UTC'
    FROM "site_media_approval_keys" k
   WHERE p_key_ids IS NULL OR k."keyId" = ANY (p_key_ids)
   ORDER BY k."keyId"
$$;

-- ═══════════════════════════ 2. 發布候選（素材完整性）════════════════════════════
-- 只回「該版位目前唯一的 submitted 候選」；草稿、其他版位、已發布版本一律 0 列。
-- 服務流程：讀此列 → 以 storageKey 讀私有檔重算 SHA-256 → 必須等於 fileHash 與 assetHash →
-- 以版本內容重算 contentHash → 驗核定章 → 帶 lockVersion／publishGeneration 呼叫 site_media_publish。
-- 入口內仍會再檢查 provenance、雜湊一致與世代（本函式不取代入口檢查）。
CREATE OR REPLACE FUNCTION site_media_read_publish_candidate(p_slot text, p_version text)
RETURNS TABLE ("versionId" text, "slotKey" text, revision int, "contractVersion" text, alt text, metadata jsonb,
               "contentHash" text, "assetId" text, "assetHash" text, "storageKey" text, "fileHash" text,
               "mimeType" text, "byteSize" int, width int, height int, "hasAlpha" boolean,
               provenance "MediaProvenance", "lockVersion" int, "publishGeneration" int)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT v.id, v."slotKey", v.revision, v."contractVersion", v.alt, v.metadata,
         v."contentHash", a.id, v."assetHash", a."storageKey", a."fileHash",
         a."mimeType", a."byteSize", a.width, a.height, a."hasAlpha",
         a.provenance, s."lockVersion", s."publishGeneration"
    FROM "site_media_slots" s
    JOIN "site_media_versions" v ON v."slotKey" = s."slotKey" AND v.id = p_version AND v.status = 'submitted'
    JOIN "media_assets" a ON a.id = v."assetId"
   WHERE s."slotKey" = p_slot
$$;

-- ═══════════════════════════ 3. 回退歷史證據 ═════════════════════════════════════
-- 對 superseded 的回退來源，回傳每一筆「核定連結」的合法發布事件（與 site_media_rollback 的判定條件相同），
-- 含核定全文與當時簽章鑰匙的狀態，讓服務以「歷史核定」規則重驗章（同一快照）。
-- 非 superseded、不在此版位、從未合法發布 → 0 列（服務應拒絕回退）。
-- 也回傳素材私有位置與雜湊，回退前同樣重算檔案雜湊。
CREATE OR REPLACE FUNCTION site_media_read_rollback_evidence(p_slot text, p_source text)
RETURNS TABLE ("versionId" text, "contentHash" text, "rollbackSourceVersionId" text,
               "assetId" text, "assetHash" text, "storageKey" text, "fileHash" text, provenance "MediaProvenance",
               "eventAction" text, "eventAt" timestamptz, "approval" jsonb,
               "keyId" text, "publicKey" text, "keyActivatedAt" timestamptz, "keyRetiredAt" timestamptz,
               "keyRevokedAt" timestamptz, "lockVersion" int, "publishGeneration" int)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT src.id, src."contentHash", src."rollbackSourceVersionId",
         a.id, src."assetHash", a."storageKey", a."fileHash", a.provenance,
         au.action, au."createdAt" AT TIME ZONE 'UTC',
         jsonb_build_object('action', ap.action, 'slotKey', ap."slotKey", 'targetVersionId', ap."targetVersionId",
           'contentHash', ap."contentHash", 'generation', ap.generation, 'environment', ap.environment,
           'keyId', ap."keyId", 'nonce', ap.nonce, 'approver', ap.approver, 'decisionRef', ap."decisionRef",
           'issuedAt', to_char(ap."issuedAt", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
           'expiresAt', to_char(ap."expiresAt", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
           'signature', ap.signature),
         k."keyId", k."publicKey", k."activatedAt" AT TIME ZONE 'UTC', k."retiredAt" AT TIME ZONE 'UTC',
         k."revokedAt" AT TIME ZONE 'UTC', s."lockVersion", s."publishGeneration"
    FROM "site_media_slots" s
    JOIN "site_media_versions" src ON src."slotKey" = s."slotKey" AND src.id = p_source AND src.status = 'superseded'
                                  AND src.id IS DISTINCT FROM s."publishedVersionId"
    JOIN "media_assets" a ON a.id = src."assetId"
    JOIN "site_media_audit" au ON au."slotKey" = s."slotKey" AND au."toVersionId" = src.id
    JOIN "site_media_approvals" ap ON ap.id = au."approvalId" AND ap."contentHash" = src."contentHash"
    JOIN "site_media_approval_keys" k ON k."keyId" = ap."keyId"
   WHERE s."slotKey" = p_slot
     AND ((au.action = 'published' AND ap.action = 'publish' AND ap."targetVersionId" = src.id)
       OR (au.action = 'rolled_back' AND ap.action = 'rollback'
           AND ap."targetVersionId" = src."rollbackSourceVersionId" AND au."sourceVersionId" = src."rollbackSourceVersionId"))
   ORDER BY au."createdAt", au.id
$$;

-- ═══════════════════════════ 4. 服務權杖一次性消耗（jti 去重）════════════════════════
-- 60 秒短效服務權杖由 H02 簽發（發布服務只持公鑰驗章）。驗章通過後，服務在「同一筆交易」內
-- 先呼叫 site_media_consume_entry_token 再呼叫入口：入口失敗則整筆回滾、權杖未被消耗（可在時效內重試）；
-- 入口成功則 jti 永久佔用，任何程序、任何實例、重啟後都無法重放。
-- 操作與登入角色綁定：發布角色只能消耗 publish／rollback 權杖，撤下角色只能消耗 takedown 權杖。
CREATE TABLE "site_media_entry_token_uses" (
    "jti"           TEXT PRIMARY KEY CHECK ("jti" ~ '^[A-Za-z0-9_-]{16,64}$'),
    "issuer"        TEXT NOT NULL CHECK (length("issuer") BETWEEN 1 AND 100),
    "audience"      TEXT NOT NULL CHECK (length("audience") BETWEEN 1 AND 100),
    "operation"     TEXT NOT NULL CHECK ("operation" IN ('publish', 'rollback', 'takedown')),
    "environment"   TEXT NOT NULL,
    "sessionHash"   TEXT NOT NULL CHECK ("sessionHash" ~ '^[0-9a-f]{64}$'),   -- H02 session 識別碼的雜湊，不存原值
    "requestDigest" TEXT NOT NULL CHECK ("requestDigest" ~ '^[0-9a-f]{64}$'), -- 權杖綁定的請求內容摘要
    "subject"       TEXT NOT NULL CHECK ("subject" ~ '^user:[A-Za-z0-9_.-]{1,64}$'),
    "expiresAt"     TIMESTAMP(3) NOT NULL,
    "consumedBy"    TEXT NOT NULL,
    "consumedAt"    TIMESTAMP(3) NOT NULL DEFAULT (now() AT TIME ZONE 'UTC')
);
CREATE INDEX "site_media_entry_token_uses_expiresAt_idx" ON "site_media_entry_token_uses"("expiresAt");

-- 不可改寫；只允許刪除早已過期的紀錄（保留期維運，由 yy_owner 執行），截斷一律禁止。
CREATE OR REPLACE FUNCTION site_media_entry_token_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' AND OLD."expiresAt" < (now() AT TIME ZONE 'UTC') - interval '1 day' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'site_media_entry_token_uses: % not allowed', TG_OP USING ERRCODE = 'insufficient_privilege';
END;
$$;
CREATE TRIGGER site_media_entry_token_uses_guard BEFORE UPDATE OR DELETE ON "site_media_entry_token_uses"
  FOR EACH ROW EXECUTE FUNCTION site_media_entry_token_guard();
CREATE TRIGGER site_media_entry_token_uses_no_truncate BEFORE TRUNCATE ON "site_media_entry_token_uses"
  FOR EACH STATEMENT EXECUTE FUNCTION site_media_append_only();

-- SQLSTATE：'P0403' 權杖欄位不符／過期／重放／操作與角色不符（整筆交易回滾）。
CREATE OR REPLACE FUNCTION site_media_consume_entry_token(p jsonb) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  caller text := session_user::text;   -- 登入角色（SECURITY DEFINER 內 current_user 是擁有者）
  op text := p->>'operation';
  env text;
  exp timestamp(3);
  now_ts timestamp(3) := (now() AT TIME ZONE 'UTC');
BEGIN
  IF NOT ((caller = 'yy_media_entry_publish' AND op IN ('publish', 'rollback'))
       OR (caller = 'yy_media_entry_takedown' AND op = 'takedown')) THEN
    RAISE EXCEPTION 'token operation % not allowed for %', op, caller USING ERRCODE = 'P0403';
  END IF;
  -- 簽發方與接收方固定：權杖只能由 H02 簽發、只能給對應的入口服務（不同服務的權杖不可互換）
  IF p->>'issuer' IS DISTINCT FROM 'h02-identity'
     OR p->>'audience' IS DISTINCT FROM (CASE WHEN caller = 'yy_media_entry_publish' THEN 'media-publish-service'
                                              ELSE 'media-takedown-service' END) THEN
    RAISE EXCEPTION 'token issuer/audience mismatch' USING ERRCODE = 'P0403';
  END IF;
  SELECT environment INTO env FROM "site_media_settings" WHERE id;
  IF env IS NULL OR p->>'environment' IS DISTINCT FROM env THEN
    RAISE EXCEPTION 'token environment mismatch' USING ERRCODE = 'P0403';
  END IF;
  exp := (p->>'expiresAt')::timestamptz AT TIME ZONE 'UTC';
  -- 60 秒時效＋30 秒時鐘誤差；已過期或時效過長一律拒絕
  IF exp IS NULL OR exp <= now_ts OR exp > now_ts + interval '90 seconds' THEN
    RAISE EXCEPTION 'token expired or lifetime too long' USING ERRCODE = 'P0403';
  END IF;
  BEGIN
    INSERT INTO "site_media_entry_token_uses"
      ("jti", "issuer", "audience", "operation", "environment", "sessionHash", "requestDigest", "subject", "expiresAt", "consumedBy")
    VALUES (p->>'jti', p->>'issuer', p->>'audience', op, env, p->>'sessionHash', p->>'requestDigest', p->>'subject', exp, caller);
  EXCEPTION
    WHEN unique_violation THEN
      RAISE EXCEPTION 'token replay (jti already consumed)' USING ERRCODE = 'P0403';
    WHEN check_violation OR not_null_violation THEN
      RAISE EXCEPTION 'token fields invalid' USING ERRCODE = 'P0403';
  END;
END;
$$;

-- ═══════════════════════════ 5. 擁有權與權限 ═══════════════════════════════════
ALTER FUNCTION site_media_read_approval_keys(text[]) OWNER TO yy_media_publisher;
ALTER FUNCTION site_media_read_publish_candidate(text, text) OWNER TO yy_media_publisher;
ALTER FUNCTION site_media_read_rollback_evidence(text, text) OWNER TO yy_media_publisher;
ALTER FUNCTION site_media_consume_entry_token(jsonb) OWNER TO yy_media_publisher;
REVOKE ALL ON FUNCTION site_media_read_approval_keys(text[]), site_media_read_publish_candidate(text, text),
  site_media_read_rollback_evidence(text, text), site_media_consume_entry_token(jsonb) FROM PUBLIC;

-- 權杖表：只有函式擁有者（經 SECURITY DEFINER）能寫；一般角色、入口角色都不能直接讀寫。
REVOKE ALL ON "site_media_entry_token_uses" FROM PUBLIC;
GRANT SELECT, INSERT ON "site_media_entry_token_uses" TO yy_media_publisher;

GRANT EXECUTE ON FUNCTION site_media_read_approval_keys(text[]), site_media_read_publish_candidate(text, text),
  site_media_read_rollback_evidence(text, text) TO yy_media_entry_publish;
GRANT EXECUTE ON FUNCTION site_media_consume_entry_token(jsonb) TO yy_media_entry_publish, yy_media_entry_takedown;

-- ═══════════════════════════ 6. 安裝時自我檢查（不符即中止安裝）═══════════════════
DO $$
DECLARE
  fns constant text[] := ARRAY['site_media_read_approval_keys(text[])', 'site_media_read_publish_candidate(text,text)',
                               'site_media_read_rollback_evidence(text,text)', 'site_media_consume_entry_token(jsonb)'];
  f text;
  p record;
  t text;
  r text;
BEGIN
  FOREACH f IN ARRAY fns LOOP
    SELECT pr.prosecdef, pr.provolatile, pg_get_userbyid(pr.proowner) AS owner, pr.proconfig INTO p
      FROM pg_proc pr WHERE pr.oid = f::regprocedure;
    IF NOT p.prosecdef OR p.owner <> 'yy_media_publisher'
       OR NOT ('search_path=pg_catalog, public, pg_temp' = ANY (p.proconfig)) THEN
      RAISE EXCEPTION 'r6 self-check: % must be SECURITY DEFINER, owned by yy_media_publisher, fixed search_path', f;
    END IF;
    IF f <> 'site_media_consume_entry_token(jsonb)' AND p.provolatile <> 's' THEN
      RAISE EXCEPTION 'r6 self-check: % must be STABLE (read-only)', f;
    END IF;
    IF has_function_privilege('yy_app', f, 'EXECUTE') THEN
      RAISE EXCEPTION 'r6 self-check: yy_app must not execute %', f;
    END IF;
    IF NOT has_function_privilege('yy_media_entry_publish', f, 'EXECUTE') THEN
      RAISE EXCEPTION 'r6 self-check: yy_media_entry_publish must execute %', f;
    END IF;
    IF has_function_privilege('yy_media_entry_takedown', f, 'EXECUTE') <> (f = 'site_media_consume_entry_token(jsonb)') THEN
      RAISE EXCEPTION 'r6 self-check: yy_media_entry_takedown privilege on % wrong', f;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_proc pr, aclexplode(coalesce(pr.proacl, acldefault('f', pr.proowner))) x
                WHERE pr.oid = f::regprocedure AND x.grantee = 0) THEN
      RAISE EXCEPTION 'r6 self-check: PUBLIC must not execute %', f;
    END IF;
  END LOOP;
  -- 不為新服務重新開放內部表：入口角色對這些表沒有任何直接權限
  FOREACH r IN ARRAY ARRAY['yy_media_entry_publish', 'yy_media_entry_takedown', 'yy_app'] LOOP
    FOREACH t IN ARRAY ARRAY['site_media_entry_token_uses'] LOOP
      IF has_table_privilege(r, t, 'SELECT') OR has_table_privilege(r, t, 'INSERT')
         OR has_table_privilege(r, t, 'UPDATE') OR has_table_privilege(r, t, 'DELETE') THEN
        RAISE EXCEPTION 'r6 self-check: % must not access % directly', r, t;
      END IF;
    END LOOP;
  END LOOP;
  FOREACH r IN ARRAY ARRAY['yy_media_entry_publish', 'yy_media_entry_takedown'] LOOP
    FOREACH t IN ARRAY ARRAY['site_media_approval_keys', 'site_media_approvals', 'media_assets', 'site_media_audit'] LOOP
      IF has_table_privilege(r, t, 'SELECT') OR has_table_privilege(r, t, 'INSERT')
         OR has_table_privilege(r, t, 'UPDATE') OR has_table_privilege(r, t, 'DELETE') THEN
        RAISE EXCEPTION 'r6 self-check: % must not access % directly', r, t;
      END IF;
    END LOOP;
  END LOOP;
END;
$$;
