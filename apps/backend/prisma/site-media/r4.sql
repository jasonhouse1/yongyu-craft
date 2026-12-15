-- ═══════════════════════════════════════════════════════════════════════════
-- WO-HERO-SLOT-01 · SQL r4（G2-R2 R2-A：資料庫安全底座）
-- 狀態：草案。未套用到任何正式／Railway 資料庫。只用於隔離測試 DB（CI service
--       container、本機 PGlite）。正式套用須另經總監／董事長核准。
--
-- r3 → r4 重點（G2-R2 裁定 R2-01～R2-04）：
--   1. 一般應用角色 yy_app 不能直接發布：受保護欄位（版本進入/離開 published、
--      版位發布指標、發布世代、回退來源）只有發布入口函式（SECURITY DEFINER，
--      擁有者 yy_media_publisher）能改；yy_app 無核定表寫入權。
--   2. 發布歷史結構化：核定 ⇄ 稽核一對一、外鍵完整、回退來源欄位、消耗時點驗證、
--      公鑰識別（keyId）與輪換表。
--   3. DB 不變量：同版位最多一個 published／一個 submitted；指標與狀態一致；
--      發布素材必須 verified 且雜湊相符（提交時檢查，DEFERRABLE）。
--   4. 核定綁定發布世代＋環境；新送審取代舊候選；緊急撤下不需替代素材。
--
-- 角色（名稱為草案，由 DB Owner 確認）：
--   yy_owner            表擁有者，只跑 migration；應用程式不得用它連線。
--   yy_media_publisher  NOLOGIN；只擁有發布入口函式，持有受保護欄位的寫入權。
--   yy_app              應用程式連線角色；非 owner、非 superuser、無 BYPASSRLS。
-- 本檔假設以 yy_owner（或可 SET ROLE yy_owner 的管理者）執行；角色本身由
-- 管理者先建立（見檔尾「角色建立」）。
--
-- 時間：所有 TIMESTAMP(3) 欄位存 UTC（與 Prisma 一致）；入口函式以 now() AT TIME ZONE 'UTC'
--       比較。前置條件：ALTER ROLE yy_app SET TimeZone = 'UTC'（擁有者、管理連線亦同）。
--
-- 已知殘餘風險（送總監裁定，見 docs/hero-slot/WO-HERO-SLOT-01-G2-R2.md）：
--   PostgreSQL 原生不能驗 Ed25519。DB 強制「核定欄位與目標/內容/世代/環境/
--   時效/公鑰識別一致且一次性」，簽章本身由應用層在呼叫前驗、公開讀取時
--   以公鑰表重驗（簽章不符 → 公開回預設圖）。被攻破的應用程序可寫入偽簽核定，
--   但公開端不會採信。
-- ═══════════════════════════════════════════════════════════════════════════

-- ── 列舉 ────────────────────────────────────────────────────────────────────
CREATE TYPE "MediaProvenance" AS ENUM ('unverified', 'verified', 'rejected');
CREATE TYPE "SiteMediaVersionStatus" AS ENUM ('draft', 'submitted', 'published', 'superseded');

-- ── 設定（單列）：本資料庫所屬環境，核定必須綁定同一環境 ────────────────────
CREATE TABLE "site_media_settings" (
    "id"          BOOLEAN PRIMARY KEY DEFAULT true CHECK ("id"),
    "environment" TEXT NOT NULL CHECK ("environment" ~ '^[a-z][a-z0-9-]{1,31}$')
);

-- ── 核定公鑰（輪換）：退役的鑰匙仍可驗證歷史；撤銷（外洩）的鑰匙歷史不可信 ──
CREATE TABLE "site_media_approval_keys" (
    "keyId"       TEXT PRIMARY KEY CHECK ("keyId" ~ '^[A-Za-z0-9_-]{4,64}$'),
    "algorithm"   TEXT NOT NULL DEFAULT 'ed25519' CHECK ("algorithm" = 'ed25519'),
    "publicKey"   TEXT NOT NULL,                       -- SPKI DER base64
    "activatedAt" TIMESTAMP(3) NOT NULL,
    "retiredAt"   TIMESTAMP(3),                         -- 之後不得再簽新核定
    "revokedAt"   TIMESTAMP(3),                         -- 外洩：連歷史都不可信
    CHECK ("retiredAt" IS NULL OR "retiredAt" > "activatedAt"),
    CHECK ("revokedAt" IS NULL OR "revokedAt" >= "activatedAt")
);

-- ── 素材 ────────────────────────────────────────────────────────────────────
CREATE TABLE "media_assets" (
    "id"            TEXT NOT NULL,
    "storageKey"    TEXT NOT NULL,
    "fileHash"      TEXT NOT NULL,
    "mimeType"      TEXT NOT NULL,
    "byteSize"      INTEGER NOT NULL,
    "width"         INTEGER NOT NULL,
    "height"        INTEGER NOT NULL,
    "hasAlpha"      BOOLEAN NOT NULL,
    "provenance"    "MediaProvenance" NOT NULL DEFAULT 'unverified',
    "provenanceRef" TEXT,
    "verifiedBy"    TEXT,
    "verifiedAt"    TIMESTAMP(3),
    "createdBy"     TEXT NOT NULL,
    "createdAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "media_assets_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "media_assets_facts_chk" CHECK (
        "fileHash" ~ '^[0-9a-f]{64}$'
        AND "mimeType" = 'image/webp'
        AND "byteSize" BETWEEN 1 AND 20971520
        AND "width" BETWEEN 1 AND 16384
        AND "height" BETWEEN 1 AND 16384
        AND length("createdBy") BETWEEN 1 AND 200),
    -- 核實欄位一致：未核實＝全空；已核實／已否決＝來源、核實者、時間齊備
    CONSTRAINT "media_assets_provenance_chk" CHECK (
        ("provenance" = 'unverified' AND "provenanceRef" IS NULL AND "verifiedBy" IS NULL AND "verifiedAt" IS NULL)
        OR ("provenance" <> 'unverified' AND "provenanceRef" IS NOT NULL AND "verifiedBy" IS NOT NULL AND "verifiedAt" IS NOT NULL))
);
CREATE UNIQUE INDEX "media_assets_storageKey_key" ON "media_assets"("storageKey");
-- A+ 私有內容定址：同一份 bytes 只登錄一次
CREATE UNIQUE INDEX "media_assets_fileHash_key" ON "media_assets"("fileHash");

