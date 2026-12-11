# WO-H02-K06-IDENTITY-01 · H02-E：RBAC、CSRF、線上管理入口

分支 `feat/h02-k06-identity-mvp`（隔離 MVP；未掛入正式 server、未合併、未部署、無 migration）。
CI run 48749718377：PostgreSQL 18.7（驗收依據）與 16.16（相容）皆通過——B 87/87、C 53/53、D 41/41、E 39/39、單元 55/55，
並有 frozen lockfile、strict 型別檢查、匯入圖守門、精確數量守門。

## 1. 原則

- **操作者只由 session 推導。** 資料庫函式與服務層都沒有「我是誰」的輸入（actor、staffId、role、permission）。HTTP 層只從 `__Host-yy_staff_session` Cookie 取 session，不讀本文、查詢字串或自訂標頭。
- **預設拒絕。** 沒有對應權限就拒絕。權限檢查以 `FOR SHARE` 鎖住授予列（`staff_role`），撤銷角色的交易必須等它結束，所以權限檢查和寫入在同一交易、同一組鎖下完成（E-08）。
- **CSRF。** 狀態變更請求要同時通過兩道檢查：
  - HTTP 層：Origin 必須在精確允許清單內，有送 Sec-Fetch-Site 時必須是 same-origin。
  - 資料庫層：比對 `X-YY-Staff-CSRF` 的雜湊和該 session 的 csrf_hash。
- **敏感權限要有 step-up 授權單。**
  - 授權單綁定 session 和資料庫自己算出的 `op_digest(action, target)`，5 分鐘內有效，只能用一次。
  - 授權單只能由 H02-F 的 step-up 流程發出；本步沒有任何入口能發，所以敏感操作在 H02-F 完成前一律 fail-closed。
  - 驗收由擁有者直接寫入授權單來模擬 H02-F，只用來證明放行路徑和一次性。
- **一般判定入口 `rbac_authorize`** 只接受非敏感權限；敏感權限一律拒絕，必須走專用入口。

## 2. 開放給 yy_identity_svc 的函式（H02-E 新增 6 個，總計 16 個）

| 函式 | 權限 | 說明 |
|---|---|---|
| `rbac_authorize(session, csrf, permission, state_changing)` | 非敏感 | 給其他模組的路由守門用；狀態變更必須帶 CSRF |
| `staff_whoami(session)` | — | 回傳目前登入者和權限清單，只供介面顯示 |
| `staff_enrollment_issue(session, csrf, target, token_hash)` | identity.staff.manage＋step-up | 只能邀請從沒綁過 passkey 的在職員工；舊邀請一併作廢；邀請 token 只回傳一次 |
| `staff_set_status(session, csrf, target, suspended\|offboarded)` | identity.staff.manage＋step-up | 不能對自己；線上不能復權；停權會串聯撤銷對方全部 session |
| `staff_sessions_revoke(session, csrf, target)` | identity.session.revoke＋step-up | 不能對自己（自己用 logout_all） |
| `credential_revoke_other(session, csrf, credential_pk)` | identity.credential.revoke＋step-up | 不能撤自己的憑證；同交易撤銷以該憑證建立的 session |

內部（不授權給任何角色）：
- `authorize`：session → CSRF → 權限（鎖授予列）→ 敏感權限消耗授權單。
- `staff_lock_pair`：跨員工依 id 遞增取鎖，目標員工排他。
- `op_digest`。

## 3. 鎖定順序（延續 D-F01）

1. 一次性挑戰可以最先消耗，之後不會再等它。
2. 接著是員工列；超過一列時依 id 遞增取鎖。
3. 然後才是這些員工名下的列，依序為 enrollment → credential → session → staff_role → step_up_grant。

本步把註冊流程也改成先鎖員工再鎖邀請，避免與「發新邀請時作廢舊邀請」形成反向等待。
E17 實測兩位管理者同時互相停權：依 id 序序列化，恰好一方成功，另一方的 session 已隨停權失效，沒有死鎖。

## 4. B-F06

