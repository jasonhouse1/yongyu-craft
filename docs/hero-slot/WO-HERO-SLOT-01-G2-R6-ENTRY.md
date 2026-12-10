# WO-HERO-SLOT-01 · G2-R6-ENTRY 交付

依據：WEB-GPT 對 R5（7c9051b）的裁定（C PASS、r5 PASS、GO R6／H02、HOLD G2 Release；issue #56 留言 7596531952）。
本工作包共 6 項，全部在隔離範圍內完成。沒有做正式 migration、部署、新服務，也沒有連正式 DB 或 Railway。

| # | 項目 | 結果 | 證據 |
|---|---|---|---|
| 1 | SQL r6 公鑰唯讀介面 | 完成 | `apps/backend/prisma/site-media/r6.sql` §1；驗收 R6-01～R6-12 |
| 2 | 歷史核定與素材驗證契約 | 完成 | r6.sql §2、§3；驗收 R6-20～R6-34 |
| 3 | 修正威脅模型 T1／T2／T3 | 完成 | 本文 §4 |
| 4 | 重新定義服務權杖信任邊界 | 完成（設計＋DB 端去重實作） | 本文 §3；r6.sql §4；驗收 R6-50～R6-56 |
| 5 | PG18／PG16 真 DB 驗收 | 兩版皆 85/85 | CI run 48639231959（2c493ef） |
| 6 | C 段正式接入前品質補強 | 完成；瀏覽器回歸 38/38 | `docs/hero-slot/evidence/G2-R6-C-visual/` |

## 1. SQL r6 候選

- **性質**：r6 是候選檔，不是 migration。安裝順序是 r4（歷史基準）、r5（候選）、r6，由 yy_owner 執行。
- **基準不變**：CI 對 r4.sql、r5.sql 各釘一個 sha256，任一被改動，CI 直接失敗。
- **原則**：不為新服務重新開放內部表。入口角色只得到函式的 EXECUTE，函式只回傳需要的欄位。
  - 入口角色（發布、撤下）對公鑰、核定、素材、稽核、權杖這五張表，全都沒有任何直接權限。
  - 安裝時的自我檢查會擋下違規，CI 項目 R6-03 也會再驗一次。
- **四個函式的共同規則**：
  - SECURITY DEFINER，擁有者是 yy_media_publisher。
  - 固定 `search_path = pg_catalog, public, pg_temp`。
  - 已 REVOKE PUBLIC。
  - 讀取函式都宣告 STABLE。

| 函式 | 可執行角色 | 回傳 |
|---|---|---|
| `site_media_read_approval_keys(text[] DEFAULT NULL)` | 只有發布角色 | keyId、algorithm、publicKey、activatedAt、retiredAt、revokedAt（timestamptz） |
| `site_media_read_publish_candidate(slot, version)` | 只有發布角色 | 唯一 submitted 候選的版本內容、素材私有位置（storageKey）、fileHash、assetHash、尺寸、provenance、目前 lockVersion／publishGeneration |
| `site_media_read_rollback_evidence(slot, source)` | 只有發布角色 | 回退來源的每一筆合法發布事件、核定全文、簽章鑰匙與其狀態（同一快照）、素材位置與雜湊 |
| `site_media_consume_entry_token(jsonb)` | 發布、撤下角色 | 服務權杖 jti 一次性消耗（§3） |

### 1.1 鑰匙驗章規則：新核定與歷史核定不同

DB 內的公鑰表是唯一可信來源（方案 B），發布服務不另外維護部署公鑰清單。服務端的判定規則如下，時間一律用 UTC 絕對時間（R6-11 已驗證：呼叫端改時區不影響結果）。

| 情境 | 規則 | 依據 |
|---|---|---|
| **新核定**（這次要發布或回退所附的核定） | `revokedAt IS NULL`，且 `activatedAt ≤ now`，且 `retiredAt IS NULL OR now < retiredAt`，且 `activatedAt ≤ issuedAt`，且 `retiredAt IS NULL OR issuedAt < retiredAt`；Ed25519 驗章通過 | 與 DB 入口 `check_approval` 一致；入口內會在鑰匙鎖下再判一次（R4-A／r5 隔離守門） |
| **歷史核定**（回退來源當初的發布核定） | `revokedAt IS NULL`，且 `activatedAt ≤ issuedAt`，且 `retiredAt IS NULL OR issuedAt < retiredAt`；Ed25519 驗章通過 | 退役鑰匙仍可驗證歷史（R6-33）；撤銷代表外洩，連歷史都不可信（R6-34），此時服務必須拒絕以該證據回退 |