-- ── 版位 ────────────────────────────────────────────────────────────────────
CREATE TABLE "site_media_slots" (
    "slotKey"            TEXT NOT NULL CHECK ("slotKey" ~ '^[a-z][a-z0-9.]{0,63}$'),
    "draftVersionId"     TEXT,
    "publishedVersionId" TEXT,
    "publishGeneration"  INTEGER NOT NULL DEFAULT 0 CHECK ("publishGeneration" >= 0),
    "lockVersion"        INTEGER NOT NULL DEFAULT 0 CHECK ("lockVersion" >= 0),
    "updatedAt"          TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "site_media_slots_pkey" PRIMARY KEY ("slotKey")
);

-- ── 版本 ────────────────────────────────────────────────────────────────────
CREATE TABLE "site_media_versions" (
    "id"                      TEXT NOT NULL,
    "slotKey"                 TEXT NOT NULL,
    "revision"                INTEGER NOT NULL CHECK ("revision" >= 1),
    "kind"                    TEXT NOT NULL DEFAULT 'image' CHECK ("kind" = 'image'),
    "assetId"                 TEXT NOT NULL,
    "assetHash"               TEXT NOT NULL CHECK ("assetHash" ~ '^[0-9a-f]{64}$'),
    "contractVersion"         TEXT NOT NULL,
    "alt"                     TEXT NOT NULL CHECK (length("alt") BETWEEN 1 AND 300),
    "metadata"                JSONB NOT NULL CHECK (jsonb_typeof("metadata") = 'object'),
    "contentHash"             TEXT NOT NULL CHECK ("contentHash" ~ '^[0-9a-f]{64}$'),
    "status"                  "SiteMediaVersionStatus" NOT NULL DEFAULT 'draft',
    "rollbackSourceVersionId" TEXT,                     -- 回退複本的來源版本（結構化）
    "createdBy"               TEXT NOT NULL,
    "createdAt"               TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "site_media_versions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "site_media_versions_rollback_not_self" CHECK ("rollbackSourceVersionId" IS NULL OR "rollbackSourceVersionId" <> "id")
);
CREATE UNIQUE INDEX "site_media_versions_slotKey_revision_key" ON "site_media_versions"("slotKey", "revision");
CREATE UNIQUE INDEX "site_media_versions_id_slotKey_key" ON "site_media_versions"("id", "slotKey");
CREATE INDEX "site_media_versions_slotKey_status_idx" ON "site_media_versions"("slotKey", "status");
-- R2-03：同版位最多一個 published、最多一個 submitted（新送審取代舊候選）
CREATE UNIQUE INDEX "site_media_versions_one_published" ON "site_media_versions"("slotKey") WHERE "status" = 'published';
CREATE UNIQUE INDEX "site_media_versions_one_submitted" ON "site_media_versions"("slotKey") WHERE "status" = 'submitted';

ALTER TABLE "site_media_versions" ADD CONSTRAINT "site_media_versions_assetId_fkey"
  FOREIGN KEY ("assetId") REFERENCES "media_assets"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "site_media_versions" ADD CONSTRAINT "site_media_versions_slotKey_fkey"
  FOREIGN KEY ("slotKey") REFERENCES "site_media_slots"("slotKey") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "site_media_versions" ADD CONSTRAINT "site_media_versions_rollbackSource_fkey"
  FOREIGN KEY ("rollbackSourceVersionId", "slotKey") REFERENCES "site_media_versions"("id", "slotKey") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "site_media_slots" ADD CONSTRAINT "site_media_slots_draftVersionId_slotKey_fkey"
  FOREIGN KEY ("draftVersionId", "slotKey") REFERENCES "site_media_versions"("id", "slotKey") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "site_media_slots" ADD CONSTRAINT "site_media_slots_publishedVersionId_slotKey_fkey"
  FOREIGN KEY ("publishedVersionId", "slotKey") REFERENCES "site_media_versions"("id", "slotKey") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- ── 已消耗核定 ──────────────────────────────────────────────────────────────
