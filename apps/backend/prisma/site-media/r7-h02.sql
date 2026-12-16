-- WO-H02-HERO-INTEGRATION-01 · I-C（Hero 側）：r7 候選——H02 權杖驅動的單一交易入口。
--
-- 性質：候選檔，不是正式 migration；只在拋棄式 PostgreSQL 驗收。r4／r5／r6 凍結、不修改。
-- 安裝順序：H02 鏈 h02-b..i → Hero 鏈 r4 → r5 → r6 → h02-j（identity 擁有者）→ 本檔（yy_owner，安裝期間
--           yy_media_publisher 暫有 public 的 CREATE，與 r4～r6 相同）。
-- 契約：docs/h02-identity/WO-H02-HERO-INTEGRATION-01-IC-contract.md（§1 鎖序 L1–L10、§2 欄位映射、§3 req 參數、§4 流程）。
--
-- 解決 I-B 接縫：
--   S2 嚴格 exp：不再走 r6 的 +30 秒寬限；全部鎖到手後以 clock_timestamp() 判斷。
--   S3 消耗與業務同交易：核對權杖 → 消耗 jti → 業務 → jti↔稽核一對一，任一步失敗整筆回滾；收回舊入口 EXECUTE。
--   S4 比對 H02 簽發紀錄：identity.entry_token_check_v1（h02-j）核對完整紀錄、session、passkey、角色、安全世代。
--   S5 NOINHERIT：入口角色只直接取得本檔入口函式的 EXECUTE；跨 schema 只給函式擁有者直接授權。
--   S7 新／歷史核定共鎖：新核定鑰匙與回退歷史證據鑰匙都取 advisory (7340, keyId) 共享鎖（依 keyId 排序）。
-- DB 不驗 Ed25519：權杖 JWS 與核定章由獨立入口程式驗，DB 驗紀錄與狀態。
-- SQLSTATE：P0403 權杖／身分／核定不符；P0409 槽位已變；P0422 業務不符；55P03／57014 鎖或語句逾時（整筆回滾）。

-- 同一連線先裝 H02 鏈時，h02-b..i 的 SET search_path = identity, pg_catalog 會殘留；本檔自行固定，避免物件建到錯的 schema。
SET search_path = public, pg_catalog;

-- ═══════════════════════════ 1. jti ↔ 業務稽核一對一 ═══════════════════════════════════
CREATE TABLE "site_media_entry_executions" (
    "jti"               TEXT PRIMARY KEY REFERENCES "site_media_entry_token_uses"("jti") ON DELETE RESTRICT,
    "auditId"           TEXT NOT NULL UNIQUE REFERENCES "site_media_audit"("id") ON DELETE RESTRICT,
    "operation"         TEXT NOT NULL CHECK ("operation" IN ('publish', 'rollback', 'takedown')),
    "slotKey"           TEXT NOT NULL,
    "consumedBy"        TEXT NOT NULL,
    "lockVersion"       INTEGER NOT NULL,
    "publishGeneration" INTEGER NOT NULL,
    "executedAt"        TIMESTAMP(3) NOT NULL DEFAULT (clock_timestamp() AT TIME ZONE 'UTC')
);
CREATE TRIGGER site_media_entry_executions_guard BEFORE UPDATE OR DELETE ON "site_media_entry_executions"
  FOR EACH ROW EXECUTE FUNCTION site_media_append_only();
CREATE TRIGGER site_media_entry_executions_no_truncate BEFORE TRUNCATE ON "site_media_entry_executions"
  FOR EACH STATEMENT EXECUTE FUNCTION site_media_append_only();

