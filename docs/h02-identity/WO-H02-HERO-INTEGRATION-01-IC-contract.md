# WO-H02-HERO-INTEGRATION-01 · I-C　鎖序與欄位映射契約（實作前契約）

- 依據：GPT #56 留言 7736078982（I-B PASS、I-A 條件 PASS、GO I-C／I-D）：「I-C 先提交鎖序與欄位映射契約，再實作」。
- 基線：整合分支 `feat/wo-h02-hero-integration-01` HEAD `9b975d5`（main `930473b` 未動）。
- 性質：**契約草案**，只描述 I-C 接合層要怎麼做；本提交不含 SQL／程式實作，不改任何凍結檔（h02-b..i、r4..r6）。
- 未做：推送、PR、正式 DB、migration、部署。DB 仍**不**自行驗 Ed25519（簽章由獨立入口程式驗，DB 驗「簽發紀錄＋狀態」）。

## 0. 名詞與新檔

| 名稱 | 位置 | 擁有者 | 說明 |
|---|---|---|---|
| `identity.entry_token_check_v1(...)` | 新檔 `apps/backend/prisma/staff-identity/h02-j.sql` | `yy_identity_owner` | H02 側唯一跨 schema 介面：加鎖、核對完整簽發紀錄與身分狀態，回傳最小欄位。 |
| `site_media_entry_v7_publish／_rollback／_takedown` | 新檔 `apps/backend/prisma/site-media/r7-h02.sql` | `yy_media_publisher` | 新入口：同一交易「核對權杖→消耗 jti→業務→唯一稽核」。 |
| `site_media_entry_executions` | 同上 | — | jti ↔ 業務稽核一對一（jti PK、auditId UNIQUE）。 |
| `site_media_entry_status(jti, exp DEFAULT NULL)` | 同上 | `yy_media_publisher` | 回應遺失時查詢狀態，不重送另一次發布。 |

安裝順序：H02 鏈 b→…→i，Hero 鏈 r4→r5→r6，再 **j**（要授權給 Hero 的 `yy_media_publisher`，角色須已存在），最後 **r7**（依賴 j）。j／r7 一旦核定即加入凍結雜湊。

## 1. 全域鎖序（跨 schema，所有寫入者共同遵守）

一律 **READ COMMITTED**（非此即拒，P0403），入口 `SET LOCAL lock_timeout = '3s'`、`statement_timeout = '5s'`（有界等待；逾時 55P03／57014 → 整筆回滾，權杖未消耗）。

| 順序 | 物件 | 入口（讀方）取的鎖 | 對立寫入者取的鎖 | 理由 |
|---|---|---|---|---|
| L1 | `identity.token_signing_key`（kid 列） | FOR SHARE | 撤銷／退役：該列 UPDATE（排他） | H02 簽發鑰匙的**共享／排他撤銷鎖**；沿用 h02-g 既有順序「key（葉）→ staff → …」。 |
| L2 | `identity.staff`（sub 對應列） | FOR SHARE | 停權、角色撤銷、passkey 撤銷：員工列排他（h02-d 全域序「員工列→名下列」） | 讓「撤銷先」或「入口先」二擇一序列化。 |
| L3 | `identity.staff_credential`（session 綁定的那把＋授權單確認用的那把） | FOR SHARE | 撤銷 passkey：UPDATE（先持員工排他） | h02-c.sql:112–115 名下列順序「enrollment → **credential → session → staff_role** → step_up_grant」。 |
| L4 | `identity.staff_session`（session_hash 列） | FOR SHARE | 登出／停權串聯撤銷：UPDATE | |
| L5 | `identity.staff_role`（該員工有效列） | FOR SHARE | `staff_role_revoke`：FOR UPDATE（先持員工排他） | 與 h02-e authorize 核心一致。 |
| L6 | `identity.step_up_grant` → `identity.service_token`（jti 列） | FOR SHARE | 無（grant 已消耗不可變；token append-only） | 只讀，確保列存在且不可變。 |