CREATE TABLE "site_media_approvals" (
    "id"              TEXT NOT NULL,
    "nonce"           TEXT NOT NULL CHECK ("nonce" ~ '^[A-Za-z0-9_-]{16,64}$'),
    "action"          TEXT NOT NULL CHECK ("action" IN ('publish', 'rollback')),
    "slotKey"         TEXT NOT NULL,
    "targetVersionId" TEXT NOT NULL,
    "contentHash"     TEXT NOT NULL CHECK ("contentHash" ~ '^[0-9a-f]{64}$'),
    "generation"      INTEGER NOT NULL CHECK ("generation" >= 0),   -- 簽章綁定的發布世代
    "environment"     TEXT NOT NULL,                                -- 簽章綁定的環境
    "keyId"           TEXT NOT NULL,                                -- 簽章用的公鑰
    "approver"        TEXT NOT NULL CHECK (length("approver") BETWEEN 1 AND 64),
    "decisionRef"     TEXT NOT NULL CHECK (length("decisionRef") BETWEEN 1 AND 200),
    "issuedAt"        TIMESTAMP(3) NOT NULL,
    "expiresAt"       TIMESTAMP(3) NOT NULL,
    "signature"       TEXT NOT NULL CHECK ("signature" ~ '^[A-Za-z0-9+/=_-]{40,200}$'),
    "consumedAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "site_media_approvals_pkey" PRIMARY KEY ("id"),
    -- 消耗時點驗證：當時有效即永久有效（歷史核定不因「現在已過期」失效）
    CONSTRAINT "site_media_approvals_window_chk" CHECK (
        "expiresAt" > "issuedAt"
        AND "expiresAt" - "issuedAt" <= interval '7 days'
        AND "consumedAt" < "expiresAt"
        AND "consumedAt" + interval '5 minutes' >= "issuedAt")
);
CREATE UNIQUE INDEX "site_media_approvals_nonce_key" ON "site_media_approvals"("nonce");
CREATE INDEX "site_media_approvals_slotKey_idx" ON "site_media_approvals"("slotKey");
ALTER TABLE "site_media_approvals" ADD CONSTRAINT "site_media_approvals_target_fkey"
  FOREIGN KEY ("targetVersionId", "slotKey") REFERENCES "site_media_versions"("id", "slotKey") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "site_media_approvals" ADD CONSTRAINT "site_media_approvals_keyId_fkey"
  FOREIGN KEY ("keyId") REFERENCES "site_media_approval_keys"("keyId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- ── 稽核 ────────────────────────────────────────────────────────────────────
CREATE TABLE "site_media_audit" (
    "id"              TEXT NOT NULL,
    "slotKey"         TEXT NOT NULL,
    "action"          TEXT NOT NULL CHECK ("action" IN
                        ('asset_registered', 'provenance_set', 'draft_saved', 'submitted',
                         'published', 'rolled_back', 'taken_down')),
    "actor"           TEXT NOT NULL CHECK (length("actor") BETWEEN 1 AND 200),
    "fromVersionId"   TEXT,
    "toVersionId"     TEXT,
    "sourceVersionId" TEXT,            -- rolled_back：回退來源（結構化，不再塞 reason）
    "approvalId"      TEXT,
    "reason"          TEXT CHECK ("reason" IS NULL OR length("reason") <= 500),
    "createdAt"       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "site_media_audit_pkey" PRIMARY KEY ("id"),
    -- 發布類事件必有核定；非發布類事件不得掛核定
    CONSTRAINT "site_media_audit_approval_chk" CHECK (
        ("action" IN ('published', 'rolled_back')) = ("approvalId" IS NOT NULL)),
    CONSTRAINT "site_media_audit_shape_chk" CHECK (
        ("action" <> 'published'   OR "toVersionId" IS NOT NULL)
        AND ("action" <> 'rolled_back' OR ("toVersionId" IS NOT NULL AND "sourceVersionId" IS NOT NULL))
        AND ("action" <> 'taken_down'  OR ("fromVersionId" IS NOT NULL AND "toVersionId" IS NULL))
        AND ("action" = 'rolled_back') = ("sourceVersionId" IS NOT NULL))
);
CREATE INDEX "site_media_audit_slotKey_createdAt_idx" ON "site_media_audit"("slotKey", "createdAt");
-- R2-02：核定與發布事件一對一
CREATE UNIQUE INDEX "site_media_audit_approvalId_key" ON "site_media_audit"("approvalId");
ALTER TABLE "site_media_audit" ADD CONSTRAINT "site_media_audit_approval_fkey"
  FOREIGN KEY ("approvalId") REFERENCES "site_media_approvals"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "site_media_audit" ADD CONSTRAINT "site_media_audit_from_fkey"
  FOREIGN KEY ("fromVersionId", "slotKey") REFERENCES "site_media_versions"("id", "slotKey") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "site_media_audit" ADD CONSTRAINT "site_media_audit_to_fkey"
  FOREIGN KEY ("toVersionId", "slotKey") REFERENCES "site_media_versions"("id", "slotKey") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "site_media_audit" ADD CONSTRAINT "site_media_audit_source_fkey"
  FOREIGN KEY ("sourceVersionId", "slotKey") REFERENCES "site_media_versions"("id", "slotKey") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "site_media_audit" ADD CONSTRAINT "site_media_audit_slot_fkey"
  FOREIGN KEY ("slotKey") REFERENCES "site_media_slots"("slotKey") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- ═══════════════════════════ 觸發器與不變量 ════════════════════════════════

-- 是否在發布入口內（入口函式為 SECURITY DEFINER，current_user 即其擁有者）
CREATE OR REPLACE FUNCTION site_media_is_publisher() RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT current_user::text = 'yy_media_publisher'
$$;

CREATE OR REPLACE FUNCTION site_media_append_only() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
END;
$$;

-- 1) 稽核、已用核定、公鑰表：只追加（公鑰表允許擁有者設定退役／撤銷時間，見 3b）
CREATE TRIGGER site_media_audit_no_update_delete BEFORE UPDATE OR DELETE ON "site_media_audit"
  FOR EACH ROW EXECUTE FUNCTION site_media_append_only();
CREATE TRIGGER site_media_audit_no_truncate BEFORE TRUNCATE ON "site_media_audit"
  FOR EACH STATEMENT EXECUTE FUNCTION site_media_append_only();
CREATE TRIGGER site_media_approvals_no_update_delete BEFORE UPDATE OR DELETE ON "site_media_approvals"
  FOR EACH ROW EXECUTE FUNCTION site_media_append_only();
CREATE TRIGGER site_media_approvals_no_truncate BEFORE TRUNCATE ON "site_media_approvals"
  FOR EACH STATEMENT EXECUTE FUNCTION site_media_append_only();

-- 1b) 發布類稽核、核定只能由發布入口寫入
CREATE OR REPLACE FUNCTION site_media_audit_insert_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.action IN ('published', 'rolled_back', 'taken_down') AND NOT site_media_is_publisher() THEN
    RAISE EXCEPTION 'audit action % only via publish entry points', NEW.action USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER site_media_audit_insert_guard BEFORE INSERT ON "site_media_audit"
  FOR EACH ROW EXECUTE FUNCTION site_media_audit_insert_guard();

CREATE OR REPLACE FUNCTION site_media_approval_insert_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT site_media_is_publisher() THEN
    RAISE EXCEPTION 'approvals only via publish entry points' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER site_media_approvals_insert_guard BEFORE INSERT ON "site_media_approvals"
  FOR EACH ROW EXECUTE FUNCTION site_media_approval_insert_guard();