-- ═══════════════════════════ 2. 共用前段（不授權給任何登入角色）═══════════════════════════
-- 守門 → H02 核對（L1–L6）→ 消耗 jti（L7）。回傳 subject 與權杖到期時間，供業務後段在鎖後重判。
CREATE FUNCTION site_media_entry_v7_begin(p_op text, p_kid text, p_public_key text, p_claims jsonb,
                                          p_slot text, p_params jsonb, OUT subject text, OUT expires_at timestamptz)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  caller text := session_user::text;
  v_aud text;
  env text;
  chk record;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'entry requires READ COMMITTED' USING ERRCODE = 'P0403';
  END IF;
  PERFORM set_config('lock_timeout', '3s', true);
  -- 契約：入口 statement_timeout ≤ 5s（Codex 審查 #6；H02 txn_guard 只限 15s）
  IF (SELECT setting::bigint FROM pg_catalog.pg_settings WHERE name = 'statement_timeout') NOT BETWEEN 1 AND 5000 THEN
    RAISE EXCEPTION 'entry requires statement_timeout between 1ms and 5s' USING ERRCODE = 'P0403';
  END IF;
  IF NOT ((caller = 'yy_media_entry_publish' AND p_op IN ('publish', 'rollback'))
       OR (caller = 'yy_media_entry_takedown' AND p_op = 'takedown')) THEN
    RAISE EXCEPTION 'operation % not allowed for %', p_op, caller USING ERRCODE = 'P0403';
  END IF;
  v_aud := CASE WHEN caller = 'yy_media_entry_publish' THEN 'media-publish-service' ELSE 'media-takedown-service' END;
  -- Codex 審查 #4／WEB-GPT 裁定：每筆入口交易只處理一次業務操作（同交易第二次呼叫會以相反順序疊鎖 → 死結風險）。
  -- 標記用交易級 advisory 共享鎖 (7343,1)：呼叫端無法提前釋放交易級鎖；共享模式不會擋到其他交易。
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_locks l WHERE l.pid = pg_backend_pid() AND l.locktype = 'advisory'
              AND l.classid = 7343 AND l.objid = 1 AND l.objsubid = 2 AND l.granted) THEN
    RAISE EXCEPTION 'one entry operation per transaction' USING ERRCODE = 'P0403';
  END IF;
  PERFORM pg_advisory_xact_lock_shared(7343, 1);
  -- L0（葉前置）：本 jti 的處理中標記，交易結束才釋放；狀態查詢以非阻塞方式探測（in_progress）。
  -- 只有同一 jti 的重放會等它（最多 lock_timeout 3s，之後看到 unique_violation → replay）。
  PERFORM pg_advisory_xact_lock(7342, hashtext(coalesce(p_claims->>'jti', '')));
  SELECT environment INTO env FROM "site_media_settings" WHERE id;
  IF env IS NULL OR p_claims->>'env' IS DISTINCT FROM env THEN
    RAISE EXCEPTION 'token environment mismatch' USING ERRCODE = 'P0403';
  END IF;

  -- 業務參數一律必填：NULL 會被 jsonb_strip_nulls 從 req 拿掉，且 r4 的 "lockVersion" <> NULL 判斷為 NULL＝不攔（樂觀鎖失效）
  IF p_slot IS NULL OR EXISTS (SELECT 1 FROM jsonb_each(p_params) e WHERE jsonb_typeof(e.value) <> 'string') THEN
    RAISE EXCEPTION 'entry parameters must all be present' USING ERRCODE = 'P0422';
  END IF;
  SELECT * INTO chk FROM identity.entry_token_check_v1(p_kid, p_public_key, p_claims, p_op, v_aud, p_slot, p_params);

  BEGIN
    INSERT INTO "site_media_entry_token_uses"
      ("jti", "issuer", "audience", "operation", "environment", "sessionHash", "requestDigest", "subject", "expiresAt", "consumedBy")
    VALUES (p_claims->>'jti', 'h02-identity', v_aud, p_op, env, chk.sid, chk.req, chk.subject,
            chk.expires_at AT TIME ZONE 'UTC', caller);
  EXCEPTION
    WHEN unique_violation THEN
      RAISE EXCEPTION 'token replay (jti already consumed)' USING ERRCODE = 'P0403';
  END;
  subject := chk.subject;
  expires_at := chk.valid_until;   -- 權杖 exp、session 絕對／閒置期限、step-up 時效中最早者；Hero 鎖後以實際時間重判
END;
$$;

-- 鎖後時間重判（L10 之後呼叫）：valid_until＝權杖 exp／session 期限／step-up 時效的最早者，嚴格、無寬限。
CREATE FUNCTION site_media_entry_v7_deadline(p_expires_at timestamptz) RETURNS void
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF clock_timestamp() >= p_expires_at THEN
    RAISE EXCEPTION 'token or session expired while waiting for locks' USING ERRCODE = 'P0403';
  END IF;
END;
$$;

