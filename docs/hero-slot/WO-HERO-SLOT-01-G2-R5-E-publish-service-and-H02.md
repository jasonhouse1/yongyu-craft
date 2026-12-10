# WO-HERO-SLOT-01 · G2-R5 R5-E：獨立發布服務隔離實作設計＋H02／K06 最小身分契約

> **G2-R6 修訂（取代本文部分內容）**：§3 的公鑰來源已定為 r6 唯讀函式（方案 B）；§4「由後台簽發、程序記憶體去重」改為「H02 簽發、DB 持久去重」；§7 的 T1～T3 說法有誤（T2「仍需總監核定」不成立）。以 `WO-HERO-SLOT-01-G2-R6-ENTRY.md` §1、§3、§4 為準。


> 性質：設計文件，**不含實作**。H02 全域實作需另開工作令核准；新服務、部署、費用仍 HOLD。
> 依據：發布服務契約 v2（`WO-HERO-SLOT-01-G2-R3-publish-service-contract.md`）、
> R4-C 身分盤點（`WO-HERO-SLOT-01-G2-R4-identity-inventory.md`）、SQL r5 候選（`apps/backend/prisma/site-media/r5.sql`）、
> WEB-GPT 於 issue #56 的 H02 設計裁定（留言 7594881517）。

## 1. 範圍與不做的事

| 本文件定義 | 本文件不做 |
|---|---|
| 發布／撤下服務的程序邊界、憑證分配、呼叫路徑、啟動自檢 | 寫任何服務程式碼、建 Railway 服務、改正式 DB |
| 與 SQL r5 角色的對應與交易規則 | 正式 migration（r5 仍是候選） |
| H02 最小資料模型、工作階段、權限字串、Hero 對接介面 | H02 登入頁、passkey 實作、CRM 等其他模組 |
| 威脅模型與殘餘風險 | 變更既有 `x-admin-key` 後台行為 |

## 2. 程序與憑證邊界

```
           ┌─────────────── 後台（apps/backend，yy_app）────────────────┐
瀏覽器 ──▶ │ H02 session → TrustedIdentity；草稿／送審／素材；代轉高風險請求 │
           └──────────┬───────────────────────────────┬──────────────────┘
                      │ 內部網路＋服務權杖（§4）          │
           ┌──────────▼──────────┐          ┌──────────▼──────────┐
           │ hero-publish 程序    │          │ hero-takedown 程序   │
           │ 憑證：entry_publish  │          │ 憑證：entry_takedown │
           │ 入口：publish/rollback│          │ 入口：takedown       │
           │ 驗：總監 Ed25519 核定 │          │ 驗：個人身分＋理由    │
           └──────────┬──────────┘          └──────────┬──────────┘
                      └──────── PostgreSQL r5 SECURITY DEFINER 入口 ┘
人工維運（不在線上）：yy_owner → site_media_set_key_status（撤銷／退役鑰匙）
```

| 程序 | 持有 | 不得持有 | 對應 DB 角色 |
|---|---|---|---|
| 後台 apps/backend | `DATABASE_URL`（yy_app）、H02 session 驗證 | 兩個入口憑證、核定私鑰 | yy_app |
| hero-publish | `HERO_PUBLISH_DATABASE_URL`、H02 服務權杖公鑰 | yy_app／takedown／owner 憑證、核定私鑰 | yy_media_entry_publish |
| hero-takedown | `HERO_TAKEDOWN_DATABASE_URL`、H02 服務權杖公鑰 | yy_app／publish／owner 憑證 | yy_media_entry_takedown |
| 總監核定端 | Ed25519 核定私鑰（離線） | 任何 DB 憑證 | — |

**兩個入口是兩個程序**，不是同一程序裡的兩個連線池：同程序被攻破就等於同時拿到發布與撤下能力，違反 r5 的分權目的。程式碼可共用一個套件，但必須是兩個獨立的啟動入口，各自只讀自己的環境變數。

### 2.1 程式碼隔離（實作時的守門）

- 位置：`apps/backend/src/modules/site-media-entry/`，兩個入口 `publish-server.ts`、`takedown-server.ts`。
- 匯入圖守門（沿用 R4-E `production-assembly.test.ts` 的掃描器）：
  - `src/server.ts`（後台）的匯入圖**不得**包含 `site-media-entry/`。
  - `publish-server.ts` 的匯入圖**不得**包含 takedown 模組，也不得讀 `DATABASE_URL`／`HERO_TAKEDOWN_DATABASE_URL`；反之亦然。
  - 兩入口都不得匯入 `testing/`。