-- 2) 版本：身分不可變；送審後內容不可變；狀態只能往前；受保護轉換限發布入口
CREATE OR REPLACE FUNCTION site_media_version_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'draft' THEN RAISE EXCEPTION 'non-draft version % cannot be deleted', OLD.id; END IF;
    RETURN OLD;
  END IF;
  IF NEW.id <> OLD.id OR NEW."slotKey" <> OLD."slotKey" OR NEW.revision <> OLD.revision
     OR NEW."createdBy" <> OLD."createdBy" OR NEW."createdAt" <> OLD."createdAt"
     OR NEW."rollbackSourceVersionId" IS DISTINCT FROM OLD."rollbackSourceVersionId" THEN
    RAISE EXCEPTION 'version identity is immutable';
  END IF;
  IF OLD.status <> 'draft' AND (
       NEW.kind <> OLD.kind OR NEW."assetId" <> OLD."assetId" OR NEW."assetHash" <> OLD."assetHash"
    OR NEW."contractVersion" <> OLD."contractVersion" OR NEW.alt <> OLD.alt
    OR NEW.metadata <> OLD.metadata OR NEW."contentHash" <> OLD."contentHash") THEN
    RAISE EXCEPTION 'submitted version % content is immutable', OLD.id;
  END IF;
  IF NOT (NEW.status = OLD.status
       OR (OLD.status = 'draft'     AND NEW.status = 'submitted')
       OR (OLD.status = 'submitted' AND NEW.status IN ('published', 'superseded'))
       OR (OLD.status = 'published' AND NEW.status = 'superseded')) THEN
    RAISE EXCEPTION 'illegal status transition % -> %', OLD.status, NEW.status;
  END IF;
  -- R2-01：進入或離開 published 只能在發布入口內
  IF (NEW.status = 'published') <> (OLD.status = 'published') AND NOT site_media_is_publisher() THEN
    RAISE EXCEPTION 'publish state changes only via publish entry points' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER site_media_versions_guard BEFORE UPDATE OR DELETE ON "site_media_versions"
  FOR EACH ROW EXECUTE FUNCTION site_media_version_guard();
CREATE TRIGGER site_media_versions_no_truncate BEFORE TRUNCATE ON "site_media_versions"
  FOR EACH STATEMENT EXECUTE FUNCTION site_media_append_only();

CREATE OR REPLACE FUNCTION site_media_version_insert_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF site_media_is_publisher() THEN
    -- 發布入口只插入回退複本：直接 published 且必有來源
    IF NEW.status <> 'published' OR NEW."rollbackSourceVersionId" IS NULL THEN
      RAISE EXCEPTION 'publisher inserts only rollback copies';
    END IF;
  ELSIF NEW.status NOT IN ('draft', 'submitted') OR NEW."rollbackSourceVersionId" IS NOT NULL THEN
    RAISE EXCEPTION 'new version must start as draft or submitted without rollback source'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER site_media_versions_insert_guard BEFORE INSERT ON "site_media_versions"
  FOR EACH ROW EXECUTE FUNCTION site_media_version_insert_guard();

-- 3) 素材：事實不可變；新登錄一律 unverified；已被發布版本使用時核實狀態鎖定
CREATE OR REPLACE FUNCTION media_asset_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.provenance <> 'unverified' THEN RAISE EXCEPTION 'new asset must be unverified'; END IF;
    RETURN NEW;
  END IF;
  IF NEW.id <> OLD.id OR NEW."storageKey" <> OLD."storageKey" OR NEW."fileHash" <> OLD."fileHash"
     OR NEW."mimeType" <> OLD."mimeType" OR NEW."byteSize" <> OLD."byteSize" OR NEW.width <> OLD.width
     OR NEW.height <> OLD.height OR NEW."hasAlpha" <> OLD."hasAlpha"
     OR NEW."createdBy" <> OLD."createdBy" OR NEW."createdAt" <> OLD."createdAt" THEN
    RAISE EXCEPTION 'media asset % facts are immutable', OLD.id;
  END IF;
  IF (NEW.provenance, NEW."provenanceRef", NEW."verifiedBy", NEW."verifiedAt")
       IS DISTINCT FROM (OLD.provenance, OLD."provenanceRef", OLD."verifiedBy", OLD."verifiedAt")
     AND EXISTS (SELECT 1 FROM "site_media_versions" v WHERE v."assetId" = OLD.id AND v.status = 'published') THEN
    RAISE EXCEPTION 'asset % is used by a published version' , OLD.id USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER media_assets_guard BEFORE INSERT OR UPDATE ON "media_assets"
  FOR EACH ROW EXECUTE FUNCTION media_asset_guard();
CREATE TRIGGER media_assets_no_truncate BEFORE TRUNCATE ON "media_assets"
  FOR EACH STATEMENT EXECUTE FUNCTION site_media_append_only();

-- 3b) 公鑰表：不可刪除、不可改鑰匙本體；只能設定（不能清除）退役／撤銷時間
-- G2-R4 R4-A：鑰匙狀態鎖。advisory lock 命名空間 7340、鍵 hashtext(keyId)。
-- 撤銷／退役取「排他」交易鎖；發布／回退在讀鑰匙狀態前取「共享」交易鎖。
-- 語意：撤銷交易一旦提交，此後不會再有使用該鑰匙的發布交易成功提交；發布先提交者，事後撤銷使其失去公開展示資格。
-- 鎖序固定「版位列 → 鑰匙鎖」；撤銷只取鑰匙鎖，不形成循環等待。
CREATE OR REPLACE FUNCTION site_media_key_lock_held(p_key text) RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM pg_locks
     WHERE locktype = 'advisory' AND pid = pg_backend_pid() AND granted AND mode = 'ExclusiveLock'
       AND classid = 7340::oid AND objid = (hashtext(p_key))::oid AND objsubid = 2)
$$;