-- 核定鑰匙共享鎖（L10）：依 keyId 排序逐一取，鎖後重讀鑰匙狀態（新核定：現在有效；歷史證據：簽發當時有效且從未撤銷）。
CREATE FUNCTION site_media_entry_v7_lock_keys(p_key_ids text[]) RETURNS void
  LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  kid text;
BEGIN
  FOR kid IN SELECT DISTINCT x FROM unnest(p_key_ids) x WHERE x IS NOT NULL ORDER BY 1 LOOP
    PERFORM pg_advisory_xact_lock_shared(7340, hashtext(kid));
  END LOOP;
END;
$$;

-- Codex 審查 #2：r5 site_media_check_approval 以 now()（交易起點）判斷鑰匙有效期；入口在 L10 之後
-- 以 clock_timestamp() 重驗一次（退役／撤銷若在交易開始後才提交，這裡擋下）。
CREATE FUNCTION site_media_entry_v7_key_live(p_key_id text) RETURNS void
  LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  now_utc timestamp(3) := clock_timestamp() AT TIME ZONE 'UTC';
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "site_media_approval_keys" k WHERE k."keyId" = p_key_id AND k."revokedAt" IS NULL
                   AND k."activatedAt" <= now_utc AND (k."retiredAt" IS NULL OR k."retiredAt" > now_utc)) THEN
    RAISE EXCEPTION 'approval key revoked or retired' USING ERRCODE = 'P0403';
  END IF;
END;
$$;

-- ═══════════════════════════ 3. 三個入口（只有這三個與 status 授權給入口角色）════════════════════
CREATE FUNCTION site_media_entry_v7_publish(p_kid text, p_public_key text, p_claims jsonb,
  p_slot text, p_version text, p_expected_lock int, p_expected_generation int, p_approval jsonb, p_approval_id text)
  RETURNS TABLE ("lockVersion" int, "publishGeneration" int, "auditId" text)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  b record;
  r record;
  v_audit text := 'ent_' || (p_claims->>'jti');
BEGIN
  SELECT * INTO b FROM site_media_entry_v7_begin('publish', p_kid, p_public_key, p_claims, p_slot,
    jsonb_build_object('version', p_version, 'lock', p_expected_lock::text, 'generation', p_expected_generation::text,
                       'approval', p_approval_id));
  -- L8–L9（r4 publish 內會再取同樣的鎖，可重入不等待）
  PERFORM 1 FROM "site_media_slots" WHERE "slotKey" = p_slot FOR UPDATE;
  -- L9：目標版本與目前已發布版本（業務函式會把它改 superseded）一起依 id 排序上鎖（Codex 審查 #1）
  PERFORM 1 FROM "site_media_versions" v WHERE v."slotKey" = p_slot
     AND (v.id = p_version OR v.id = (SELECT s."publishedVersionId" FROM "site_media_slots" s WHERE s."slotKey" = p_slot))
   ORDER BY v.id FOR UPDATE;
  PERFORM 1 FROM "media_assets" a JOIN "site_media_versions" v ON v."assetId" = a.id WHERE v.id = p_version FOR SHARE OF a;
  PERFORM site_media_entry_v7_lock_keys(ARRAY[p_approval->>'keyId']);                       -- L10
  PERFORM site_media_entry_v7_key_live(p_approval->>'keyId');                               -- 鎖後實際時間重驗
  PERFORM site_media_entry_v7_deadline(b.expires_at);                                       -- T
  IF clock_timestamp() >= (p_approval->>'expiresAt')::timestamptz THEN
    RAISE EXCEPTION 'approval expired' USING ERRCODE = 'P0403';
  END IF;
  SELECT * INTO r FROM site_media_publish(p_slot, p_version, p_expected_lock, p_expected_generation,
                                          p_approval, p_approval_id, v_audit, b.subject);
  INSERT INTO "site_media_entry_executions" ("jti", "auditId", "operation", "slotKey", "consumedBy", "lockVersion", "publishGeneration")
  VALUES (p_claims->>'jti', v_audit, 'publish', p_slot, session_user::text, r."lockVersion", r."publishGeneration");
  RETURN QUERY SELECT r."lockVersion", r."publishGeneration", v_audit;
END;
$$;