- 回退證據若有多筆，例如同一版本曾被發布、又經回退複本再次上線，只要其中一筆通過歷史規則即可。若全部不通過，就拒絕回退。
- 回退時，「新核定」與「歷史核定」兩者都要通過。

### 1.2 素材完整性（發布前、回退前都要做）

1. 讀取 `read_publish_candidate`（回退時讀 `read_rollback_evidence`）。
2. 依 `storageKey` 讀私有檔並重算 SHA-256，結果必須同時等於 `fileHash` 與 `assetHash`。不一致就拒絕，並告警。
3. 用版本內容重算 `contentHash`，必須等於核定上的值。
4. 帶上 `lockVersion` 與 `publishGeneration` 呼叫入口。入口內仍會再檢查 provenance、雜湊與世代；這屬於縱深防禦，讀取函式不取代入口檢查。

候選函式只回傳「該版位唯一的 submitted 版本」。以下情況都回 0 列（R6-21）：草稿、其他版位、已發布的版本、不存在的版本。

## 2. 發布服務交易流程（取代 R5-E §2.3 的單一呼叫描述）

```
BEGIN ISOLATION LEVEL READ COMMITTED;
  SELECT * FROM site_media_read_publish_candidate($slot, $version);   -- 1.2 的檢查在這之後、在程序內完成
  SELECT site_media_consume_entry_token($token_claims);                -- 權杖一次性消耗（§3）
  SELECT * FROM site_media_publish(...);                               -- 入口；失敗整筆回滾
COMMIT;
```

- 入口失敗時整筆回滾，權杖不會被消耗，可在 60 秒內重試（R6-53）。
- 入口成功時，jti 永久佔用。
- 讀取函式也能在 READ ONLY 交易中執行（R6-40）。
- 用暫存表偽造公鑰，不會影響公鑰介面的結果（R6-41）。

## 3. 服務權杖：信任邊界重新定義

### 3.1 簽發方移到 H02（取代 R5-E §4「由後台簽發」）

R5-E 原本讓一般後台持有簽發私鑰。後台一旦被攻破，攻擊者就能偽造員工身分、MFA 狀態與撤下權限。依 GPT 裁定，權杖簽發能力移入獨立的 H02 信任邊界：

| 元件 | 持有 | 不得持有 |
|---|---|---|
| **H02 員工身分與授權中心** | Passkey 驗證、session、RBAC、step-up 狀態、**服務權杖簽發私鑰** | 發布、撤下 DB 憑證；核定私鑰 |
| 一般業務後台（yy_app） | 轉送使用者的授權請求（帶 H02 session） | **簽發私鑰**、發布 DB 憑證、撤下 DB 憑證 |
| 發布程序（entry_publish） | 發布 DB 憑證、H02 權杖公鑰 | 簽發私鑰、核定私鑰、撤下憑證 |
| 撤下程序（entry_takedown） | 撤下 DB 憑證、H02 權杖公鑰 | 簽發私鑰、發布憑證 |
| PostgreSQL r6 | 角色隔離、交易隔離守門、不可變稽核、jti 消耗紀錄 | — |

流程：
1. 瀏覽器帶 H02 session 呼叫後台。
2. 後台把授權請求轉給 H02，內容包含請求摘要。
3. H02 驗證 session、權限與 step-up，然後簽發權杖。
4. 後台把權杖連同請求轉給入口程序。

後台看得到權杖，但改不了權杖內容。權杖綁定了請求摘要，所以後台也無法把權杖挪用在別的請求上。

### 3.2 權杖必備欄位與綁定

| 欄位 | 內容 | 誰驗 |
|---|---|---|
| `iss` | 固定 `h02-identity` | 服務、DB（`consume` 會拒絕其他簽發方） |
| `aud` | `media-publish-service` 或 `media-takedown-service` | 服務、DB（依登入角色決定，兩種權杖不可互換） |
| `env` | 環境名稱 | 服務、DB（必須等於 `site_media_settings.environment`） |
| `op` | `publish`、`rollback`、`takedown` | 服務、DB（發布角色只收 publish／rollback，撤下角色只收 takedown） |
| `req` | 請求內容的 SHA-256：版位、版本、預期鎖版本與世代、核定 nonce、撤下理由（正規化 JSON） | 服務重算比對；DB 只記錄 |
| `sid` | H02 session 識別碼的 SHA-256（不傳原值） | 服務；DB 只記錄 |
| `sub` | `user:<staffId>`，必須是個人身分 | 服務、DB |
| `amr`、`authAt` | 驗證方式與時間；發布、撤下要求 10 分鐘內 step-up | 服務 |
| `iat`、`exp` | `exp - iat ≤ 60 秒` | 服務；DB 拒絕已過期或剩餘時效超過 90 秒（含 30 秒時鐘誤差） |
| `jti` | 16～64 字元隨機值 | **DB 持久且原子地去重** |

