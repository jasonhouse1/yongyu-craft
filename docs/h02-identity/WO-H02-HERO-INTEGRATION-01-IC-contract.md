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
| `identity.entry_token_expiry_v1(jti, aud)` | `h02-j.sql` | `yy_identity_owner` | IC-R02：狀態查詢的可信到期來源（只回該受眾的簽發 expires_at；其他 jti 無列）。 |
| `site_media_entry_status(jti)` | `r7-h02.sql` | `yy_media_publisher` | 回應遺失時查詢狀態（§4），不重送另一次發布。舊 `(jti, exp)` 簽名已移除（IC-R02）。 |

安裝順序（IC-R04 修訂）：H02 鏈 **b→c→d→e→f→g→i→k**（h02-k 候選：單調安全世代、最後持有者保護、鎖後重驗；以 `yy_identity_owner` 安裝），Hero 鏈 r4→r5→r6，再 **j**（要授權給 Hero 的 `yy_media_publisher`，角色須已存在；依賴 k 的 `grant_gen_stale`），最後 **r7**（依賴 j）。
凍結：WEB-GPT 12/16 裁定——j／k／r7 先**登錄候選 SHA-256 與 HEAD**，正式凍結待 I-Z 主審一次進行。

## 1. 全域鎖序（跨 schema，所有寫入者共同遵守）

一律 **READ COMMITTED**（非此即拒，P0403），入口 `SET LOCAL lock_timeout = '3s'`、`statement_timeout` 必須 1ms..5s（否則 P0403；有界等待；逾時 55P03／57014 → 整筆回滾，權杖未消耗）。

**每筆入口交易只處理一次業務操作**（Codex #4／WEB-GPT 裁定）：同交易第二次呼叫任何 v7 入口 → P0403 `one entry operation per transaction`（以交易級 advisory 共享鎖 `(7343,1)` 標記，呼叫端無法提前釋放）。交易保持短小：入口程式不得在交易中等待使用者操作或外部網路請求；先在交易外完成驗章、讀核定、讀素材。
**L0**：`v7_begin` 一開始取 `(7342, hashtext(jti))` 交易級排他 advisory 鎖作為「處理中」標記（只有同 jti 重放會等它）；狀態查詢以非阻塞探測回報 `in_progress`。
**有界重試**（入口程式）：55P03／57014／40001／40P01 → 先查 `site_media_entry_status(jti)`；`not_consumed` 才可用**同一權杖**再試，最多 2 次、間隔 200ms～1s 隨機退避；`in_progress` 等待後再查；`executed` 取結果回應；`expired`／`unknown` 停止並回報（重新走 H02 確認）。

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
| `authAt` | `step_up_grant.created_at`（秒，簽發時寫入） | **= floor(grant.created_at)**（IC-R01，`auth_at_mismatch`）；≤ iat；`now_real − authAt ≤ 600` | — |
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

回應遺失：入口程式不得用同一請求重打另一個權杖；改呼叫 `site_media_entry_status(jti)`。到期以 H02 簽發紀錄為準（`identity.entry_token_expiry_v1`，IC-R02），不收呼叫端 exp：

| state | 意義 | 入口程式動作 |
|---|---|---|
| `executed` | 本角色已成功執行（附 operation／slotKey／auditId／lockVersion／publishGeneration） | 回傳結果 |
| `in_progress` | 有交易正持有此 jti 的 L0 標記，結果未定 | 稍後再查，不得重送 |
| `not_consumed` | 已簽發給本角色受眾、未執行、未到期 | 可用同一權杖有界重試（§1） |
| `expired` | 已簽發給本角色受眾、未執行、已到期 | 停止；需重新確認 |
| `unknown` | 查無本角色受眾的簽發紀錄（不存在或屬另一入口角色） | 停止並告警 |

