# WO-H02-K06-IDENTITY-01 · H02-B：員工身分資料模型（SQL 候選）

這是候選檔，不是 migration，不碰 main 的 Prisma schema。只在 CI 的拋棄式 PostgreSQL 驗收。

| 項目 | 內容 |
|---|---|
| 檔案 | `apps/backend/prisma/staff-identity/h02-b.sql`、`h02-pg-acceptance.mjs`；CI 為 `.github/workflows/h02-identity-db.yml` |
| 驗收 | PG18.7 與 PG16.16 皆 **75/75**（run 48652043146，HEAD ba757c7） |

## 1. 信任邊界

- **獨立 schema**：`identity`，擁有者是 `yy_identity_owner`。這個角色不能登入，只供離線維運時由管理者 SET ROLE 使用。
- **H02 服務**：以 `yy_identity_svc` 登入（LOGIN、NOINHERIT、沒有任何特權屬性）。本階段只給它 schema 的 USAGE，任何資料表都不能直接讀寫（B03）。之後的 C～F 只透過 SECURITY DEFINER 函式逐項開放最小能力。
- **一般後台 `yy_app`**：對 identity 沒有任何權限，連 schema 都用不了（B02）。
- **員工與顧客隔離**：identity 不引用任何 public（顧客）資料表（B05，安裝時自我檢查）。對外身分是 `user:stf_…`。
- **email 不作授權依據**（K06）：email 另外存在 `staff_contact`，只用於聯絡。

## 2. 資料表

| 表 | 重點不變量 |
|---|---|
| `staff` | id、建立者不可變；不可刪除；離職（offboarded）後不可復職（B40） |
| `staff_contact` | 只放聯絡用 email |
| `staff_credential` | passkey 公鑰與 credential_id 不可變；credential_id 全域唯一（B41）；sign_count 不可倒退，用來偵測複製憑證；只接受 ES256、EdDSA、RS256；只能撤銷，撤銷後凍結 |
| `webauthn_challenge` | 只存挑戰的雜湊；5 分鐘內有效；註冊與 step-up 挑戰必須綁定員工（B43） |
| `staff_session` | 只存識別碼的 SHA-256（B42）；絕對期限 ≤ 12 小時；活動時間不可超過絕對期限；CSRF 綁定不可變；撤銷後凍結；不可刪除 |
| `permission`、`role`、`role_permission` | 目錄執行期不可改，連擁有者也不行，只能在擁有者的 migration 中修改（B30）。角色是否敏感由它包含的權限推導（B31） |
| `staff_role` | 不可自授；敏感角色要第二人核准，核准者不能是授予者，也不能是被授予者；授予者須有 `identity.role.grant`，核准者須有 `identity.role.approve`；停權員工不能被授予；只能撤銷一次；不可刪改（B20～B27） |
| `audit` | 只能追加（不可 UPDATE、DELETE、TRUNCATE）；actor 必須是個人身分或系統，共用 admin key 不能成為身分（B44） |

所有守門函式都固定 search_path，且 pg_temp 放在最後（B50）。

## 3. 單人情境：離線 bootstrap（D3）

- **誰能做**：只有離線擁有者角色能以 `bootstrap:offline` 授予。即使是管理連線，沒有切換成擁有者也會被拒（B10）。
- **能給什麼**：只能給 `identity_admin` 或 `identity_approver`，不能直接給發布權（B11）。
- **何時能做**：只在該角色的關鍵權限目前「沒有任何在職持有者」時，才能 bootstrap（B11、B12）。
- **完成後**：線上沒有任何自我提權路徑。只有一位管理者時，他無法授予任何敏感角色，因為第二人核准規則擋住（B21）。必須另外以離線方式 bootstrap 一位不同的核准者。

## 4. 角色目錄（K06 遵循＋D4 增補提案，待核定）

**K06 角色**：staff_sales、staff_workshop、staff_inventory、admin。
- admin 只有 `identity.audit.read`，不會自動擁有發布、撤下、核准權限（B25）。
- 三個業務角色的細部權限屬於各業務模組，本 MVP 不定義。

**增補角色（D4 提案，待核定）**

| 角色 | 權限 |
|---|---|
| content_editor | `content.hero.edit`、`content.hero.asset.read` |
| content_publisher | `asset.read`、`asset.verify`、`publish`、`takedown` |
| identity_admin | 建立／停權員工、提出授予、撤銷他人 passkey 與 session、讀稽核 |
| identity_approver | 核准授予、讀稽核 |

**敏感權限**：素材核實、發布、撤下，以及所有身分管理類權限。

## 5. 尚未做（後續步驟）

- 函式層：註冊、登入、session、權限判定、授予流程。H02-C～F 會為 `yy_identity_svc` 開放這些函式，並寫入稽核。
- 服務權杖簽發與公鑰來源（H02-G）。
- Express 模組（不掛進正式組裝）。