- 不用 Prisma：只呼叫三個 SQL 函式，使用 `pg` 直接連線，減少相依與攻擊面。

### 2.2 啟動自檢（任一不符就拒絕啟動，exit 1）

1. 連線 URL 的使用者必須**等於**預期角色（`current_user = session_user = 'yy_media_entry_publish'` 或 takedown）。
2. `has_function_privilege` 必須與 r5 矩陣完全一致：自己的入口有 EXECUTE，另一方入口、`site_media_set_key_status`、`site_media_check_approval` 都沒有。
3. `pg_has_role` 不得是 yy_owner、yy_media_publisher、yy_app、另一入口角色的成員；`rolsuper`、`rolbypassrls`、`rolcreaterole`、`rolinherit` 必須為 false。
4. `NODE_ENV=production` 時，不得存在 `DATABASE_URL`、另一入口的 URL、`ADMIN_SECRET_KEY` 等非本程序變數（避免部署時誤注入）。
5. 自檢結果只記去敏摘要（角色名、通過與否），不得輸出連線字串。

### 2.3 交易規則（對齊 r5 隔離守門）

- 每次入口呼叫都包在明確交易：`BEGIN ISOLATION LEVEL READ COMMITTED; SELECT * FROM site_media_publish(...); COMMIT;`。
- 不依賴角色預設；即使程式寫錯成其他隔離等級，r5 的 `check_approval` 也會以 P0403 拒絕（R5-23／R5-24 已在 CI 驗證）。
- 一個請求只呼叫一個入口；不在同一交易內混其他查詢（避免先取到舊快照）。
- SQLSTATE 對應：P0409 → 409、P0403 → 403、P0422 → 422、42501 → 500 並告警（代表部署權限錯置）。

## 3. 服務 API（內部網路，不對外）

| 程序 | 端點 | 輸入 | 服務端驗證（全過才呼叫 DB） |
|---|---|---|---|
| publish | `POST /v1/publish` | slotKey、versionId、expectedLock、expectedGeneration、核定 JSON、服務權杖 | 服務權杖（§4）有 `content.hero.publish` 且 `mfaFresh`；Ed25519 驗章（公鑰由 DB 入口回傳的 keyId 對應；服務只讀 settings 的環境名）；核定欄位與目標一致 |
| publish | `POST /v1/rollback` | slotKey、sourceVersionId、expectedLock、expectedGeneration、核定、服務權杖 | 同上（action＝rollback） |
| takedown | `POST /v1/takedown` | slotKey、expectedLock、reason、服務權杖 | 服務權杖有 `content.hero.takedown` 且 `mfaFresh`；理由 1–500 字；**不需核定** |

- 回應只含 `{ lockVersion, publishGeneration }` 或 `{ code, message }`；不回傳任何資料庫內部錯誤字串。
- DB 入口仍保留 nonce 唯一、版本狀態不變量、稽核寫入（縱深防禦）；服務不保存狀態。
- 公鑰讀取：發布角色依 r5 **讀不到**公鑰表。驗章所需公鑰改由「核定端發布到設定檔的公鑰清單」提供，並與 DB 內 keyId 交叉比對（DB 入口再檢查撤銷狀態）。這是 r5 最小權限的直接後果，實作時二擇一：(a) 公鑰清單隨部署注入；(b) r6 增加只回傳 `(keyId, publicKey, revoked)` 的 SECURITY DEFINER 讀取函式給發布角色。建議 (b)，避免兩份來源不一致；需另核。

## 4. 後台 → 入口程序的服務權杖

- 由後台在 H02 session 驗證通過後簽發；**不轉送瀏覽器 cookie**。
- 格式：Ed25519 簽章的短效權杖，欄位 `{ aud: "hero-publish" | "hero-takedown", sub: "user:<staffId>", perms: [...], mfaAt, iat, exp, jti }`。
- `exp - iat ≤ 60 秒`；`aud` 必須等於接收程序；`jti` 在入口程序記憶體內 5 分鐘去重。
- ~~簽章私鑰只在後台~~（R6 改為只在 H02；後台不持有）。入口程序只有公鑰。外洩影響以 R6-ENTRY §4 T3 為準。
- `sub` 一律 `user:` 前綴（r4 撤下入口要求 `p_actor LIKE 'user:%'`）；`x-admin-key` 永遠無法取得服務權杖。