資料隔離：執行結果只回 `consumedBy = session_user` 的列；簽發紀錄只按本角色受眾查；不回任何員工、session、target、req 資料。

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
2. **takedown `reason`（WEB-GPT 12/16 正式核准）**：1..250 個 Unicode 字元（code point：PG `length()`＝TS `[...s].length`，前後端同一算法）、至少一個非空白字元、完整參數 JSON（`{"lock","reason"}`）≤ 1000 UTF-8 bytes（與 h02-f `octet_length(params::text)` 同算法）；過長明確拒絕（P0422）、不截斷；H02 確認頁顯示理由原文；稽核不含秘密或不必要個資；r4 不變。邊界測試：r7-check IC-23（251 字）、IC-25（全空白）、IC-26（250 Emoji 超位元組）、IC-27（249 中文＋換行通過守門）。
3. `site_media_read_*` 唯讀函式保留給入口程式（驗核定章用），不收回。

## 8. 實作狀態（本機，未推送）

| 項目 | 檔案 | 狀態 |
|---|---|---|
| H02 側核對函式 | `apps/backend/prisma/staff-identity/h02-j.sql` | 候選；安裝時自我檢查（SECURITY DEFINER／擁有者／直接授權 yy_media_publisher／入口角色與 yy_app 無權） |
| Hero 側 v7 入口 | `apps/backend/prisma/site-media/r7-h02.sql` | 候選；收回舊入口 EXECUTE；安裝時以實際 NOINHERIT 入口角色斷言權限 |
| 預檢 | `apps/backend/prisma/site-media/r7-check.mjs` | PGlite 單連線 **40/40**（安裝、權限矩陣、早期拒絕、NULL 業務參數、理由字元／位元組守門、真簽發→發布、重放、req／公鑰／sub 竄改、撤鑰、回退＋歷史證據、撤下分權、停權失效、狀態 unknown 隔離） |
| 同庫驗收 | `apps/backend/prisma/site-media/id-int-pg-acceptance.mjs` | 真 PG18／16 **24 項**（ID-00..31）：含 Codex #1 鎖後重驗（ID-28）、#4 單交易單操作（ID-29）與並行無死結（ID-30）、IC-R01 authAt（ID-31）、IC-R02 狀態（ID-14 in_progress、ID-25） |
| CI | `.github/workflows/h02-hero-int-db.yml` | r7 預檢精確 40/40、I-D 精確 24/24；ubuntu-24.04；Hero install frozen；r4 65／r4-pg 48／vitest 192／r5 74／r6 85 精確計數 |

Codex 獨立審查六項（WEB-GPT 12/16 裁定後）：#2／#3／#5 PASS（ID-26／27／24）；#6 狀態查詢已改可信來源（IC-R02）；#1 補真 PG 回歸 ID-28；#4 改為「每筆入口交易只處理一次業務操作」＋有界重試＋ID-29／30 回歸（不再以 PG 自動回滾作結案依據）。

**預檢不是驗收**：PGlite 單連線無法做跨程序鎖競態、真 HTTP、WebAuthn、Prisma、PG18／16 矩陣、TTL 跨越鎖等待；這些屬 I-D。
安裝陷阱（已處理）：同一連線先裝 H02 鏈會殘留 `search_path = identity, pg_catalog`，之後 Hero 物件會被建到 pg_catalog（權限錯誤）；r7 自行 `SET search_path = public, pg_catalog`，I-D 的同庫安裝器需在換鏈前 `RESET search_path` 或用不同連線。
審查修正（a6e85bc）：①v7 業務參數一律必填（NULL 會被 jsonb_strip_nulls 從 req 拿掉、且 r4 的 lockVersion <> NULL 不攔）；②h02-j 回傳 valid_until＝least(權杖 exp, session 絕對期限, 閒置期限, authAt+600)，Hero 鎖後以實際時間重判。
尚未做的 CI 補強：同一拋棄式 DB 裝兩鏈的 PG18／16 矩陣；全後端 typecheck；j／r7 核定後的雜湊釘選。

## 9. 候選 SQL 雜湊登錄（WEB-GPT 12/16 裁定 A：登錄、暫不凍結）

基準 HEAD `8e79491b587192dda418ae44c383d9b468b9e3d7`（CI run 49813408574 六 job 全綠：r7 預檢 40/40、同庫 I-D 24/24 PG18／16）。
雜湊以 `git show <HEAD>:<path> | sha256sum`（LF 原文）計算。正式凍結於 I-Z 主審一次進行；之後若再修改，重新登錄並註明原因。