### 3.3 防重放：不靠程序記憶體

r6 的 `site_media_entry_token_uses` 以 jti 為主鍵，`consume` 在入口交易內執行插入。

- **重放被拒**：同一 jti 第二次使用會被拒（R6-50）。換另一條連線（模擬另一個實例或重啟後的程序）也一樣被拒（R6-51）。
- **併發去重**：兩個實例同時消耗同一 jti，恰好一個成功（R6-52）。
- **欄位負例**：以下情況一律拒絕（R6-54）：
  - 簽發方錯誤、接收方錯誤、操作與角色不符；
  - 環境不符、已過期、時效過長；
  - 欄位格式錯誤、subject 不是個人身分、缺少請求摘要。
- **紀錄不可竄改**：消耗紀錄不能 UPDATE，也不能 TRUNCATE；只有過期超過 1 天的紀錄可以 DELETE，用於保留期維運。連表的擁有者也無法改寫（R6-56）。

### 3.4 撤銷

- **session 撤銷**：H02 立即停止為該 session 簽發新權杖。已簽出的權杖最多再有效 60 秒，這是設計上接受的窗口。
- **權杖簽發鑰匙外洩**：在 H02 輪替鑰匙（以 `kid` 區分），入口程序拒絕舊的 `kid`。
- **待決**：入口程序取得 H02 權杖公鑰的方式。方向與核定鑰匙一致，應由單一可信來源提供，而不是兩份清單。由 WO-H02-K06-IDENTITY-01 的資料模型決定，見 §6。

## 4. 威脅模型修正（取代 R5-E §7 的 T1～T3，新增 T13～T15）

R5-E 的 T2 宣稱「發布程序被攻破，仍需合法總監核定才能發布」，**這個說法不成立**：DB 入口只檢查核定的欄位、時效、nonce 與鑰匙狀態，**不驗 Ed25519 簽章**。正確的安全承諾如下。

| # | 威脅 | 攻擊者能做到 | 攻擊者做不到 | 偵測與殘餘 |
|---|---|---|---|---|
| T1 | 一般後台（yy_app）被攻破 | 改草稿、送審、登錄素材；轉送假的授權請求給 H02（但沒有有效 session 就拿不到權杖） | 直接呼叫發布、回退、撤下入口（permission denied，R5-10）；r6 讀取函式（R6-02）；**偽造服務權杖**（不持有簽發私鑰） | 可騙取「使用者本來就會發出的」權杖，並轉用到別的請求嗎？不行：權杖綁定請求摘要 `req`。殘餘風險：濫用使用者自己發起的那一筆請求 |
| T2 | **發布程序被攻破** | 取得 entry_publish 憑證後**直接呼叫 DB 入口並繞過服務驗章**：用偽造的簽章，把任何「已送審、素材已核實、雜湊一致」的候選發布上線，或回退到曾合法發布過的版本；也能偽造 jti 去消耗權杖 | 撤下（R5-13）、改鑰匙或撤銷（R5-16）；發布未送審、素材未核實或雜湊不符的內容（入口不變量）；寫任意內容（版本只能由 yy_app 建立，且送審後不可變）；刪改稽核 | **DB 層對這個威脅沒有密碼學保護**。真正的屏障是：(1) 公開讀取端以 `read_published` 回傳的核定全文與公鑰重驗 Ed25519，簽章不符就不展示——**B 段後端公開讀取守門已存在**（`site-media.service.ts` 的 `readPublic()`／`readPublicImage()` 經 `legitimate()` 重驗核定簽章）；尚未完成的是 D 段前台整合與 r6 完整端對端驗收（R6 主審 R6-F05 更正）；(2) 每筆發布都留下不可變稽核，含 approvalId 與 nonce，可事後比對核定端簽發紀錄並告警；(3) 若要 DB 層也擋，需要 DB 內驗 Ed25519（擴充或 PL 實作，另案評估） |
| T3 | 服務權杖簽發私鑰外洩 | 偽造任意員工、MFA 狀態與權限的服務權杖。搭配撤下程序可任意撤下，造成首頁回預設圖（可用性） | 發布：仍需要能通過服務驗章的總監核定。**前提是發布程序本身未被攻破**；若同時被攻破，就回到 T2 | 簽發私鑰只在 H02（§3.1），一般後台被攻破不會導致 T3。偵測：權杖 sid 對不到 H02 session 紀錄、稽核告警；處置：輪替 kid |
| T13 | 權杖被攔截後重放 | — | 60 秒內重放到同一或其他實例（R6-50～R6-52）；改用於別的請求（`req` 綁定） | 無 |
| T14 | H02 被攻破 | 偽造員工身分、簽發任意權杖（同 T3）、授予權限 | 發布：同 T3；直接寫 DB（H02 不持有入口憑證） | H02 是新的高價值目標：獨立部署、最小相依、敏感權限需第二人核准、稽核外送 |
| T15 | 一般角色讀取內部表以重建簽章素材 | — | 入口角色對公鑰、核定、素材、稽核、權杖表都無直接權限（R6-03） | 無 |

