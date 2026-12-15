# WO-H02-HERO-INTEGRATION-01 · I-A　H02 補強

- 依據：GPT 核定 H02-F/G/Z（issue #56 留言 7618898948）：「GO WO-H02-HERO-INTEGRATION-01 限定隔離」，I-A 為第一段。
- 分支：`feat/h02-k06-identity-mvp`（隔離 MVP；未掛載正式程式、未合併 main、未部署、未連任何正式資料庫）。
- 基線：h02-b..g 全部凍結（`h02-sql-baseline.json`，f/g 於 40e386e 納入）；I-A 的資料庫變更只寫在新檔 `h02-i.sql`。

## 1. GPT 要求 → 做法 → 證據

| GPT I-A 要求 | 做法 | 驗收（真 PostgreSQL＋真 HTTP＋真 WebAuthn） |
|---|---|---|
| 真正獨立可信的 H02 確認 UI／origin（不能只有 JSON view API） | `confirm-page.ts`：H02 自己提供 `GET /confirm`（＋`confirm.js`、`confirm.css`）。來源頁只能**連結**過來，帶建議操作；按「建立確認單」才 POST 建立意圖；之後顯示的是**資料庫讀回**的內容，再按「以 passkey 確認」。CSP：`default-src 'none'`、`script-src 'self'`、無 inline／eval、`frame-ancestors 'none'`；另有 X-Frame-Options DENY、COOP／CORP same-origin、no-referrer、no-store。畫面一律 `textContent`；授權單只交給同源 H02 路徑。 | I-01、I-02 |
| 禁止一般後台讀 H02 session／CSRF／私鑰 | session 與 CSRF cookie 都是 `__Host-`（只屬 H02 主機、無 Domain）；狀態變更只接受 H02 origin。路由建構時，H02 origin 若與一般後台 origin 重疊（或為空）就拒絕啟動。簽章私鑰只在 H02 程序（`StaffServiceTokenService`），資料庫只存公鑰。 | I-03、I-04（一般後台 origin 即使拿到 cookie 與 CSRF 也一律 403） |
| 本人新增 passkey | `passkey.add_own`：step-up 授權單（目標＝本人）→ `passkey_add_own_begin` 消耗授權單、建立綁定該授權單的註冊挑戰 → 註冊儀式 → `passkey_add_own_finish`（先驗 session／CSRF 再消耗挑戰）。每人最多 10 把；取消要重新 step-up。 | I-06～I-08 |
| 受控角色撤銷入口（或離線維運契約） | `staff_role_revoke`：`identity.role.grant`＋綁定（目標、角色）的授權單。不能撤自己；不能撤不存在的授予；`identity_admin`／`identity_approver` 的最後一位有效持有人**線上不能撤**，只能由離線擁有者處理。 | I-09、I-10 |
| F finish 消耗前先驗 session／intent／CSRF | `step_up_finish` v2：先做不加鎖的預檢（session 有效、CSRF 相符、意圖屬於這個 session、未確認、未過期）；不通過就拒絕，**不消耗挑戰**。通過後照原鎖序（挑戰→員工→…）在鎖內全部重驗。 | I-05（錯誤 CSRF、別人的 session 都不能燒掉挑戰） |
| 雙人申請：申請人資格撤銷再授與／復原不得復活舊申請；授權安全世代及時效 | `staff_security_epoch(staff)`＝最近一次狀態變更、角色撤銷、passkey 撤銷的時間（時鐘時間；另加觸發器 `staff_zz_status_clock` 在取得列鎖後蓋時間，避免交易起點時間倒序）。核准時：申請人世代若晚於申請時間 → `requester_ineligible`；另外申請人用來申請的角色授予時間必須早於申請。申請時效仍為 24 小時。 | I-12（撤權再授與）、I-13（停權再復職）、I-14（帳號復原） |
| （同上，授權單） | `grant_consume` v3：actor 世代晚於授權單簽發時間 → `step_up_stale`。 | I-11 |
| G insert guard 重算 req、綁消耗與簽發事實；不宣稱 owner 抗竄改 | `service_token_insert_guard` v2：授權單必須**由本交易**消耗（`xmin`＝本交易）；req 由已確認意圖的參數重算；session 屬於該員工；`issued_at` 為簽發當下、`expires_at` 恰為 +60 秒；鑰匙有效。**這是對服務角色與誤用的一致性守門，不能防止擁有者（`yy_identity_owner`）停用觸發器或直接改表**；擁有者層級的防護屬 Z-R4（金鑰／權限治理）與正式環境的權限分離。 | I-17 |
| verify 嚴格 schema／amr／expected op／時間／鑰匙狀態，拒絕 malformed | `verifyServiceToken`：header 與 payload 必須與簽發端的規範 JSON **逐位元組相同**（可擋未知或缺少的 claim、重複 key、空白、順序不同）；`amr` 恰為 `["webauthn","uv"]`；`op` 必須等於入口程序預期的操作，且與 aud 相容；`exp` 不給寬限（`now >= exp` 即失效）；`iat` 最多只容許簽發端時鐘快 5 秒；鑰匙狀態以 iat 判定。 | 單元 17 項（含 6 項新增）、I-16 |
| 簽發 commit 後簽章失敗：安全重做意圖、不重用 grant | 資料庫先提交「消耗＋jti」再簽章；之後只要失敗（摘要不一致、簽章器錯誤），就回 `redo_intent`（HTTP 409），不回權杖、不重試。授權單已用掉，再送同一張會得到 `step_up_used`；員工必須重新提出並確認。 | 單元 1 項、I-15 |

## 2. 數量（CI 精確計數）

| 項目 | 原本 | I-A 後 |
|---|---|---|
| svc 可執行函式 | 26 | 30（＋`passkey_add_own_begin`／`finish`／`abort`、`staff_role_revoke`） |
| 驗收 | B97 C53 D41 E39 F46 G31 | 同左＋**I 30** |
| 單元（vitest） | 71 | 78 |

h02-c／h02-e 的函式清單檢查已同步為 30；h02-g 的驗證預期加上 `op`。

## 3. 仍未結案、不在 I-A 範圍

- **E-F05／Z-R2 限流**：仍在記憶體，正式接入前要改共享儲存並設硬上限，可信 proxy 也要先設好，所以 I-A 不宣稱已解。
- **I-B～I-D**：兩分支（H02 40e386e＋Hero 5fc7403）的整合盤點、獨立憑證、R6-F01～F05、多程序驗收，按工作令順序在 I-A 之後進行。新整合分支要推送前，會另外確認觸發器、免費 CI、無秘密、不部署。
- 實體裝置驗收（Z-R6）、密鑰管理與輪替演練（Z-R4）、正式身分切換：維持 HOLD。