（修訂：初稿把 session 排在 credential 之前，與 h02-c 定義的名下列順序相反；已改正為上表。service_token 本身 append-only，可在取鎖前先讀以得知 staff／session，不構成舊快照風險。）
| L7 | `site_media_entry_token_uses`（jti） | INSERT（PK 唯一索引等待） | 同 jti 的並行重放 | 重放者在此等前者提交，之後拿到 unique_violation → P0403。 |
| L8 | `site_media_slots`（slotKey） | FOR UPDATE | 其他發布／回退／撤下 | 沿用 r4。 |
| L9 | `site_media_versions` → `media_assets` | FOR UPDATE → FOR SHARE | 同上 | 沿用 r4。 |
| L10 | 核定鑰匙 advisory `(7340, hashtext(keyId))` | **共享**；新核定鑰匙與（回退時）歷史證據鑰匙**依 keyId 排序**後逐一取 | `site_media_set_key_status`：同鍵排他 | R6-F03：新／歷史核定共用同一把撤銷鎖。 |
| T | **鎖後時間點** | 全部鎖到手後 `now_real := clock_timestamp()` | — | 所有時效（權杖 exp、session、核定 exp）以 `now_real` 判斷，不用 `now()`（交易起點）。 |

不變式：
- identity（L1–L6）一律在 public（L7–L10）之前；H02 寫入者從不碰 public，Hero 寫入者從不碰 identity → 跨 schema 不可能成環。
- 同一 schema 內沿用既有順序，不新增反向取鎖。advisory 共享鎖彼此不衝突，排他方每次只持一把，排序只為確定性。
- 每一個鎖取得後，該列以「取鎖那句回傳的最新已提交版本」為準（READ COMMITTED 下 FOR SHARE/UPDATE 會重讀最新版本），**禁止使用取鎖前讀到的舊值**。

撤銷雙向競態（I-D 必測）：
1. 撤銷先提交 → 入口在 L1/L2/L3/L4/L5 讀到撤銷後狀態 → 拒絕（P0403），jti 未消耗。
2. 入口先取得共享鎖 → 撤銷方等待入口提交 → 撤銷生效於下一筆；已完成的那一次發布是撤銷前合法完成，稽核可對應。

## 2. 欄位映射（權杖 claim ↔ H02 簽發紀錄 ↔ r6/r7 消耗紀錄）

| claim | H02 `identity.service_token` / 狀態 | r7 核對（在 `entry_token_check_v1` 內、鎖後） | `site_media_entry_token_uses` 欄位 |
|---|---|---|---|
| header `kid` | `service_token.kid` → `token_signing_key` | 相等；`revoked_at IS NULL`；`activated_at ≤ issued_at`；`retired_at IS NULL OR retired_at > issued_at`；入口傳入的公鑰 = `public_key`（證明入口程式用的是 DB 單一來源公鑰） | （不存；由 jti 可查） |
| `jti` | PK（32 位十六進位） | 必須存在**完整簽發紀錄**；沒有合法簽發紀錄 → P0403 | `jti` |
| `iss` | 常數 `h02-identity` | 相等 | `issuer` |
| `aud` | `service_token.aud` | 相等，且與登入角色一致（`yy_media_entry_publish`↔`media-publish-service`；`_takedown`↔`media-takedown-service`） | `audience` |
| `op` | `service_token.op` | 相等，且等於**實際呼叫的入口函式**（publish／rollback／takedown） | `operation` |
| `env` | `service_token.env` | = `identity.deployment_env()` = `site_media_settings.environment` | `environment` |
| `sub` | `'user:' ‖ service_token.staff_id` | 相等；業務 actor 由 DB 以此值填入，不接受呼叫端另給 | `subject` |
| `sid` | `sha256('yy-h02-sid/v1\n' ‖ service_token.session_hash)` | DB 重算後相等；session 未撤銷、未過絕對期限、未閒置逾時（30 分）、credential 未撤銷 | `sessionHash`（存 sid，不存原 session 雜湊） |
| `req` | `service_token.req` | DB 以**實際業務參數**重算 `identity.service_request_digest_v1(op, target, params)`（§3），與紀錄、claim 三者相等 | `requestDigest` |
| `iat` | `service_token.issued_at` | 相等（秒） | — |
| `exp` | `service_token.expires_at` | 相等；`exp − iat = 60`；**鎖後** `now_real < exp`，無寬限（取代 r6 的 +30 秒） | `expiresAt` |
| `authAt` | grant／step-up 時間 | ≤ iat；`now_real − authAt ≤ 600` | — |
| （權限） | `identity.op_permission('content.hero.'‖op)` | 該員工仍持有對應有效角色（L4） | — |
| （安全世代） | `identity.staff_security_epoch(staff)` | `epoch ≤ grant.created_at`（簽發後若有停權／撤角色／撤 passkey，一律失效） | — |
| （員工） | `staff.status` | `active` | — |