CREATE FUNCTION site_media_entry_v7_rollback(p_kid text, p_public_key text, p_claims jsonb,
  p_slot text, p_source text, p_expected_lock int, p_expected_generation int, p_approval jsonb, p_approval_id text,
  p_evidence_approval_id text)
  RETURNS TABLE ("lockVersion" int, "publishGeneration" int, "auditId" text)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  b record;
  r record;
  ev record;
  v_audit text := 'ent_' || (p_claims->>'jti');
  v_copy text := 'ver_' || (p_claims->>'jti');
BEGIN
  SELECT * INTO b FROM site_media_entry_v7_begin('rollback', p_kid, p_public_key, p_claims, p_slot,
    jsonb_build_object('source', p_source, 'lock', p_expected_lock::text, 'generation', p_expected_generation::text,
                       'approval', p_approval_id));
  PERFORM 1 FROM "site_media_slots" WHERE "slotKey" = p_slot FOR UPDATE;
  PERFORM 1 FROM "site_media_versions" v                                                   -- L9（Codex 審查 #1）
   WHERE v.id = (SELECT s."publishedVersionId" FROM "site_media_slots" s WHERE s."slotKey" = p_slot) FOR UPDATE;
  PERFORM 1 FROM "media_assets" a JOIN "site_media_versions" v ON v."assetId" = a.id WHERE v.id = p_source FOR SHARE OF a;
  -- 入口程式驗過章的那一筆歷史證據：必須確實連到來源版本的合法發布事件
  SELECT ap."keyId", ap."issuedAt", ap."consumedAt" INTO ev
    FROM "site_media_audit" au JOIN "site_media_approvals" ap ON ap.id = au."approvalId"
    JOIN "site_media_versions" src ON src.id = p_source AND src."slotKey" = p_slot
   WHERE ap.id = p_evidence_approval_id AND au."slotKey" = p_slot AND au."toVersionId" = src.id
     AND ap."contentHash" = src."contentHash"
     AND ((au.action = 'published' AND ap.action = 'publish' AND ap."targetVersionId" = src.id)
       OR (au.action = 'rolled_back' AND ap.action = 'rollback'
           AND ap."targetVersionId" = src."rollbackSourceVersionId" AND au."sourceVersionId" = src."rollbackSourceVersionId"));
  IF NOT FOUND THEN
    RAISE EXCEPTION 'rollback evidence does not belong to the source version' USING ERRCODE = 'P0422';
  END IF;
  PERFORM site_media_entry_v7_lock_keys(ARRAY[p_approval->>'keyId', ev."keyId"]);           -- L10（新＋歷史，排序）
  PERFORM site_media_entry_v7_key_live(p_approval->>'keyId');                               -- 鎖後實際時間重驗
  -- 鎖後重讀歷史證據鑰匙（C：一致的歷史證據政策＝核定當初被消耗時 r4／r5 所驗的條件）：
  -- 從未撤銷；簽發時與消耗時都已啟用；若已退役，退役時間晚於簽發與消耗。
  IF NOT EXISTS (SELECT 1 FROM "site_media_approval_keys" k WHERE k."keyId" = ev."keyId" AND k."revokedAt" IS NULL
                   AND k."activatedAt" <= ev."issuedAt" AND k."activatedAt" <= ev."consumedAt"
                   AND (k."retiredAt" IS NULL OR (k."retiredAt" > ev."issuedAt" AND k."retiredAt" > ev."consumedAt"))) THEN
    RAISE EXCEPTION 'rollback evidence key revoked or not valid at issue/consumption' USING ERRCODE = 'P0403';
  END IF;
  PERFORM site_media_entry_v7_deadline(b.expires_at);                                       -- T
  IF clock_timestamp() >= (p_approval->>'expiresAt')::timestamptz THEN
    RAISE EXCEPTION 'approval expired' USING ERRCODE = 'P0403';
  END IF;
  SELECT * INTO r FROM site_media_rollback(p_slot, p_source, p_expected_lock, p_expected_generation,
                                           p_approval, p_approval_id, v_copy, v_audit, b.subject);
  INSERT INTO "site_media_entry_executions" ("jti", "auditId", "operation", "slotKey", "consumedBy", "lockVersion", "publishGeneration")
  VALUES (p_claims->>'jti', v_audit, 'rollback', p_slot, session_user::text, r."lockVersion", r."publishGeneration");
  RETURN QUERY SELECT r."lockVersion", r."publishGeneration", v_audit;
END;
$$;