| 檔案 | SHA-256 | 狀態 |
|---|---|---|
| `apps/backend/prisma/staff-identity/h02-j.sql` | `77505540e7a9c1b8893f8e357d1a4ca31096becad03ed6d0478b3e073a87adf0` | 候選 |
| `apps/backend/prisma/staff-identity/h02-k.sql` | `51add243d34fcb7ac47db31f0468ee058858711ae9345ac9530aa23fd80f5da0` | 候選 |
| `apps/backend/prisma/site-media/r7-h02.sql` | ~~`db6d2e307d6b91ed200749da56b9abd86e6bfa4dd749369dbd70753e4279f0f7`~~ → `f1cd07a6cb5ad901fc2c90350a026899497dde1befb172fb8fdfcac306a38ba0` | 候選（重新登錄） |

**重新登錄（2026-12-17）**：r7-h02 於 `b0d7a2f`（C 段，§12）修改——新增 `site_media_read_rollback_history_v7`、`v7_rollback` 歷史鑰匙改為簽發與消耗時皆須有效；CI run 49842315761 六 job 全綠（r7 預檢 43/43）。h02-j／h02-k 自 8e79491 起未變動，雜湊不變。三檔仍為候選，**未凍結**，正式凍結待 I-Z 主審。

## 10. I-C3 獨立入口程式（`apps/backend/src/entry-programs/hero/`）

| 程式 | 登入（獨立憑證） | 可執行 | 流程（交易外先驗 → 交易內只有一句 v7） |
|---|---|---|---|
| `publish-entry.ts` `HeroPublishEntry` | 只用 `yy_media_entry_publish`（啟動時 `assertEntryLogin`：session_user＝current_user＝該角色、NOINHERIT、READ COMMITTED，否則拒絕啟動） | publish、rollback | 讀候選／歷史證據 → 以實際參數重算 req 驗 H02 權杖（公鑰：`identity.token_public_keys()`，keyread 登入注入）→ 素材完整性（私有庫 SHA-256＝fileHash＝assetHash、storageKey、位元組數、provenance verified；發布另重算內容雜湊）→ 核定章（新核定現在有效；回退歷史證據**每一筆**以簽發當時有效且未撤銷的鑰匙驗章）→ 單一交易 |
| `takedown-entry.ts` `HeroTakedownEntry` | 只用 `yy_media_entry_takedown` | takedown | 理由守門（§7-2，同算法）→ 以實際參數（lock＋理由原文）重算 req 驗權杖 → 單一交易 |

- 共用 `entry-common.ts`：`runEntryTransaction`（BEGIN READ COMMITTED → `SET LOCAL statement_timeout = 5000` → v7 → COMMIT；確定性拒絕 P0403／P0409／P0422 不重試；55P03／57014／40001／40P01／連線中斷先查 `site_media_entry_status`：executed 回結果、in_progress 退避再查（≤10 次）、not_consumed 同一權杖重試（≤2 次、隨機退避）、expired／unknown 停止）。
- 匯入守門（h02-import-guard.mjs 規則 5，A 段依 7773703488 補強）：
  - **實際解析**：以 TypeScript 自身模組解析（backend tsconfig）取得目標檔，`.ts` 後綴、`../x/../` 等寫法無法繞過字串比對。
  - **傳遞閉包允許清單**：從每個入口檔走完整匯入閉包；本地檔只允許 `src/entry-programs/**`、`modules/staff-identity/token-verify.ts`、`modules/site-media/hero-approval.ts`、`hero-slot.contract.ts`；套件只允許 `node:crypto`、`node:fs/promises`、`node:path`、`pg`、`zod`（測試檔另加 `vitest`、`node:os`）。
  - **token-verify 純度**：只可匯入 `node:crypto`。
  - **政策負例自我測試 13 項**（入口→service-token、經入口輔助檔→step-up、經允許的 site-media 檔→passkey、express、@prisma/client、@simplewebauthn、正式入口→vitest、token-verify→pg、無法解析路徑、非字面動態匯入、app→入口、token-verify 遺失、無 node: 前綴的 crypto）＋正例 1＋解析變體 4，任何一項不如預期即整體失敗。
  - `src/entry-programs` 以外任何檔案不可匯入入口程式 → 正式 app 組裝仍接觸不到 H02 模組。