入口程式（DB 外）先做：JWS 規範 JSON 逐位元組比對、Ed25519 驗章（公鑰來自 DB）、`verifyServiceToken` 既有嚴格檢查（I-A）。DB 內再做上表全部核對——**任何一層不過都拒絕**。

## 3. 業務參數正規化（req 重算來源）

`target` 一律 = slotKey。params 只放實際業務參數（字串化，鍵排序由 `service_request_digest_v1` 處理）：

| op | params（p.*） | 對應 r4 函式參數 |
|---|---|---|
| publish | `version`, `lock`, `generation`, `approval` | p_version, p_expected_lock, p_expected_generation, p_approval_id |
| rollback | `source`, `lock`, `generation`, `approval` | p_source, p_expected_lock, p_expected_generation, p_approval_id |
| takedown | `lock`, `reason` | p_expected_lock, p_reason |

- H02 確認頁（I-A confirm-page）讀回同一組 p.* 顯示給本人確認；意圖、授權單、權杖、入口四處用同一組值，任何一個值被改 → req 不等 → P0403。
- `p_audit_id`、`p_copy_id` 由 DB 以 jti 衍生（`aud_` ‖ 前 24 碼等），不讓呼叫端自選 → 同一 jti 只可能產生一筆稽核。

## 4. 單一交易流程（r7 入口）

1. 守門：READ COMMITTED、`session_user` ∈ 入口角色、op 與角色相符、lock/statement timeout。
2. `identity.entry_token_check_v1`：L1→L6 取鎖並核對 §2（失敗 P0403）。
3. INSERT `site_media_entry_token_uses`（L7；重放 P0403）。
4. L8→L10 取 Hero 鎖；回退時另取歷史證據核定鑰匙共享鎖，並**完整重驗歷史證據**：鑰匙未撤銷、歷史核定 issuedAt 落在鑰匙有效期內、內容雜湊相符。
5. 鎖後 `now_real` 重判所有時效（權杖 exp、核定 expiresAt）。
6. 呼叫既有 r4/r5 業務函式（擁有者同為 `yy_media_publisher`，鎖可重入不再等待）。
7. INSERT `site_media_entry_executions(jti, auditId UNIQUE, op, slot, lockVersion, publishGeneration)`。
8. 任一步失敗 → 整筆回滾（jti 未消耗、無業務變更、無稽核）。

回應遺失：入口程式不得用同一請求重打另一個權杖；改呼叫 `site_media_entry_status(jti, exp)`（只回自己角色消耗的 jti；帶權杖 exp 才能判定 `expired`，不帶時相容回 `not_consumed`——e29f748，Codex 審查 #5）：`executed`（含結果）／`not_consumed`（權杖未過期可原樣重試同一 jti）／`expired`。

## 5. 權限（最小跨 schema；處理 S5 NOINHERIT）

- `GRANT USAGE ON SCHEMA identity TO yy_media_publisher`；`GRANT EXECUTE ON FUNCTION identity.entry_token_check_v1(...) TO yy_media_publisher`（**直接授權**，不靠角色成員繼承）。
- 入口角色 `yy_media_entry_publish`／`_takedown` 只直接得到 r7 對應入口與 status 函式的 EXECUTE。
- **收回**舊入口：`REVOKE EXECUTE ON site_media_consume_entry_token(jsonb)`、`site_media_publish/rollback/takedown` FROM 兩個入口角色（獨立 consume 與舊業務入口皆不可再單獨呼叫）。
- `yy_app` 對 j／r7 新物件零權限；PUBLIC 零權限。安裝時自我檢查（照 r6 §6 樣式）以 `has_function_privilege(<實際 NOINHERIT 登入角色>, …)` 斷言。