CREATE FUNCTION site_media_entry_v7_takedown(p_kid text, p_public_key text, p_claims jsonb,
  p_slot text, p_expected_lock int, p_reason text)
  RETURNS TABLE ("lockVersion" int, "publishGeneration" int, "auditId" text)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  b record;
  r record;
  v_audit text := 'ent_' || (p_claims->>'jti');
BEGIN
  -- 契約 §7-2（WEB-GPT 核准）：1..250 個 Unicode 字元（code point，PG length()＝TS [...s].length）、至少一個非空白、
  -- 完整參數 JSON 序列化 ≤ 1000 UTF-8 bytes；過長明確拒絕、不截斷。
  IF p_reason IS NULL OR length(p_reason) NOT BETWEEN 1 AND 250 OR p_reason !~ '[^[:space:]]' THEN
    RAISE EXCEPTION 'takedown reason must be 1..250 characters with non-space content' USING ERRCODE = 'P0422';
  END IF;
  IF octet_length(convert_to(jsonb_build_object('lock', p_expected_lock::text, 'reason', p_reason)::text, 'UTF8')) > 1000 THEN
    RAISE EXCEPTION 'takedown parameters exceed 1000 UTF-8 bytes' USING ERRCODE = 'P0422';
  END IF;
  SELECT * INTO b FROM site_media_entry_v7_begin('takedown', p_kid, p_public_key, p_claims, p_slot,
    jsonb_build_object('lock', p_expected_lock::text, 'reason', p_reason));
  PERFORM 1 FROM "site_media_slots" WHERE "slotKey" = p_slot FOR UPDATE;
  PERFORM 1 FROM "site_media_versions" v                                                   -- L9（Codex 審查 #1）
   WHERE v.id = (SELECT s."publishedVersionId" FROM "site_media_slots" s WHERE s."slotKey" = p_slot) FOR UPDATE;
  PERFORM site_media_entry_v7_deadline(b.expires_at);                                       -- T
  SELECT * INTO r FROM site_media_takedown(p_slot, p_expected_lock, v_audit, b.subject, p_reason);
  INSERT INTO "site_media_entry_executions" ("jti", "auditId", "operation", "slotKey", "consumedBy", "lockVersion", "publishGeneration")
  VALUES (p_claims->>'jti', v_audit, 'takedown', p_slot, session_user::text, r."lockVersion", r."publishGeneration");
  RETURN QUERY SELECT r."lockVersion", r."publishGeneration", v_audit;
END;
$$;

-- 回應遺失時查詢：只回呼叫角色自己消耗的 jti；不重送另一次發布。
-- IC-R02（WEB-GPT 裁定）：到期判定改用 H02 簽發紀錄（identity.entry_token_expiry_v1）為可信來源，不再收呼叫端 exp。
-- 狀態：
--   executed     本角色已成功執行（附結果）
--   in_progress  有交易正持有此 jti 的處理中標記（L0）——結果尚未確定，稍後再查，不得重送
--   not_consumed 已簽發給本角色的受眾、未執行、尚未到期（呼叫端可決定是否以同一權杖重試）
--   expired      已簽發給本角色的受眾、未執行、已到期（不會再成功）
--   unknown      查無本角色受眾的簽發紀錄（不存在，或屬另一入口角色）——角色之間互不可見
CREATE FUNCTION site_media_entry_status(p_jti text)
  RETURNS TABLE (state text, "operation" text, "slotKey" text, "auditId" text, "lockVersion" int, "publishGeneration" int)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  caller text := session_user::text;
  e record;
  v_exp timestamptz;
  free boolean;