CREATE OR REPLACE FUNCTION site_media_key_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'approval keys cannot be deleted'; END IF;
  IF NEW."keyId" <> OLD."keyId" OR NEW."publicKey" <> OLD."publicKey" OR NEW.algorithm <> OLD.algorithm
     OR NEW."activatedAt" <> OLD."activatedAt"
     OR (OLD."retiredAt" IS NOT NULL AND NEW."retiredAt" IS DISTINCT FROM OLD."retiredAt")
     OR (OLD."revokedAt" IS NOT NULL AND NEW."revokedAt" IS DISTINCT FROM OLD."revokedAt") THEN
    RAISE EXCEPTION 'approval key % is immutable except setting retiredAt/revokedAt once', OLD."keyId";
  END IF;
  IF (NEW."retiredAt" IS DISTINCT FROM OLD."retiredAt" OR NEW."revokedAt" IS DISTINCT FROM OLD."revokedAt")
     AND NOT public.site_media_key_lock_held(OLD."keyId") THEN
    RAISE EXCEPTION 'key status changes only via site_media_set_key_status (key lock required)'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER site_media_keys_guard BEFORE UPDATE OR DELETE ON "site_media_approval_keys"
  FOR EACH ROW EXECUTE FUNCTION site_media_key_guard();
CREATE TRIGGER site_media_keys_no_truncate BEFORE TRUNCATE ON "site_media_approval_keys"
  FOR EACH STATEMENT EXECUTE FUNCTION site_media_append_only();

-- 4) 版位：發布指標與世代只能由發布入口改；新版位只能由入口建立（指標為空）
CREATE OR REPLACE FUNCTION site_media_slot_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'slots cannot be deleted'; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."publishedVersionId" IS NOT NULL OR NEW."draftVersionId" IS NOT NULL
       OR NEW."publishGeneration" <> 0 OR NEW."lockVersion" <> 0 THEN
      RAISE EXCEPTION 'new slot must start empty';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW."slotKey" <> OLD."slotKey" THEN RAISE EXCEPTION 'slotKey is immutable'; END IF;
  IF NEW."lockVersion" < OLD."lockVersion" OR NEW."publishGeneration" < OLD."publishGeneration" THEN
    RAISE EXCEPTION 'lockVersion/publishGeneration only move forward';
  END IF;
  IF (NEW."publishedVersionId" IS DISTINCT FROM OLD."publishedVersionId"
      OR NEW."publishGeneration" <> OLD."publishGeneration") AND NOT site_media_is_publisher() THEN
    RAISE EXCEPTION 'published pointer only via publish entry points' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER site_media_slots_guard BEFORE INSERT OR UPDATE OR DELETE ON "site_media_slots"
  FOR EACH ROW EXECUTE FUNCTION site_media_slot_guard();
CREATE TRIGGER site_media_slots_no_truncate BEFORE TRUNCATE ON "site_media_slots"
  FOR EACH STATEMENT EXECUTE FUNCTION site_media_append_only();

-- 5) R2-03 提交時不變量（DEFERRABLE INITIALLY DEFERRED：容許交易中間狀態）
CREATE OR REPLACE FUNCTION site_media_check_slot(p_slot text) RETURNS void
  LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  s "site_media_slots"%ROWTYPE;
  v "site_media_versions"%ROWTYPE;
  a "media_assets"%ROWTYPE;
  n int;
BEGIN
  SELECT * INTO s FROM "site_media_slots" WHERE "slotKey" = p_slot;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT count(*) INTO n FROM "site_media_versions" WHERE "slotKey" = p_slot AND status = 'published';
  IF s."publishedVersionId" IS NULL THEN
    IF n <> 0 THEN RAISE EXCEPTION 'slot %: published version without pointer', p_slot; END IF;
  ELSE
    SELECT * INTO v FROM "site_media_versions" WHERE id = s."publishedVersionId";
    IF v.status <> 'published' OR n <> 1 THEN
      RAISE EXCEPTION 'slot %: published pointer must reference the only published version', p_slot;
    END IF;
    SELECT * INTO a FROM "media_assets" WHERE id = v."assetId";
    IF a.provenance <> 'verified' OR a."fileHash" <> v."assetHash" THEN
      RAISE EXCEPTION 'slot %: published asset must be verified and hash-consistent', p_slot;
    END IF;
    -- 發布狀態必須有對應的發布事件與核定（目標＝此版本）
    IF NOT EXISTS (
      SELECT 1 FROM "site_media_audit" au JOIN "site_media_approvals" ap ON ap.id = au."approvalId"
       WHERE au."slotKey" = p_slot AND au."toVersionId" = v.id AND au.action IN ('published', 'rolled_back')
         AND ap."contentHash" = v."contentHash"
         AND ((au.action = 'published'   AND ap.action = 'publish'  AND ap."targetVersionId" = v.id AND v."rollbackSourceVersionId" IS NULL)
           OR (au.action = 'rolled_back' AND ap.action = 'rollback' AND ap."targetVersionId" = v."rollbackSourceVersionId"
               AND au."sourceVersionId" = v."rollbackSourceVersionId"))) THEN
      RAISE EXCEPTION 'slot %: published version lacks a matching approval-linked event', p_slot;
    END IF;
  END IF;
  IF s."draftVersionId" IS NOT NULL THEN
    SELECT * INTO v FROM "site_media_versions" WHERE id = s."draftVersionId";
    IF v.status <> 'draft' THEN RAISE EXCEPTION 'slot %: draft pointer must reference a draft', p_slot; END IF;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION site_media_invariants_trg() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM site_media_check_slot(CASE WHEN TG_OP = 'DELETE' THEN OLD."slotKey" ELSE NEW."slotKey" END);
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER site_media_slots_invariants AFTER INSERT OR UPDATE ON "site_media_slots"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION site_media_invariants_trg();
CREATE CONSTRAINT TRIGGER site_media_versions_invariants AFTER INSERT OR UPDATE OR DELETE ON "site_media_versions"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION site_media_invariants_trg();

CREATE OR REPLACE FUNCTION media_asset_invariants_trg() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE k text;
BEGIN
  FOR k IN SELECT DISTINCT "slotKey" FROM "site_media_versions" WHERE "assetId" = NEW.id AND status = 'published' LOOP
    PERFORM site_media_check_slot(k);
  END LOOP;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER media_assets_invariants AFTER UPDATE ON "media_assets"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION media_asset_invariants_trg();