- 驗章拆分：`service-token.ts` 的驗章／摘要原封移至 `token-verify.ts`（無簽發、無 step-up／passkey、無資料庫驅動），`service-token.ts` 轉出同一批函式（單元測試以 `toBe` 確認是同一個函式物件，不是第二份實作）；入口程式（含其測試）不再接觸簽發端。
- 素材讀取：入口改用自有唯讀 `media-reader.ts`（只有 get；鍵格式、lstat 拒符號連結／目錄、讀前檢查大小 ≤20 MiB、讀取 10 秒逾時、雜湊回驗），不再匯入會寫入且帶 sharp 的 site-media 私有庫。
- 單元測試 `entry.test.ts` 20 項（CI 精確計數）；真 PostgreSQL 跨程序端對端（以這兩支程式對同庫 PG18／16）屬 I-D 下一步。
- 未部署、未掛路由；正式啟動設定（各自連線字串、keyread 登入、私有素材庫路徑）屬部署需求，I-Z 列出。

## 11. B 段入口安全加固（裁定 7773703488）

| 項目 | 做法 | 驗收 |
|---|---|---|
| 啟動權限矩陣 | `assertEntryLogin(db, aud)`：session_user＝current_user＝入口角色、NOINHERIT、READ COMMITTED、無 SUPERUSER／CREATEROLE／CREATEDB／BYPASSRLS／REPLICATION、**不屬於任何角色**；函式權限恰為 `ENTRY_MATRIX`（發布：v7 publish/rollback＋status；撤下：v7 takedown＋status；兩者皆不可執行舊 consume 與 `identity.token_public_keys()`）。函式以 pg_proc＋oidvectortypes 查（不用 to_regprocedure：入口角色無 identity schema USAGE 會直接報錯） | 單元 14 種負例；E2E-03／10 |
| keyread 登入 | `assertKeyreadLogin`：不是入口角色、NOINHERIT、無提升屬性、恰只屬於 yy_identity_keyread、自身不能執行任何入口函式；SET ROLE 後 current_user＝yy_identity_keyread 且可讀公鑰 | 單元 9 種負例；E2E-11（權杖未消耗） |
| 他方憑證與無關秘密 | `environmentViolations`：只允許自己的 HERO_* 變數；其他 HERO_*、*SECRET*／*PASSWORD*／*PRIVATE*／*_TOKEN／*API_KEY*／*SIGNING*／*DATABASE_URL／*_DSN、PGPASSWORD／PGPASSFILE／PGUSER／PGSERVICE… → 拒絕啟動；撤下行程帶 HERO_MEDIA_DIR 也拒絕；只輸出名稱不輸出值；**先檢查環境才建立任何連線** | 單元；E2E-12（輸出不含值） |
| 資源期限 | 請求 ≤64 KiB、5 秒讀完；連線 5 秒；每句查詢 8 秒＋交易內 statement_timeout 5 秒；idle_in_transaction 10 秒；狀態查詢 3 秒；公鑰讀取整體 10 秒；素材讀取 ≤20 MiB／10 秒（唯讀讀取器）；整個行程 90 秒（逾時回 uncertain） | 單元；E2E-13 |
| 錯誤收斂 | 結果只有原因碼（`entry_rejected_<SQLSTATE>`、`entry_rejected_connection`、啟動錯誤碼），移除所有 `detail` 原文 | 單元（42501 原文不外洩）；E2E-14（全部行程輸出無 DB 原文／連線字串／密碼／堆疊） |
| 交易結果不確定 | 非 SQLSTATE 的錯誤（Node ECONNRESET／ETIMEDOUT／EPIPE…、pg query read timeout、連線終止）與 08xxx 一律視為「可能已提交」：不在該連線送 ROLLBACK、直接丟棄連線，先查 `site_media_entry_status(jti)`；executed 回原結果；not_consumed 才同權杖重試；查不到或持續 in_progress → `uncertain: true`（保留不確定狀態，**不得**視為失敗而用新權杖重送）。EPIPE 等 5 字母 Node 碼不會被誤認為 SQLSTATE（E 開頭或帶 syscall／errno） | 單元（COMMIT ECONNRESET→executed、ETIMEDOUT＋狀態查不到→uncertain、EPIPE＋not_consumed→同權杖重試）；E2E-08 |

## 12. C 段歷史版本與回退契約（裁定 7773703488）