BEGIN
  IF caller NOT IN ('yy_media_entry_publish', 'yy_media_entry_takedown') THEN
    RAISE EXCEPTION 'status not allowed for %', caller USING ERRCODE = 'P0403';
  END IF;
  SELECT x."operation", x."slotKey", x."auditId", x."lockVersion", x."publishGeneration" INTO e
    FROM "site_media_entry_executions" x WHERE x."jti" = p_jti AND x."consumedBy" = caller;
  IF FOUND THEN
    RETURN QUERY SELECT 'executed'::text, e."operation", e."slotKey", e."auditId", e."lockVersion", e."publishGeneration";
    RETURN;
  END IF;
  v_exp := identity.entry_token_expiry_v1(p_jti, CASE WHEN caller = 'yy_media_entry_publish'
                                                      THEN 'media-publish-service' ELSE 'media-takedown-service' END);
  IF v_exp IS NULL THEN
    RETURN QUERY SELECT 'unknown'::text, NULL::text, NULL::text, NULL::text, NULL::int, NULL::int;
    RETURN;
  END IF;
  -- 非阻塞探測處理中標記（session 級共享鎖，取到立刻放；不會擋住入口超過一瞬間）
  free := pg_try_advisory_lock_shared(7342, hashtext(p_jti));
  IF free THEN PERFORM pg_advisory_unlock_shared(7342, hashtext(p_jti)); END IF;
  IF NOT free THEN
    RETURN QUERY SELECT 'in_progress'::text, NULL::text, NULL::text, NULL::text, NULL::int, NULL::int;
    RETURN;
  END IF;
  -- 探測後再讀一次：探測與首讀之間剛提交的執行要回 executed
  SELECT x."operation", x."slotKey", x."auditId", x."lockVersion", x."publishGeneration" INTO e
    FROM "site_media_entry_executions" x WHERE x."jti" = p_jti AND x."consumedBy" = caller;
  IF FOUND THEN
    RETURN QUERY SELECT 'executed'::text, e."operation", e."slotKey", e."auditId", e."lockVersion", e."publishGeneration";
    RETURN;
  END IF;
  RETURN QUERY SELECT CASE WHEN clock_timestamp() >= v_exp THEN 'expired' ELSE 'not_consumed' END,
                      NULL::text, NULL::text, NULL::text, NULL::int, NULL::int;
END;
$$;