-- ═══════════════════════════ 發布入口（受控交易）═══════════════════════════
-- 共同規則：SECURITY DEFINER、固定 search_path、擁有者 yy_media_publisher。
-- G2-R3 PG-05：所有函式的 search_path 都把 pg_temp 明列在最後。未明列時 PostgreSQL 會「先」查 pg_temp 的表，
-- yy_app（預設有 TEMP 權限）可用同名暫存表遮蔽設定／公鑰表並自行授權，劫持 SECURITY DEFINER 入口（已以負例重現）。
-- 呼叫者：yy_app（只有 EXECUTE）。應用層須先驗 Ed25519 簽章與個人身分。
-- 失敗一律 RAISE（整筆交易回滾）；SQLSTATE：
--   'P0409' 鎖版本／世代衝突；'P0403' 核定不符；'P0422' 狀態不允許。

-- 核定欄位檢查（共用）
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

CREATE OR REPLACE FUNCTION site_media_insert_approval(p jsonb, p_id text) RETURNS void
  LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  INSERT INTO "site_media_approvals"
    (id, nonce, action, "slotKey", "targetVersionId", "contentHash", generation, environment, "keyId",
     approver, "decisionRef", "issuedAt", "expiresAt", signature, "consumedAt")
  VALUES
    (p_id, p->>'nonce', p->>'action', p->>'slotKey', p->>'targetVersionId', p->>'contentHash',
     (p->>'generation')::int, p->>'environment', p->>'keyId', p->>'approver', p->>'decisionRef',
     (p->>'issuedAt')::timestamptz AT TIME ZONE 'UTC', (p->>'expiresAt')::timestamptz AT TIME ZONE 'UTC',
     p->>'signature', now() AT TIME ZONE 'UTC');
END;
$$;

-- R4-A：鑰匙撤銷／退役的唯一受控入口（由 yy_owner 執行；一般角色無權）
CREATE OR REPLACE FUNCTION site_media_set_key_status(p_key text, p_action text) RETURNS void
  LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF p_action NOT IN ('retire', 'revoke') THEN
    RAISE EXCEPTION 'unknown key action %', p_action USING ERRCODE = 'P0422';
  END IF;
  PERFORM pg_advisory_xact_lock(7340, hashtext(p_key));  -- 等進行中的發布交易結束
  IF p_action = 'revoke' THEN
    UPDATE "site_media_approval_keys" SET "revokedAt" = now() AT TIME ZONE 'UTC' WHERE "keyId" = p_key AND "revokedAt" IS NULL;
  ELSE
    UPDATE "site_media_approval_keys" SET "retiredAt" = now() AT TIME ZONE 'UTC' WHERE "keyId" = p_key AND "retiredAt" IS NULL;
  END IF;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'key % not found or already %', p_key, p_action USING ERRCODE = 'P0422';
  END IF;
END;
$$;

-- 建立版位（取代 yy_app 直接 INSERT）
CREATE OR REPLACE FUNCTION site_media_ensure_slot(p_slot text) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  INSERT INTO "site_media_slots" ("slotKey") VALUES (p_slot) ON CONFLICT ("slotKey") DO NOTHING;
END;
$$;

-- 發布：目標必須是該版位唯一的 submitted 候選
CREATE OR REPLACE FUNCTION site_media_publish(
  p_slot text, p_version text, p_expected_lock int, p_expected_generation int,
  p_approval jsonb, p_approval_id text, p_audit_id text, p_actor text
) RETURNS TABLE ("lockVersion" int, "publishGeneration" int)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  s "site_media_slots"%ROWTYPE;
  v "site_media_versions"%ROWTYPE;
  a "media_assets"%ROWTYPE;
BEGIN
  SELECT * INTO s FROM "site_media_slots" WHERE "slotKey" = p_slot FOR UPDATE;
  IF NOT FOUND OR s."lockVersion" <> p_expected_lock OR s."publishGeneration" <> p_expected_generation THEN
    RAISE EXCEPTION 'slot changed' USING ERRCODE = 'P0409';
  END IF;
  SELECT * INTO v FROM "site_media_versions" WHERE id = p_version AND "slotKey" = p_slot FOR UPDATE;
  IF NOT FOUND OR v.status <> 'submitted' THEN
    RAISE EXCEPTION 'version is not the submitted candidate' USING ERRCODE = 'P0422';
  END IF;
  SELECT * INTO a FROM "media_assets" WHERE id = v."assetId" FOR SHARE;
  IF a.provenance <> 'verified' OR a."fileHash" <> v."assetHash" THEN
    RAISE EXCEPTION 'asset not verified or hash mismatch' USING ERRCODE = 'P0422';
  END IF;
  PERFORM site_media_check_approval(p_approval, 'publish', p_slot, v.id, v."contentHash", s."publishGeneration");
  PERFORM site_media_insert_approval(p_approval, p_approval_id);
  UPDATE "site_media_versions" SET status = 'superseded' WHERE id = s."publishedVersionId";
  UPDATE "site_media_versions" SET status = 'published'  WHERE id = v.id;
  UPDATE "site_media_slots"
     SET "publishedVersionId" = v.id, "publishGeneration" = s."publishGeneration" + 1,
         "lockVersion" = s."lockVersion" + 1, "updatedAt" = now() AT TIME ZONE 'UTC'
   WHERE "slotKey" = p_slot;
  INSERT INTO "site_media_audit" (id, "slotKey", action, actor, "fromVersionId", "toVersionId", "approvalId")
  VALUES (p_audit_id, p_slot, 'published', p_actor, s."publishedVersionId", v.id, p_approval_id);
  RETURN QUERY SELECT s."lockVersion" + 1, s."publishGeneration" + 1;
END;
$$;

-- 回退：來源必須曾以合法事件發布過；建立 published 複本（新 revision）
CREATE OR REPLACE FUNCTION site_media_rollback(
  p_slot text, p_source text, p_expected_lock int, p_expected_generation int,
  p_approval jsonb, p_approval_id text, p_copy_id text, p_audit_id text, p_actor text
) RETURNS TABLE ("lockVersion" int, "publishGeneration" int)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  s "site_media_slots"%ROWTYPE;
  src "site_media_versions"%ROWTYPE;
  a "media_assets"%ROWTYPE;
  next_rev int;