T4～T12 維持 R5-E 的內容。T5 補充：撤銷後，歷史證據會帶上 revokedAt，服務必須拒絕以此證據回退（R6-34）。

## 5. C 段正式接入前品質補強

| GPT 指出 | 修正 | 回歸檢查 |
|---|---|---|
| 初次載入時可能發生編輯競態 | 新增 `ready` 狀態。初次讀取版位完成前，禁止上傳、標點、存草稿與送審，並顯示「正在讀取版位現況…」。讀取失敗時顯示「重新讀取版位」 | R6-C1.upload-blocked-while-loading、editable-after-load、restored-clean |
| 409 後重新讀取失敗，應保持衝突狀態 | `openConflict` 讀取失敗時仍進入衝突狀態（狀態未知），另存按鈕停用，只能重新讀取。`loadFromServer` 改成先讀齊版位與草稿內容再一次套用，任一步失敗都不改動畫面（包括鎖版本與衝突狀態） | R6-C2.conflict-kept-on-read-failure、save-submit-blocked、reload-failure-keeps-conflict、retry-resolves |
| 預覽圖片尚未成功載入時不得送審 | `canSubmit` 加上「預覽已成功載入」條件，並顯示提示 | R6-C3.submit-blocked-without-preview（**修正上一輪回歸「預覽失敗仍可送審」的錯誤期望**）；重試成功後送審恢復可用（C-F01.restore-snapshot-clean） |

**回歸測試**
- 瀏覽器回歸由 30 項增為 38 項，連續 3 次全過。
- 三種戒型的視覺偏差與上一輪一致：0.0092、0.0156、0.0091 px，允許 1 px。
- 截圖新增 45（衝突時讀取失敗）與 65（初次讀取中）。65 拍攝時版面淡入動畫尚未結束，畫面偏暗，但讀取提示與停用的上傳鈕都可見；判定依 DOM 檢查，不依截圖。

**除錯紀錄**：第一次執行時，上一輪遺留的隔離後端程序沒有完全結束，記憶體內還有已上傳的素材，造成重複上傳被判 409，測試因此逾時。關掉殘留程序後連續兩次全過。這不是產品問題。另外，腳本在未預期例外時會輸出完整的 Playwright call log。

## 6. 未做、仍 HOLD

**未做**
- 獨立發布程序與撤下程序的程式碼：本輪只完成 DB 契約與設計。
- r6 端對端驗收：用 Prisma 或服務程式走完整流程。目前只有 SQL 層的多連線驗收；完整流程測試仍在 r4 權限下執行。
- H02 權杖公鑰的單一來源：屬於 WO-H02-K06-IDENTITY-01。
- DB 內驗 Ed25519（T2 殘餘）：另案評估。

**仍 HOLD**
- Draft PR：需董事長直接確認 Railway Preview 設定。
- D 段前台 SSR、正式身分切換、正式 migration、main 合併與部署、新增 Railway 服務與費用。

依工作令，接下來串行執行 **WO-H02-K06-IDENTITY-01**（8 項），第一步是盤點既有 owner、契約與分支衝突。

## 7. R6 主審後續（WEB-GPT，issue #56 留言 7600206345）

R6 限定 PASS。下列五項列為**未來發布服務整合的強制驗收門**，不阻擋 H02；本輪不另開 R7：
- R6-F01 權杖消耗與發布／回退／撤下入口強制綁定（同交易、參數一致、事件可追溯 jti、一次消耗只對應一次業務操作）。
- R6-F02 時效改用實際時間＋交易期限／鎖逾時，補「取鎖前有效、取鎖後過期」真 DB 負例。
- R6-F03 回退歷史證據鑰匙納入撤銷鎖語意；補齊來源完整內容、素材事實與核定消耗時間供服務重算 contentHash。
- R6-F04 高風險操作由 H02 可信流程確認使用者意圖（納入 H02-F）。
- R6-F05 公開讀取描述已更正（§4 T2）。
C 正式接入前另補：圖片實際解碼成功守門、瀏覽器測試 URL 限 loopback 安全閥。