## 5. H02／K06 最小身分契約

### 5.1 已核定原則（WEB-GPT，issue #56 留言 7594881517）

| 事項 | 裁定 | 本契約落點 |
|---|---|---|
| 員工身分與顧客會員 | 完全分離 | 獨立資料表、獨立 cookie 名稱與路徑；顧客 session 永不可換成員工身分 |
| 員工登入 | Passkey 優先 | `StaffCredential.kind = passkey` 為預設；密碼＋TOTP 僅過渡 |
| 共用 Admin Key | 過渡保留，逐步退役 | §5.5 |
| Session | 可撤銷的伺服器端工作階段 | `StaffSession` 表；cookie 只放不透明 id |
| 高風險操作 | 近期 MFA，暫定 10 分鐘 | `mfaFresh = now - session.mfaAt ≤ 10 分鐘` |
| 內容編輯與發布 | 不同權限 | `content.hero.edit` ≠ `content.hero.publish` |
| 私有素材讀取與核實 | 不同權限 | `content.hero.asset.read` ≠ `content.hero.asset.verify`（本文件新增拆分） |
| 緊急撤下 | 獨立授權 | `content.hero.takedown` 單獨授予 |
| 管理員權限 | 不自動擁有發布資格 | admin 角色不含 publish／takedown；須明確授予且稽核 |
| 身分系統範圍 | H02／K06 全站共用 | 權限字串採 `<領域>.<資源>.<動作>`，供 CRM、工坊、庫存、財務共用 |

### 5.2 資料模型（最小，未建 migration）

```
Staff            id, displayName, contactEmail(唯一), status(active|suspended|offboarded), createdAt
StaffCredential  id, staffId, kind(passkey|password_totp), publicKeyOrSecretRef, signCount, createdAt, revokedAt
StaffSession     id(不透明 256-bit), staffId, createdAt, lastSeenAt, idleExpiresAt, absoluteExpiresAt,
                 mfaAt, revokedAt, revokedReason, uaHash, ipPrefix（去識別）
Role             key, description
RolePermission   roleKey, permission
StaffRole        staffId, roleKey, grantedBy, grantedAt, revokedBy, revokedAt
StaffAudit       id, staffId, action, actor, target, at, detail(去敏)
```

- 與顧客會員（既有 User 等）**不共用表、不共用 id 空間**；外鍵不得交叉。
- `StaffCredential` 不存任何可直接登入的明文；passkey 存公鑰與簽章計數（防複製）。

### 5.3 工作階段

- Cookie：`yy_staff_sid`，`HttpOnly; Secure; SameSite=Strict; Path=/admin`；值只有 session id。
- 期限：閒置 30 分鐘、絕對 12 小時（可調）；每次請求更新 `lastSeenAt`。
- 撤銷：登出、停權、撤銷角色、撤銷憑證時，立即把該員所有 session 設 `revokedAt`；驗證時每次查表，不用無狀態權杖。
- Step-up：高風險動作前要求 passkey 再驗證，成功後更新 `mfaAt`。
- CSRF：SameSite=Strict＋變更型請求要求自訂標頭（例如 `x-yy-staff-csrf`，值與 session 綁定）。

### 5.4 權限字串（Hero 部分）與 TrustedIdentity 對接

| 權限 | 意義 | 高風險 |
|---|---|---|
| `content.hero.edit` | 上傳素材、標點、存草稿、送審 | 否 |
| `content.hero.asset.read` | 讀私有素材預覽 | 否 |
| `content.hero.asset.verify` | 核實／否決素材來源 | 是 |
| `content.hero.publish` | 發布、回退（另需總監核定） | 是 |
| `content.hero.takedown` | 緊急撤下（免核定） | 是 |

Hero 端只看這個介面（實作時擴充現有 `TrustedIdentity`，不另建 Hero 專用登入）：

```ts
interface TrustedIdentity {
  id: `user:${string}`;
  canEditHero: boolean;        // content.hero.edit
  canReadPrivateAsset: boolean; // content.hero.asset.read
  canVerifyAsset: boolean;     // content.hero.asset.verify
  canPublishHero: boolean;     // content.hero.publish
  canTakedown: boolean;        // content.hero.takedown
  mfaFresh: boolean;           // now - mfaAt ≤ 10 分鐘
}
```