BEGIN
  SELECT * INTO s FROM "site_media_slots" WHERE "slotKey" = p_slot FOR UPDATE;
  IF NOT FOUND OR s."lockVersion" <> p_expected_lock OR s."publishGeneration" <> p_expected_generation THEN
    RAISE EXCEPTION 'slot changed' USING ERRCODE = 'P0409';
  END IF;
  SELECT * INTO src FROM "site_media_versions" WHERE id = p_source AND "slotKey" = p_slot;
  IF NOT FOUND OR src.status <> 'superseded' OR src.id IS NOT DISTINCT FROM s."publishedVersionId" THEN
    RAISE EXCEPTION 'rollback source must be a superseded version' USING ERRCODE = 'P0422';
  END IF;
  -- 來源必須有過「核定連結」的發布事件（不是只看雜湊相同）
  IF NOT EXISTS (
    SELECT 1 FROM "site_media_audit" au JOIN "site_media_approvals" ap ON ap.id = au."approvalId"
     WHERE au."slotKey" = p_slot AND au."toVersionId" = src.id
       AND ((au.action = 'published' AND ap.action = 'publish' AND ap."targetVersionId" = src.id)
         OR (au.action = 'rolled_back' AND ap.action = 'rollback'
             AND ap."targetVersionId" = src."rollbackSourceVersionId" AND au."sourceVersionId" = src."rollbackSourceVersionId"))
       AND ap."contentHash" = src."contentHash") THEN
    RAISE EXCEPTION 'rollback source was never legitimately published' USING ERRCODE = 'P0422';
  END IF;
  SELECT * INTO a FROM "media_assets" WHERE id = src."assetId" FOR SHARE;
  IF a.provenance <> 'verified' OR a."fileHash" <> src."assetHash" THEN
    RAISE EXCEPTION 'asset not verified or hash mismatch' USING ERRCODE = 'P0422';
  END IF;
  PERFORM site_media_check_approval(p_approval, 'rollback', p_slot, src.id, src."contentHash", s."publishGeneration");
  PERFORM site_media_insert_approval(p_approval, p_approval_id);
  SELECT coalesce(max(revision), 0) + 1 INTO next_rev FROM "site_media_versions" WHERE "slotKey" = p_slot;
  UPDATE "site_media_versions" SET status = 'superseded' WHERE id = s."publishedVersionId";
  INSERT INTO "site_media_versions"
    (id, "slotKey", revision, kind, "assetId", "assetHash", "contractVersion", alt, metadata, "contentHash",
     status, "rollbackSourceVersionId", "createdBy")
  VALUES
    (p_copy_id, p_slot, next_rev, src.kind, src."assetId", src."assetHash", src."contractVersion", src.alt,
     src.metadata, src."contentHash", 'published', src.id, p_actor);
  UPDATE "site_media_slots"
     SET "publishedVersionId" = p_copy_id, "publishGeneration" = s."publishGeneration" + 1,
         "lockVersion" = s."lockVersion" + 1, "updatedAt" = now() AT TIME ZONE 'UTC'
   WHERE "slotKey" = p_slot;
  INSERT INTO "site_media_audit"
    (id, "slotKey", action, actor, "fromVersionId", "toVersionId", "sourceVersionId", "approvalId")
  VALUES (p_audit_id, p_slot, 'rolled_back', p_actor, s."publishedVersionId", p_copy_id, src.id, p_approval_id);
  RETURN QUERY SELECT s."lockVersion" + 1, s."publishGeneration" + 1;
END;
$$;

-- 緊急撤下：不需替代素材、不需核定；授權身分由應用層驗（actor 必為個人身分）
CREATE OR REPLACE FUNCTION site_media_takedown(
  p_slot text, p_expected_lock int, p_audit_id text, p_actor text, p_reason text
) RETURNS TABLE ("lockVersion" int, "publishGeneration" int)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  s "site_media_slots"%ROWTYPE;
BEGIN
  SELECT * INTO s FROM "site_media_slots" WHERE "slotKey" = p_slot FOR UPDATE;
  IF NOT FOUND OR s."lockVersion" <> p_expected_lock THEN
    RAISE EXCEPTION 'slot changed' USING ERRCODE = 'P0409';
  END IF;
  IF s."publishedVersionId" IS NULL THEN
    RAISE EXCEPTION 'nothing published' USING ERRCODE = 'P0422';
  END IF;
  IF p_actor NOT LIKE 'user:%' OR p_reason IS NULL OR length(p_reason) NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'takedown requires a personal actor and a reason' USING ERRCODE = 'P0403';
  END IF;
  UPDATE "site_media_versions" SET status = 'superseded' WHERE id = s."publishedVersionId";
  UPDATE "site_media_slots"
     SET "publishedVersionId" = NULL, "publishGeneration" = s."publishGeneration" + 1,
         "lockVersion" = s."lockVersion" + 1, "updatedAt" = now() AT TIME ZONE 'UTC'
   WHERE "slotKey" = p_slot;
  INSERT INTO "site_media_audit" (id, "slotKey", action, actor, "fromVersionId", reason)
  VALUES (p_audit_id, p_slot, 'taken_down', p_actor, s."publishedVersionId", p_reason);
  RETURN QUERY SELECT s."lockVersion" + 1, s."publishGeneration" + 1;
END;
$$;