## 6. I-D 驗收清單（對應 GPT 列舉）

真跨程序／角色／DB／Prisma／HTTP／WebAuthn；PG18／16 同一拋棄式 DB 裝兩鏈：
撤銷雙向競態（鑰匙、員工停權、角色、passkey、session 登出）、TTL 邊界（exp−1s 過／exp 拒，鎖等待跨過 exp 拒）、並行重放（N 連線同 jti 恰 1 成功）、無合法簽發紀錄、偽簽章、素材篡改（fileHash 不符）、req 任一參數竄改、aud/op 錯配、舊入口 EXECUTE 已收回、NOINHERIT 實際權限、回應遺失查詢、全部失敗零副作用。另維持 I-QA01～14、C 段圖像解碼守門、loopback 安全閥；CI 補強依留言（frozen install、精確計數＋pipefail、ubuntu-24.04、AST／全後端 typecheck／凍結檢查）。

## 7. 未決／需確認

1. `p_audit_id`：r4 `site_media_audit.id` 為 TEXT PK、無格式 CHECK，衍生值 `ent_` ‖ jti 即可唯一（已核對 r4.sql:169–185）。
2. **takedown `reason` 長度衝突（已核對）**：r4 允許 reason ≤500 字元，但 H02 `op_intent.params` 限 `octet_length ≤ 1000` 位元組（h02-f.sql:93），中文 500 字 ≈1500 位元組會被拒。建議：入口把 takedown 理由上限定為 **250 字元**（中文 ≤750 位元組＋其他參數仍 <1000），讓本人在 H02 確認頁看得到理由原文；不採用只放雜湊（本人無法核對）。需 GPT 確認。
3. `site_media_read_*` 唯讀函式保留給入口程式（驗核定章用），不收回。

## 8. 實作狀態（本機，未推送）

| 項目 | 檔案 | 狀態 |
|---|---|---|
| H02 側核對函式 | `apps/backend/prisma/staff-identity/h02-j.sql` | 候選；安裝時自我檢查（SECURITY DEFINER／擁有者／直接授權 yy_media_publisher／入口角色與 yy_app 無權） |
| Hero 側 v7 入口 | `apps/backend/prisma/site-media/r7-h02.sql` | 候選；收回舊入口 EXECUTE；安裝時以實際 NOINHERIT 入口角色斷言權限 |
| 預檢 | `apps/backend/prisma/site-media/r7-check.mjs` | PGlite 單連線 **37/37**（安裝、權限矩陣、早期拒絕、NULL 業務參數、真簽發→發布、重放、req／公鑰／sub 竄改、撤鑰、回退＋歷史證據、撤下分權、停權失效） |
| CI | `.github/workflows/h02-hero-int-db.yml` | 接入 r7 預檢（精確 37/37）；ubuntu-24.04；Hero install frozen；r4 65／r4-pg 48／vitest 192／r5 74／r6 85 精確計數 |

**預檢不是驗收**：PGlite 單連線無法做跨程序鎖競態、真 HTTP、WebAuthn、Prisma、PG18／16 矩陣、TTL 跨越鎖等待；這些屬 I-D。
安裝陷阱（已處理）：同一連線先裝 H02 鏈會殘留 `search_path = identity, pg_catalog`，之後 Hero 物件會被建到 pg_catalog（權限錯誤）；r7 自行 `SET search_path = public, pg_catalog`，I-D 的同庫安裝器需在換鏈前 `RESET search_path` 或用不同連線。
審查修正（a6e85bc）：①v7 業務參數一律必填（NULL 會被 jsonb_strip_nulls 從 req 拿掉、且 r4 的 lockVersion <> NULL 不攔）；②h02-j 回傳 valid_until＝least(權杖 exp, session 絕對期限, 閒置期限, authAt+600)，Hero 鎖後以實際時間重判。
尚未做的 CI 補強：同一拋棄式 DB 裝兩鏈的 PG18／16 矩陣；全後端 typecheck；j／r7 核定後的雜湊釘選。