-- ═══════════════════════════ 3b. C：回退歷史完整讀取契約（唯讀）══════════════════════════════
-- r6 site_media_read_rollback_evidence 不足以完整重驗：缺版本完整內容（無法重算 contentHash）、素材位元組數、
-- 核定消耗時間與事件識別。本函式沿用 r6 完全相同的證據連結條件（一致的歷史證據政策），每列一個合法發布事件，
-- 供發布入口在交易外逐筆重驗（內容雜湊、位元組數、簽章、簽發／消耗時的鑰匙效期、消耗時間窗）。r6 不修改。
CREATE FUNCTION site_media_read_rollback_history_v7(p_slot text, p_source text)
RETURNS TABLE ("versionId" text, "slotKey" text, revision int, "contractVersion" text, alt text, metadata jsonb,
               "contentHash" text, "rollbackSourceVersionId" text,
               "assetId" text, "assetHash" text, "storageKey" text, "fileHash" text, "mimeType" text, "byteSize" int,
               provenance "MediaProvenance",
               "auditId" text, "eventAction" text, "eventAt" timestamptz, "eventSourceVersionId" text,
               "approvalId" text, "approval" jsonb, "approvalConsumedAt" timestamptz,
               "keyId" text, "publicKey" text, "keyActivatedAt" timestamptz, "keyRetiredAt" timestamptz,
               "keyRevokedAt" timestamptz, "lockVersion" int, "publishGeneration" int)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT src.id, src."slotKey", src.revision, src."contractVersion", src.alt, src.metadata,
         src."contentHash", src."rollbackSourceVersionId",
         a.id, src."assetHash", a."storageKey", a."fileHash", a."mimeType", a."byteSize", a.provenance,
         au.id, au.action, au."createdAt" AT TIME ZONE 'UTC', au."sourceVersionId",
         ap.id,
         jsonb_build_object('action', ap.action, 'slotKey', ap."slotKey", 'targetVersionId', ap."targetVersionId",
           'contentHash', ap."contentHash", 'generation', ap.generation, 'environment', ap.environment,
           'keyId', ap."keyId", 'nonce', ap.nonce, 'approver', ap.approver, 'decisionRef', ap."decisionRef",
           'issuedAt', to_char(ap."issuedAt", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
           'expiresAt', to_char(ap."expiresAt", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
           'signature', ap.signature),
         ap."consumedAt" AT TIME ZONE 'UTC',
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
ALTER FUNCTION site_media_read_rollback_history_v7(text, text) OWNER TO yy_media_publisher;
REVOKE ALL ON FUNCTION site_media_read_rollback_history_v7(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION site_media_read_rollback_history_v7(text, text) TO yy_media_entry_publish;

-- ═══════════════════════════ 4. 擁有權與權限 ═══════════════════════════════════
ALTER TABLE "site_media_entry_executions" OWNER TO yy_owner;
ALTER FUNCTION site_media_entry_v7_begin(text, text, text, jsonb, text, jsonb) OWNER TO yy_media_publisher;
ALTER FUNCTION site_media_entry_v7_publish(text, text, jsonb, text, text, int, int, jsonb, text) OWNER TO yy_media_publisher;
ALTER FUNCTION site_media_entry_v7_rollback(text, text, jsonb, text, text, int, int, jsonb, text, text) OWNER TO yy_media_publisher;
ALTER FUNCTION site_media_entry_v7_takedown(text, text, jsonb, text, int, text) OWNER TO yy_media_publisher;
ALTER FUNCTION site_media_entry_status(text) OWNER TO yy_media_publisher;
REVOKE ALL ON FUNCTION site_media_entry_v7_begin(text, text, text, jsonb, text, jsonb),
  site_media_entry_v7_deadline(timestamptz), site_media_entry_v7_lock_keys(text[]), site_media_entry_v7_key_live(text),
  site_media_entry_v7_publish(text, text, jsonb, text, text, int, int, jsonb, text),
  site_media_entry_v7_rollback(text, text, jsonb, text, text, int, int, jsonb, text, text),
  site_media_entry_v7_takedown(text, text, jsonb, text, int, text), site_media_entry_status(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION site_media_entry_v7_deadline(timestamptz), site_media_entry_v7_lock_keys(text[]),
  site_media_entry_v7_key_live(text) TO yy_media_publisher;

REVOKE ALL ON "site_media_entry_executions" FROM PUBLIC;
GRANT SELECT, INSERT ON "site_media_entry_executions" TO yy_media_publisher;

GRANT EXECUTE ON FUNCTION site_media_entry_v7_publish(text, text, jsonb, text, text, int, int, jsonb, text),
  site_media_entry_v7_rollback(text, text, jsonb, text, text, int, int, jsonb, text, text) TO yy_media_entry_publish;
GRANT EXECUTE ON FUNCTION site_media_entry_v7_takedown(text, text, jsonb, text, int, text) TO yy_media_entry_takedown;
GRANT EXECUTE ON FUNCTION site_media_entry_status(text) TO yy_media_entry_publish, yy_media_entry_takedown;

-- S3：收回舊入口（獨立 consume 與 r4 業務函式不可再被入口角色單獨呼叫）
REVOKE EXECUTE ON FUNCTION site_media_consume_entry_token(jsonb) FROM yy_media_entry_publish, yy_media_entry_takedown;
REVOKE EXECUTE ON FUNCTION site_media_publish(text, text, int, int, jsonb, text, text, text),
  site_media_rollback(text, text, int, int, jsonb, text, text, text, text) FROM yy_media_entry_publish;
REVOKE EXECUTE ON FUNCTION site_media_takedown(text, int, text, text, text) FROM yy_media_entry_takedown;

-- ═══════════════════════════ 5. 安裝時自我檢查（以實際 NOINHERIT 入口角色斷言）═══════════════════
DO $$
DECLARE
  entry_pub constant text[] := ARRAY['site_media_entry_v7_publish(text,text,jsonb,text,text,integer,integer,jsonb,text)',
                                     'site_media_entry_v7_rollback(text,text,jsonb,text,text,integer,integer,jsonb,text,text)'];
  entry_td constant text := 'site_media_entry_v7_takedown(text,text,jsonb,text,integer,text)';
  internal constant text[] := ARRAY['site_media_entry_v7_begin(text,text,text,jsonb,text,jsonb)',
                                    'site_media_entry_v7_deadline(timestamptz)', 'site_media_entry_v7_lock_keys(text[])',
                                    'site_media_entry_v7_key_live(text)'];
  legacy constant text[] := ARRAY['site_media_consume_entry_token(jsonb)',
                                  'site_media_publish(text,text,integer,integer,jsonb,text,text,text)',
                                  'site_media_rollback(text,text,integer,integer,jsonb,text,text,text,text)',
                                  'site_media_takedown(text,integer,text,text,text)'];
  f text;
  r text;
  p record;
BEGIN
  FOREACH r IN ARRAY ARRAY['yy_media_entry_publish', 'yy_media_entry_takedown'] LOOP
    SELECT rolinherit, rolcanlogin INTO p FROM pg_roles WHERE rolname = r;
    IF p.rolinherit OR NOT p.rolcanlogin THEN
      RAISE EXCEPTION 'r7 self-check: % must be LOGIN NOINHERIT', r;
    END IF;
  END LOOP;
  FOREACH f IN ARRAY entry_pub || entry_td || ARRAY['site_media_entry_status(text)'] || internal[1:1] LOOP
    SELECT pr.prosecdef, pg_get_userbyid(pr.proowner) AS owner, pr.proconfig INTO p FROM pg_proc pr WHERE pr.oid = f::regprocedure;
    IF NOT p.prosecdef OR p.owner <> 'yy_media_publisher'
       OR NOT ('search_path=pg_catalog, public, pg_temp' = ANY (p.proconfig)) THEN
      RAISE EXCEPTION 'r7 self-check: % must be SECURITY DEFINER, owned by yy_media_publisher, fixed search_path', f;
    END IF;
  END LOOP;
  FOREACH f IN ARRAY entry_pub LOOP
    IF NOT has_function_privilege('yy_media_entry_publish', f, 'EXECUTE') OR has_function_privilege('yy_media_entry_takedown', f, 'EXECUTE') THEN
      RAISE EXCEPTION 'r7 self-check: privilege on % wrong', f;
    END IF;
  END LOOP;
  IF NOT has_function_privilege('yy_media_entry_takedown', entry_td, 'EXECUTE') OR has_function_privilege('yy_media_entry_publish', entry_td, 'EXECUTE') THEN
    RAISE EXCEPTION 'r7 self-check: privilege on % wrong', entry_td;
  END IF;
  FOREACH f IN ARRAY entry_pub || entry_td || internal || legacy || ARRAY['site_media_entry_status(text)'] LOOP
    IF has_function_privilege('yy_app', f, 'EXECUTE') THEN
      RAISE EXCEPTION 'r7 self-check: yy_app must not execute %', f;
    END IF;
  END LOOP;
  FOREACH f IN ARRAY internal || legacy LOOP
    FOREACH r IN ARRAY ARRAY['yy_media_entry_publish', 'yy_media_entry_takedown'] LOOP
      IF has_function_privilege(r, f, 'EXECUTE') THEN
        RAISE EXCEPTION 'r7 self-check: % must not execute % (old/internal entry)', r, f;
      END IF;
    END LOOP;
  END LOOP;
  -- C：歷史讀取契約——唯讀（STABLE）、SECURITY DEFINER、只授權發布入口
  SELECT pr.prosecdef, pr.provolatile, pg_get_userbyid(pr.proowner) AS owner, pr.proconfig INTO p
    FROM pg_proc pr WHERE pr.oid = 'site_media_read_rollback_history_v7(text,text)'::regprocedure;
  IF NOT p.prosecdef OR p.provolatile <> 's' OR p.owner <> 'yy_media_publisher'
     OR NOT ('search_path=pg_catalog, public, pg_temp' = ANY (p.proconfig))
     OR NOT has_function_privilege('yy_media_entry_publish', 'site_media_read_rollback_history_v7(text,text)', 'EXECUTE')
     OR has_function_privilege('yy_media_entry_takedown', 'site_media_read_rollback_history_v7(text,text)', 'EXECUTE')
     OR has_function_privilege('yy_app', 'site_media_read_rollback_history_v7(text,text)', 'EXECUTE')
     OR EXISTS (SELECT 1 FROM pg_proc pr, aclexplode(coalesce(pr.proacl, acldefault('f', pr.proowner))) x
                 WHERE pr.oid = 'site_media_read_rollback_history_v7(text,text)'::regprocedure AND x.grantee = 0) THEN
    RAISE EXCEPTION 'r7 self-check: site_media_read_rollback_history_v7 must be STABLE SECURITY DEFINER, publisher-owned, publish-entry only';
  END IF;
  FOREACH r IN ARRAY ARRAY['yy_media_entry_publish', 'yy_media_entry_takedown', 'yy_app'] LOOP
    IF has_table_privilege(r, 'site_media_entry_executions', 'SELECT') OR has_table_privilege(r, 'site_media_entry_executions', 'INSERT') THEN
      RAISE EXCEPTION 'r7 self-check: % must not access site_media_entry_executions directly', r;
    END IF;
  END LOOP;
END;
$$;