-- 公開讀取：單一快照（R2-05），只回最小欄位＋重驗所需核定資料
CREATE OR REPLACE FUNCTION site_media_read_published(p_slot text)
RETURNS TABLE (
  "versionId" text, revision int, alt text, metadata jsonb, "contentHash" text, "contractVersion" text,
  "storageKey" text, "fileHash" text, "assetHash" text, provenance "MediaProvenance",
  "rollbackSourceVersionId" text, "eventAction" text, "approval" jsonb, "publicKey" text, "keyRevoked" boolean)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT v.id, v.revision, v.alt, v.metadata, v."contentHash", v."contractVersion",
         a."storageKey", a."fileHash", v."assetHash", a.provenance,
         v."rollbackSourceVersionId", au.action,
         jsonb_build_object('action', ap.action, 'slotKey', ap."slotKey", 'targetVersionId', ap."targetVersionId",
           'contentHash', ap."contentHash", 'generation', ap.generation, 'environment', ap.environment,
           'keyId', ap."keyId", 'nonce', ap.nonce, 'approver', ap.approver, 'decisionRef', ap."decisionRef",
           'issuedAt', to_char(ap."issuedAt", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
           'expiresAt', to_char(ap."expiresAt", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
           'signature', ap.signature),
         k."publicKey", k."revokedAt" IS NOT NULL
    FROM "site_media_slots" s
    JOIN "site_media_versions" v ON v.id = s."publishedVersionId" AND v."slotKey" = s."slotKey"
    JOIN "media_assets" a ON a.id = v."assetId"
    JOIN "site_media_audit" au ON au."toVersionId" = v.id AND au.action IN ('published', 'rolled_back')
    JOIN "site_media_approvals" ap ON ap.id = au."approvalId"
    JOIN "site_media_approval_keys" k ON k."keyId" = ap."keyId"
   WHERE s."slotKey" = p_slot
$$;


-- ═══════════════════════════ 權限 ═════════════════════════════════════════
-- 函式擁有者改為 yy_media_publisher（SECURITY DEFINER 以它的身分執行）
ALTER FUNCTION site_media_ensure_slot(text) OWNER TO yy_media_publisher;
ALTER FUNCTION site_media_publish(text, text, int, int, jsonb, text, text, text) OWNER TO yy_media_publisher;
ALTER FUNCTION site_media_rollback(text, text, int, int, jsonb, text, text, text, text) OWNER TO yy_media_publisher;
ALTER FUNCTION site_media_takedown(text, int, text, text, text) OWNER TO yy_media_publisher;
ALTER FUNCTION site_media_read_published(text) OWNER TO yy_media_publisher;

REVOKE ALL ON FUNCTION site_media_ensure_slot(text), site_media_publish(text, text, int, int, jsonb, text, text, text),
  site_media_rollback(text, text, int, int, jsonb, text, text, text, text), site_media_takedown(text, int, text, text, text),
  site_media_read_published(text), site_media_check_approval(jsonb, text, text, text, text, int),
  site_media_insert_approval(jsonb, text), site_media_check_slot(text),
  site_media_set_key_status(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION site_media_set_key_status(text, text) TO yy_owner;
GRANT EXECUTE ON FUNCTION site_media_ensure_slot(text), site_media_publish(text, text, int, int, jsonb, text, text, text),
  site_media_rollback(text, text, int, int, jsonb, text, text, text, text), site_media_takedown(text, int, text, text, text),
  site_media_read_published(text) TO yy_app;
GRANT EXECUTE ON FUNCTION site_media_check_approval(jsonb, text, text, text, text, int),
  site_media_insert_approval(jsonb, text), site_media_check_slot(text) TO yy_media_publisher;
-- 觸發器函式在觸發者身分下執行；check_slot 也供 yy_app 交易提交時的不變量觸發器使用
GRANT EXECUTE ON FUNCTION site_media_check_slot(text) TO yy_app;

-- 發布者：只拿入口需要的最小權限
GRANT USAGE ON SCHEMA public TO yy_media_publisher;
GRANT SELECT ON "site_media_settings", "site_media_approval_keys", "media_assets" TO yy_media_publisher;
GRANT SELECT, INSERT, UPDATE ON "site_media_slots", "site_media_versions" TO yy_media_publisher;
GRANT SELECT, INSERT ON "site_media_approvals", "site_media_audit" TO yy_media_publisher;
-- FOR SHARE 需要 UPDATE 權之一；只給素材表的無害欄位（觸發器另擋事實變更）
GRANT UPDATE ("provenanceRef") ON "media_assets" TO yy_media_publisher;

-- 應用程式：無 published 相關寫入權
REVOKE ALL ON "site_media_settings", "site_media_approval_keys", "media_assets", "site_media_slots",
  "site_media_versions", "site_media_approvals", "site_media_audit" FROM yy_app;
GRANT USAGE ON SCHEMA public TO yy_app;
GRANT SELECT ON "site_media_settings", "site_media_approval_keys", "site_media_approvals" TO yy_app;
GRANT SELECT, INSERT ON "media_assets", "site_media_audit" TO yy_app;
GRANT UPDATE (provenance, "provenanceRef", "verifiedBy", "verifiedAt") ON "media_assets" TO yy_app;
GRANT SELECT ON "site_media_slots" TO yy_app;
GRANT UPDATE ("draftVersionId", "lockVersion", "updatedAt") ON "site_media_slots" TO yy_app;
GRANT SELECT, INSERT, DELETE ON "site_media_versions" TO yy_app;
GRANT UPDATE (status, kind, "assetId", "assetHash", "contractVersion", alt, metadata, "contentHash")
  ON "site_media_versions" TO yy_app;

-- ═══════════════════════════ 角色建立（管理者先執行，非本檔範圍）═══════════
--   CREATE ROLE yy_owner NOLOGIN;
--   CREATE ROLE yy_media_publisher NOLOGIN NOINHERIT;
--   CREATE ROLE yy_app LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD '<由密鑰管理提供>';
--   GRANT yy_media_publisher TO yy_owner;                    -- 讓 yy_owner 能把函式擁有權移給發布者
--   GRANT CREATE ON SCHEMA public TO yy_media_publisher;     -- 安裝本檔前暫給（移轉擁有權需要）
--   -- 安裝完成後：REVOKE CREATE ON SCHEMA public FROM yy_media_publisher;
--   -- yy_app 不得是 yy_owner／yy_media_publisher 的成員（否則可 SET ROLE 繞過）
--   INSERT INTO "site_media_settings" (environment) VALUES ('<環境名>');   -- 以 yy_owner
--   INSERT INTO "site_media_approval_keys" ("keyId","publicKey","activatedAt") VALUES (...); -- 以 yy_owner
