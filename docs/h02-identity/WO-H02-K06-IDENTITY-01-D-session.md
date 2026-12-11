# WO-H02-K06-IDENTITY-01 · H02-D：Session、登入、登出、停權

這是隔離 MVP：不掛進正式路由，也沒有 migration。只在 CI 拋棄式 PostgreSQL 驗收。

| 項目 | 內容 |
|---|---|
| 程式 HEAD | 6be989a |
| CI | run 48727221476 |
| 驗收 | PG18.7、PG16.16 都通過：B **85/85**、C **47/47**、D **29/29**；服務單元測試 **34/34** |
| SQL | `apps/backend/prisma/staff-identity/h02-d.sql`；`h02-c.sql` 的 `passkey_login_finish` 改為同交易建立 session |
| 服務 | `apps/backend/src/modules/staff-identity/session.service.ts`；`passkey.service.ts` 的 `finishLogin` 改為回傳 session |

## 1. Session 規則

### 建立

- 只能在 `passkey_login_finish` 的同一交易內建立。
- 員工與憑證取自已經驗證並鎖定的憑證，不採用呼叫端參數（B-F02）。
- 另有 BEFORE INSERT 守門：不論從哪個入口寫入，憑證都必須屬於同一員工、未撤銷，且員工在職（D04）。服務帳號也不能直接寫入（D03）。

### Token

- session token 與 CSRF token 各為 32 位元組隨機值。資料庫只存 SHA-256，原值不進資料庫也不進稽核（D15）。
- Cookie 名稱 `__Host-yy_staff_session`，設定 HttpOnly、Secure、SameSite=Strict、Path=/。

### 期限

- 閒置 30 分鐘、絕對 12 小時，過期即標記為 `expired`（D05）。
- 驗證時會延長閒置計時（最多每 60 秒寫一次），但絕對期限不延長，擁有者也改不了（D06）。

### 時間格式

回傳給服務的時間一律是 timestamptz，不受伺服器時區影響（D01）。

## 2. 停權、撤銷與競態（B-F03）

| 情況 | 結果 |
|---|---|
| 停權或離職 | 觸發器在同一交易撤銷該員工全部 session，並寫稽核（D09、D11）；復權後舊 session 不會復活 |
| 停權交易未提交時有人登入 | 登入等待列鎖；提交後登入被拒，不會留下有效 session（D10） |
| 先登入成功、再停權 | 新 session 會被停權一併撤銷（D10） |
| 撤銷憑證 | 以該憑證建立的 session 同交易撤銷（C32、D12） |
| 縱深防護 | 驗證時同一查詢再檢查員工在職、憑證未撤銷。即使串聯撤銷被繞過也不放行（D14） |

## 3. 服務帳號可呼叫的 session 函式（本步新增 4 個）

| 函式 | 用途 |
|---|---|
| `session_validate` | 驗證並延長閒置計時；任何失敗都只回 ok=false，不說明原因 |
| `session_logout` | 登出 |
| `session_logout_all` | 登出本人所有裝置，不影響他人（D08） |
| `session_revoke_own_credential` | 只能撤銷本人的 passkey（D12），不能撤銷自己最後一把，以免自鎖（D13） |

撤銷他人 passkey 或 session、線上停權他人，屬於敏感權限，留到 H02-E（RBAC）與 H02-F（step-up、雙人核准）。

## 4. 後續

- H02-E：
  - RBAC 判定入口：以 session 取得 actor，再檢查權限。
  - CSRF：比對 `csrf_hash`，只接受狀態變更請求。
  - 線上發邀請、撤銷他人憑證與 session、線上停權。
  - B-F06：目錄 TRUNCATE 與權限矩陣補驗。
- H02-F：
  - step-up（使用 `step_up_at`，挑戰綁操作摘要）。
  - 雙人核准持久化（B-F04）。
  - bootstrap 後段（B-F05）。
  - R6-F04：操作意圖確認。