- 12 張身分表都有 `BEFORE TRUNCATE` 守門，擁有者也不能 TRUNCATE（E-10 逐表實測）。
- 安裝時的自我檢查會檢查整個權限矩陣：
  - 服務帳號能執行的函式恰為允許清單。
  - PUBLIC 和 yy_app 都不能執行任何身分函式。
  - SECURITY DEFINER 函式全部由擁有者持有，固定 search_path，並帶 lock_timeout。
  - 每張表都有 TRUNCATE 守門，服務帳號對任何表都沒有直接權限。

## 5. HTTP 層（`staff-identity.router.ts`，未掛載）

| 路由 | 說明 |
|---|---|
| POST `/register/begin`、`/register/finish` | 憑邀請綁定 passkey |
| POST `/login/begin`、`/login/finish` | 預登入 Cookie 綁定挑戰；完成後清除預登入 Cookie、設定 session Cookie，本文只回 CSRF token |
| GET `/me` | 目前登入者 |
| POST `/logout`、`/logout-all`、`/credentials/:pk/revoke-own` | 本人操作 |
| POST `/staff/:id/enrollment`、`/staff/:id/status`、`/staff/:id/sessions/revoke`、`/credentials/:pk/revoke` | 管理操作 |

- `requireStaffPermission(access, permission)`：給其他模組使用的非敏感權限守門。
- 所有回應都帶 `Cache-Control: no-store`。錯誤一律使用通用訊息；登入失敗不透露帳號是否存在。
- 同名 Cookie 出現兩次時視為不存在（防 cookie tossing）。

## 6. 強制 QA 對照

| 編號 | 驗收 | 證據 |
|---|---|---|
| E-01 | 無有效 session 一律拒絕 | E 驗收 E-01（含顧客 JWT、Admin Key 標頭）；單元測試 |
| E-02 | 偽造 actor／staffId 不得改變操作者 | 本文和標頭偽造全部無效，稽核操作者為 session 本人；單元測試 |
| E-03 | 無對應權限一律拒絕 | E-03 |
| E-04 | admin 不自動取得發布、撤下權限 | E-04（也不含核准權限） |
| E-05／E-06 | 發布與撤下分權 | E-05、E-06 |
| E-07 | 停權或撤銷角色後權限失效 | E-07 |
| E-08 | 權限檢查與敏感寫入同交易重新驗證 | 雙向真交錯（以 pg_stat_activity 作同步點） |
| E-09 | CSRF 缺少、錯誤、跨 session 使用均拒絕 | 另含外站 Origin、無 Origin、跨站 fetch metadata；被拒的請求不會消耗授權單 |
| E-10 | 目錄 TRUNCATE 與直接寫入拒絕 | 12 張表逐一驗證；把敏感權限改成非敏感也被拒；服務帳號不能寫授權單 |
| E-11 | SECURITY DEFINER 權限矩陣 | 安裝時自我檢查＋驗收 |
| E-12 | 未完成 step-up 不得放行 | 以下五種情況全部拒絕；授權單一次性 |

E-12 涵蓋的拒絕情況：
- 沒有授權單。
- 授權單綁別的目標。
- 授權單綁別的動作。
- 授權單已過期。
- 授權單屬於同一人的另一個 session。

另有：
- 真 HTTP Cookie 屬性（E01）。
- 登入 CSRF（E19）。
- 線上停權、撤銷他人 session 或 passkey、首次邀請的完整放行路徑（E13–E16）。
- 稽核不含任何 token 或雜湊（E20）。

## 7. 未做與交給 H02-F

- step-up 儀式本身：以 passkey 重新驗證，並由資料庫發出綁定操作摘要的授權單。
- 可信操作意圖（R6-F04）。
- 敏感角色授予的持久化申請與核准證據（B-F04）。
- 既有員工帳號復原與復權（雙人核准）。
- B-F05 後段：獨立離線入口、核准者必須是不同自然人。
- `session_revoke_own_credential` 目前使用 session 的 step_up_at，F 會改成統一使用授權單。
- 速率限制、正式掛載和 cutover：仍為 HOLD。