- 高風險動作缺 `mfaFresh` → 403 `HERO_MFA_REQUIRED`（前端導向 step-up）。
- 現有程式 `canVerifyAsset` 同時管「讀預覽」與「核實」；H02 上線時拆成兩個欄位。在此之前維持現狀。

### 5.5 共用 Admin Key 退役步驟

1. 現在：`x-admin-key` 只能做既有後台功能，**永不產生個人身分**；Hero 高風險動作維持 503。
2. H02 上線：後台新增員工登入；`x-admin-key` 僅保留給尚未遷移的頁面，並加使用告警。
3. 逐頁遷移到 H02 權限檢查；每遷移一頁就從 admin-key 白名單移除。
4. 白名單清空後移除 `ADMIN_SECRET_KEY`；改以比對時間固定的方式處理殘留期（R4-C 已指出現行比較非時間固定）。

## 6. 實作切分建議（供另開工作令）

| 順序 | 工作 | 依賴 | 驗收 |
|---|---|---|---|
| 1 | r5 轉正式 migration（含上線順序） | 本輪 r5 CI 通過＋核准 | 正式 DB 備份、乾跑、回滾腳本 |
| 2 | H02 資料模型＋session＋passkey | 另開 H02 工作令 | 威脅模型逐項測試、顧客／員工隔離測試 |
| 3 | hero-publish／hero-takedown 兩程序 | 1、2 | 啟動自檢、匯入圖守門、CI 真角色連線 |
| 4 | 後台改用 H02 resolver＋服務權杖 | 2、3 | 既有 503 路徑轉為 403／200 的完整矩陣 |
| 5 | admin key 退役 | 4 | 白名單清空、告警歸零 |

## 7. 威脅模型

| # | 威脅 | 現在（r4） | r5＋本設計後 | 殘餘 |
|---|---|---|---|---|
| T1 | 後台（yy_app）被攻破 | 可呼叫發布入口（仍需核定） | 三入口皆 permission denied（R5-10） | 可改草稿；發布仍需核定與發布程序 |
| T2 | 發布程序被攻破 | — | 只能發布／回退，且每次需有效未撤銷的總監核定；不能撤下、不能改鑰匙（R5-13／R5-16） | 可延遲或拒絕發布（可用性） |
| T3 | 後台服務權杖私鑰外洩 | — | 可偽造服務權杖，但發布仍需總監 Ed25519 核定；撤下可被濫用 | 撤下濫用＝首頁回預設圖；稽核＋告警＋輪替權杖鑰匙 |
| T4 | 撤下程序被攻破 | — | 只能撤下（R5-15／R5-16）；不能發布任何內容 | 可用性攻擊，同 T3 |
| T5 | 總監核定私鑰外洩 | 撤銷靠 R4-A 鎖 | yy_owner 撤銷；交易隔離守門避免舊快照放行（R5-20～R5-24） | 撤銷前已發布的內容須人工回退；公開讀取回報 keyRevoked |
| T6 | 呼叫端以 RR／SERIALIZABLE 繞過撤銷 | 理論可行（沿用舊快照） | 入口內檢查實際隔離等級，拒絕（R5-23／R5-24） | 無 |
| T7 | 暫存表遮蔽公鑰／設定 | yy_app 已驗證不可 | 發布角色亦驗證不可（R5-30） | 無 |
| T8 | 核定重放 | nonce 唯一 | 同左 | 無 |
| T9 | 員工 session 被竊 | 無個人身分 | 可撤銷 session、閒置逾時、高風險需 10 分鐘內 passkey | 10 分鐘窗口內的即時劫持；靠裝置綁定 passkey 降低 |
| T10 | 顧客帳號提權成員工 | — | 表、cookie、id 空間完全分離 | 無共用路徑 |
| T11 | 管理員濫權 | admin key 即全權 | admin 不含發布／撤下；授予須稽核 | 能授予權限的人仍可自我授予 → 授予需第二人核准（H02 工作令定） |
| T12 | 部署誤注入他方憑證 | — | 啟動自檢拒絕（§2.2） | 無 |

## 8. 待決（需 PO／WEB-GPT）

1. 發布角色取得公鑰的方式：§3 的 (a) 部署注入 或 (b) r6 唯讀函式（建議 b）。
2. 服務權杖簽章鑰匙的保管與輪替週期。
3. T11：員工角色授予是否需要第二人核准。
4. 兩個入口程序的部署形態（同一 Railway 服務兩個程序，或兩個服務）——涉及新服務與費用，仍 HOLD。
