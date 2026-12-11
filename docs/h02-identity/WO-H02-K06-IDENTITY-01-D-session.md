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

## D 補強（回應 654c5db 聯合核定 D-F01～D-F04）

驗收 commit：8a16c54＋2 個小修（最後 HEAD 見分支）；CI run 48747067726 雙版本全綠。

| 項目 | 處置 | 驗收 |
|---|---|---|
| D-F01 死鎖 | 全域鎖定順序 challenge → enrollment → staff → credential → session。`staff_lock(id, exclusive)`：同員工多列操作（全部登出、撤銷憑證、停權）取員工列 FOR NO KEY UPDATE（與 UPDATE staff.status 同級），單列操作取 FOR SHARE。`session_lock`、`passkey_login_finish`、`credential_revoke_core` 全部改為先鎖員工。跨員工操作（H02-E）依 id 遞增取鎖。 | D22 驗證×停權（5 輪）、兩裝置同時全部登出（5 輪）、D23 兩裝置交叉互撤憑證、D24 驗證×離線撤銷×登入：零死鎖、零逾時 |
| D-F02 鎖後時效 | 所有鎖取得後才讀 `clock_timestamp()`；註冊與登入在鎖後再檢查挑戰與邀請期限。`txn_guard()`：只允許 READ COMMITTED、statement_timeout 必須介於 1ms～15s；每個服務入口函式 `lock_timeout=3s`。 | D19 等待列鎖期間跨過閒置期限 → 過期；C29／D18 RR、SERIALIZABLE、無 statement_timeout 皆拒絕 |
| D-F03 登入綁定／CSRF | 登入挑戰 `binding` 改為必填：預登入瀏覽器 token（`__Host-yy_staff_prelogin`）的雜湊；登出、全部登出、撤銷 passkey 一律比對 CSRF 雜湊（缺少／錯誤／跨 session 皆拒並稽核）；撤銷 passkey 另需 5 分鐘內 step-up，H02-F 前 fail-closed。 | C28、D20、D21、單元測試 |
| D-F04 證據 | 真交錯以獨立連線＋`pg_stat_activity` 確認對方正在等列鎖作同步點（D10 兩方向）；寫入失敗整筆回滾（D16）；身分混用（D17：顧客 JWT、Admin Key、CSRF token）；稽核掃描所有測試 token 及任何 64 位十六進位字串（D15）。 | 如左 |
| CI 守門 | `pnpm install --frozen-lockfile`；strict tsc（模組＋驗收腳本）；匯入圖守門（模組未掛入正式組裝、不匯入會員／admin-auth／Prisma、正式碼不匯入測試工具）；精確數量 B 85、C 53、D 41、單元 43。 | workflow |

仍未做：真實 HTTP Cookie／Origin 驗收（隨 H02-E 路由層）。