- **候選讀取層**（r7-h02.sql §3b，r4–r6 不修改）：`site_media_read_rollback_history_v7(slot, source)`——與 r6 `site_media_read_rollback_evidence` **完全相同的證據連結條件**，另回傳版本完整內容（revision／contractVersion／alt／metadata／rollbackSourceVersionId）、素材 `mimeType`／`byteSize`、事件識別（auditId／eventAt／eventSourceVersionId）、核定 id 與 `consumedAt`。STABLE、SECURITY DEFINER、yy_media_publisher 擁有、固定 search_path、只授權 yy_media_entry_publish（安裝時自我檢查）。
- **一致的歷史證據政策**（入口 `history-policy.ts` H1–H7；DB `v7_rollback` 鎖後重驗同一鑰匙條件）：
  - H1 所有事件描述同一來源版本；H2 以完整內容重算 `heroContentHash`；H3 核定 slot／environment／contentHash／keyId／動作與目標與事件型別一致；
  - H4 消耗時間窗與 r4 約束相同（issuedAt < expiresAt ≤ issuedAt＋7 天、consumedAt < expiresAt、consumedAt ≥ issuedAt − 5 分），事件與消耗同一交易（±1 秒）；
  - **H5 鑰匙：從未撤銷；簽發時與消耗時皆已啟用；若已退役，退役晚於簽發與消耗**（＝核定當初被消耗時 r4／r5 所驗的條件）。DB `v7_rollback` 同步改為含 consumedAt（訊息 `not valid at issue/consumption`）；
  - H6 逐筆 Ed25519 驗章；H7 指定的 evidenceApprovalId 必須在歷史中。
  - 任一事件不符即整體拒絕。
- **素材**：回退前以唯讀讀取器重讀私有庫，SHA-256＝fileHash＝assetHash、storageKey、**位元組數＝歷史 byteSize**、provenance verified。
- **保留驗收**：公開讀取（published 版本對外內容）與素材不可變儲存（r4 append-only／鑰匙守門觸發器、內容定址私有庫）既有驗收不變，列入 I-Z 證據。
- 驗收：r7 預檢 IC-56（完整內容＋byteSize＋consumedAt）、IC-57（撤下角色不可讀）、**IC-58（鑰匙在簽發後、消耗前退役 → P0403；舊政策會放行）** → 43/43；入口單元 36（H1–H7 各負例、回退 byteSize 不符不進交易）；跨行程 E2E-06（真 PG 走新讀取層回退成功）、E2E-15（回退素材竄改 → 交易前拒絕、權杖未消耗）→ 16/16。

## 13. D 段完整 HTTP／WebAuthn／Prisma 端對端（裁定 7773703488）

- **授權單來源**：`entry-e2e-pg.ts` 不再由擁有者插入 session／op_intent／step_up_grant。擁有者連線只做離線開帳（員工、角色、一次性註冊碼、簽發公鑰），與 H02-G 相同。
  passkey 註冊 → 登入 → 提出 → **確認頁（GET /step-up/intents/:id，比對動作／目標／參數）** → passkey 斷言 → 授權單 → `POST /service-tokens`，全部走 H02 正式 router（express，服務只用 yy_identity_svc 連線池）＋ SoftAuthenticator（ES256，origin＝https://admin.yongyu.test）。
- **Prisma**：E2E-16 以 `PrismaSiteMediaStore`（yy_app 登入）讀公開快照與後台槽位，必須與入口行程的寫入結果一致（版本、內容雜湊、素材 provenance、發布事件核定 nonce、lockVersion）。
- **E2E-17**：每一張 step_up_grant 都綁 HTTP 註冊的 passkey，張數＝HTTP 儀式數（≥8），每次儀式確認頁內容相符 → 證明全程無合成授權單。
- CI：E2E job 新增 `pnpm db:generate`、**全後端 `pnpm typecheck`**、E2E 檔嚴格 tsc；計數 18/18。I-QA01～14、C 段解碼守門、loopback 安全閥維持在原 job。

## 14. E 段 IA-R01 雙 hostname 真瀏覽器（裁定 7773703488）

