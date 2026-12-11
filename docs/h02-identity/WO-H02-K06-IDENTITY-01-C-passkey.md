# WO-H02-K06-IDENTITY-01 · H02-C：Passkey 註冊、驗證及憑證撤銷

這是隔離 MVP：沒有掛進正式路由，也沒有 migration。只在 CI 拋棄式 PostgreSQL 驗收。

| 項目 | 內容 |
|---|---|
| HEAD | 28d73a8（run 48724878947） |
| 驗收 | PG18.7、PG16.16 皆通過：H02-B **85/85**、H02-C 端對端 **47/47**、服務單元測試 **33/33** |
| SQL | `apps/backend/prisma/staff-identity/h02-c.sql`；B 檔增補 D4、B-F01、B-F05 前段 |
| 服務 | `apps/backend/src/modules/staff-identity/`：`config.ts`、`passkey.service.ts`、`pg-store.ts`、`testing/soft-authenticator.ts`（僅測試用） |

## 1. D1 依賴

- 採用 `@simplewebauthn/server` **13.3.3**，精確鎖版，lockfile 已提交。
- 不採用 14.2.0：14.x 要求 Node ≥ 22，而正式環境（`apps/backend/Dockerfile` 為 node:20-alpine）與 CI 都是 Node 20。13.3.3 是 13 系列最後版本（2026-08-26），engines 為 Node ≥ 20。升級 Node 22 後再評估改用 14.x。
- 新增 22 個套件，pnpm audit 對它們 0 筆已知漏洞。授權為 MIT、Apache-2.0（reflect-metadata）、BSD-3-Clause（asn1js）、0BSD（tslib）。
- 整個 workspace 原本就有的漏洞（next、express/body-parser 等）與本工作令無關，另列待辦。
- lockfile 有一處前端 eslint 快照被 pnpm 校正（main 本身已引用 8.74.0 卻殘留 8.59.1 快照），不是升級。

## 2. 分工

| 層 | 負責 |
|---|---|
| SimpleWebAuthn（服務） | 挑戰比對、Origin 精確允許清單、RP ID、UV、clientData type、cross-origin、簽章、COSE、演算法（只允許 ES256、EdDSA、RS256） |
| 資料庫（SECURITY DEFINER） | 挑戰一次性與原子消耗、用途綁定、邀請授權、撤銷／停權狀態、計數規則、user handle 歸屬、稽核 |

服務帳號 `yy_identity_svc` 只能執行 6 個函式：
- `passkey_registration_begin`、`passkey_registration_finish`
- `passkey_login_begin`、`passkey_login_credential`、`passkey_login_finish`
- `passkey_challenge_burn`

它仍然不能直接讀寫任何資料表（C01、C50）。

## 2b. 強制驗收規格對照

| 規格 | 做法與驗收 |
|---|---|
| UV required，服務端強制 | 選項 `userVerification: required`。驗證時 `requireUserVerification: true`，資料庫也再檢查一次（C03、C25、單元測試） |
| RP ID 由可信設定指定 | `validatePasskeyConfig`：只接受小寫主機名，不接受 IP、scheme、port；啟動時檢查，不讀請求標頭 |
| Origin 精確允許清單 | 必須完全相同（不可有路徑或結尾斜線），只接受 https；只有 rpId=localhost 時才放行 http；拒絕假冒的後綴網域 |
| Challenge | 32 位元組隨機值，資料庫只存 SHA-256，5 分鐘內有效。完成時以單一 UPDATE 原子消耗。驗證失敗也會消耗，不能在效期內重試（C06、C21、C22 並行只成功一次） |
| Attestation | 選項為 none，不依賴 attestation 信任鏈 |
| 演算法 | ES256、EdDSA、RS256 都通過；ES384 被拒（C10、單元測試） |
| Credential ID 全域唯一 | 資料庫 UNIQUE（C09） |
| User Handle | 每位員工一組 32 位元組隨機值，不含 email、員工 id 或姓名，且不可變（B45）。登入時必須等於該憑證所屬員工（C25） |
| 註冊授權 | 受控邀請：一次性、≤24 小時，只存雜湊，綁定員工。挑戰綁定邀請（C07），登入挑戰不能拿來註冊（C08）。本階段只有離線擁有者，或持 `identity.staff.manage` 者可發邀請，不能邀請自己（C02）。替自己新增 passkey 走 H02-F step-up |
| 憑證撤銷 | 撤銷與撤銷它建立的 session 在同一交易完成。驗證途中被撤銷，完成步驟仍拒絕（C31、C32） |
| 登入錯誤不洩漏帳號 | 登入不輸入帳號（usernameless）。帳號不存在、已撤銷、已停權時，對外都是同一個 `authentication_failed`（C40）；細節只寫進稽核 |
| Counter | 兩邊都是 0 時允許（同步型 passkey，C24）；否則新值必須嚴格大於舊值，倒退記為疑似複製（C25、單元測試）。counter 不是唯一的複製偵測手段 |

## 3. 依 H02-A/B 審查順帶完成的項目

- **D4**：新增 `content_takedown`；`content_publisher` 不再有撤下權限（B32）。
- **B-F01**：挑戰加上 `binding` 欄位：註冊綁邀請雜湊，step-up 綁操作摘要，登入不綁（B43）。原子消耗見上表。
- **B-F05 前段**：`offline_context()` 規則：
  - 要求 current_user 是擁有者，且實際登入角色（session_user）是擁有者的成員，並且不是服務帳號。
  - 因此經由服務呼叫 SECURITY DEFINER 函式時，不會被當成離線身分。
  - bootstrap、目錄修改、離線邀請、離線撤銷都改用這個判斷。
  - bootstrap 以 advisory lock 序列化：兩筆並行時，第二筆等待後被拒（B13）。
  - **後段留給 H02-F**：獨立離線入口、兩人須為不同自然人的程序。

## 4. 已知限制與後續

| 項目 | 處理 |
|---|---|
| 線上發邀請、線上撤銷 | 需要 session 取得操作者並檢查權限，留給 H02-D/E。本階段撤銷只開放離線擁有者 |
| 自助新增第二把 passkey | 留給 H02-F step-up |
| 登入成功後建立 session | H02-D：在 `passkey_login_finish` 的同一交易內建立（B-F02、B-F03） |
| 超級使用者 | 視為離線管理者，屬於資料庫管理者的共同信任邊界（D2 已載明） |
| 掛進 Express | 不在本階段，正式組裝仍 HOLD |