`prisma/staff-identity/ia-r01-browser.ts`（identity job，PG18／PG16）：Chromium（Playwright，取自前端工作區，不為後端加依賴）＋CDP 虛擬驗證器（ctap2／internal／UV／resident）。
兩個 HTTPS host（同 site）：`id.yongyu.test`（H02 正式 router）與 `admin.yongyu.test`（業務後台替身）；本程序以 openssl 產生一日自簽憑證，Chromium 只以 `--ignore-certificate-errors-spki-list` 信任這把公鑰（安全情境完整，不是全域忽略憑證錯誤）；DNS 以 `--host-resolver-rules` 映射，不改系統。

| 項目 | 驗收 |
|---|---|
| R01-01 | 瀏覽器 WebAuthn 註冊＋登入；session `__Host-`、host-only id.yongyu.test、HttpOnly、Secure、SameSite=Strict、Path=/；腳本讀不到 session，CSRF cookie 只 H02 同源可讀 |
| R01-02 | 後台 host 的 cookie 罐與 document.cookie 都沒有 H02 cookie |
| R01-03 | 後台 iframe 嵌入 H02 確認頁 → 瀏覽器阻擋 |
| R01-04 | 後台頁跨 host 帶 cookie POST（同 site，SameSite 擋不住）→ H02 依 Origin 403，確認單數不變 |
| R01-05 | H02 同源缺／錯 CSRF → 403 |
| R01-06 | 後台只能連結 → H02 確認頁（CSP frame-ancestors 'none'、XFO DENY、COOP）→ 建立確認單 → 顯示資料庫回讀內容 → passkey 確認 → 授權單綁此員工 passkey，只交回 H02 同源路徑 |
| R01-07 | 惡意 return（//其他 host）→ 授權單不外送 |
| R01-08 | 虛擬驗證器恰 1 把 passkey（rpId id.yongyu.test），簽章計數 ≥3 |

證據：截圖與伺服器端請求紀錄上傳為 CI artifact `ia-r01-evidence-pg18／pg16`。

## 15. F 段 Android 自願隔離實機（裁定 7773703488：條件 GO；受阻記錄、不阻塞 I-Z）

**狀態：BLOCKED（已記錄）**，2026-12-17 檢查。

| 條件（GPT 授權表） | 現況 |
|---|---|
| 合成員工 | 可（同 IA-R01 離線開帳） |
| 受控隔離網路 | 可（區網，本機服務只綁區網位址、不對外） |
| **瀏覽器可信 HTTPS** | **不可得**：手機 Chrome 只信任系統 CA；本機自簽憑證要讓手機信任，只有 ①在手機安裝使用者 CA（＝放寬手機安全設定，禁止）②真實網域＋公開憑證（需新網域／DNS，屬新服務費用／改 DNS，HOLD）③USB 偵錯＋`adb reverse` 走 `localhost`（需開開發者選項，裁定明示一般瀏覽器測試不需 USB 偵錯，且不得要求放寬設定） |
| H02／後台不同 hostname | 依上列，無可信 HTTPS 即無法在手機上成立 |
| Passkey 註冊與登入實機驗證 | 需董事長本人在手機上做生物辨識；本次檢查時 adb 無裝置、無人在場 |

**已具備的替代證據**：IA-R01（§14）以真 Chromium＋CDP 虛擬驗證器在兩個可信 HTTPS hostname 完成 cookie 隔離、CSRF、可信確認頁、iframe 防護全項；R01-01 已覆蓋行動版同一份確認頁與 WebAuthn JS。

**解除受阻需 PO／GPT 擇一裁定**（I-Z 送審時列為待決）：
1. 核准一個測試專用網域＋公開憑證（只指向區網位址或短期通道，不碰正式 DNS）；
2. 核准該台團隊自願手機開啟 USB 偵錯，以 `adb reverse` 走 `https`→`localhost` 安全情境（測後關閉）；
3. 接受 §14 自動化證據，實機驗收延到正式部署前的預備環境。
**可立即執行的程序**（任一方案核准後）：同 `ia-r01-browser.ts` 的開帳 → 手機 Chrome 開 H02 確認頁 → 董事長以指紋／螢幕鎖建立 passkey → 登入 → 後台連結 → 確認 → 授權單；我以 Chrome 遠端偵錯（chrome://inspect）收 cookie 與畫面證據。
