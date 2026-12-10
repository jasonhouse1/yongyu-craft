# WO-HERO-SLOT-01 · G2-R4 R4-C：可信個人身分與權限盤點（H02／K06）

> 狀態：**盤點＋契約提案（設計，不實作）**。依 G2-R3 裁定：身分系統納入 H02／K06 共用權限架構，不為首頁主視覺另建登入。
> 資料來源：origin/main `930473b`、契約分支 `docs/v2-domain-contracts`（K06 DRAFT）。只讀，未改動其他分支／worktree。

## 1. 現況盤點（事實）

| 項目 | 現況 | 位置 | 對 Hero 的意義 |
|---|---|---|---|
| 後台驗證 | **單一共用密鑰** `x-admin-key` ＝ `ADMIN_SECRET_KEY` | `apps/backend/src/shared/middleware/admin-auth.middleware.ts` | 無法分辨「誰」，不能當個人身分 |
| 密鑰比對 | `key !== process.env.ADMIN_SECRET_KEY`（**非定時比對**） | 同上 | 次要弱點，建議改 `timingSafeEqual`（另案） |
| 員工帳號／角色模型 | **不存在**（schema 只有 Member，無 Staff／Role／Permission） | `apps/backend/prisma/schema.prisma` | 個人身分無資料來源 |
| 會員驗證 | Bearer JWT（顧客），無角色、無 MFA | `member-auth.middleware.ts` | 顧客身分，**不得**用於後台權限 |
| K06 角色 | guest／member／staff_sales／staff_workshop／staff_inventory／admin（DRAFT） | K06 §1、§3 | 沒有內容管理／主視覺權限 |
| H-02 | 規劃「admin_key 退役為個人帳號」，尚無契約檔 | K06 README、slice.openapi.json | 本盤點提出 H02 身分底座最小契約 |
| Hero 身分介面 | `IdentityResolver` → `TrustedIdentity { id, canPublishHero, canVerifyAsset }`；正式組裝為 `identityUnavailable`（恆 null → 503） | `site-media.service.ts`、`site-media.controller.ts` | 介面已就緒，只缺可信來源 |

## 2. 缺口

1. 沒有個人員工帳號、登入、工作階段、撤銷。
2. 沒有權限模型（只有「持有共用密鑰＝全部權限」）。
3. 沒有 MFA；高風險動作（發布、撤下、核實素材）無二次確認。
4. 稽核的 actor 只能寫 `admin-key:request:<id>`，不可歸責到人。
5. K06 沒有內容管理類權限，Hero 的三種能力無處對應。

## 3. 契約提案（H02 身分底座，最小可用）

### 3.1 資料模型（草案，未建 migration）

```
Staff            id, displayName, email(唯一,僅聯絡), status(active|suspended|offboarded), createdAt
StaffCredential  staffId, kind(passkey|password+totp), secretRef, createdAt, revokedAt
StaffSession     id, staffId, createdAt, expiresAt, lastSeenAt, revokedAt, mfaAt, ip/ua 摘要（PII 遮罩）
Role             key（staff_sales|staff_workshop|staff_inventory|content_editor|content_publisher|admin）
RolePermission   roleKey, permission
StaffRole        staffId, roleKey, grantedBy, grantedAt, revokedAt（授予與撤銷皆稽核）
```

### 3.2 權限字串（K06 增補候選）

| 權限 | 意義 | 建議角色 | 高風險（需近期 MFA） |
|---|---|---|---|
| `content.hero.edit` | 登錄素材、存草稿、送審 | content_editor | 否 |
| `content.hero.asset.verify` | 素材來源核實／否決、讀私有預覽 | content_editor（資深）、content_publisher | 是 |
| `content.hero.publish` | 發布、回退（另需總監 Ed25519 核定） | content_publisher | 是 |
| `content.hero.takedown` | 緊急撤下（免核定） | content_publisher、admin | 是 |

- 撤下與發布**分開授予**（對應發布服務契約 v2 §5a 的 DB 角色分離）。
- admin **不自動**擁有 `content.hero.publish`；須明確授予並稽核（K06「admin 非任意存取」）。

### 3.3 Hero 對接方式（不改 Hero 服務契約）

```
StaffSession（cookie，HttpOnly+Secure+SameSite=Strict）
  → H02 resolver：驗 session 未過期未撤銷、Staff active、取有效 StaffRole→permissions
  → TrustedIdentity { id: "user:<staffId>", canVerifyAsset, canPublishHero, canTakedown, mfaFresh }
```

- `id` 一律 `user:` 前綴（r4 緊急撤下入口已要求 `p_actor LIKE 'user:%'`）。
- 授權只由 session 推導，不信任請求中的任何 identity／approvedBy 欄位（既有測試已覆蓋）。
- 高風險動作要求 `mfaFresh`（例如 10 分鐘內完成 MFA），否則 403 `HERO_MFA_REQUIRED`。
- 需在 `TrustedIdentity` 增加 `canTakedown`、`mfaFresh` 兩欄（R4 後續工作；目前 takedown 沿用 canPublishHero）。

### 3.4 過渡期

- `x-admin-key` 保留給既有後台功能，但**永不產生個人身分**；Hero 高風險動作在 H02 上線前維持 503。
- H02 上線後，Hero 正式組裝改用 H02 resolver；`identityUnavailable` 保留為「H02 未設定」時的安全預設。

## 4. C 段（後台對位工具）的隔離測試身分規則

依裁定「C 段只能使用隔離測試身分、合成素材及測試介面」：

1. 測試身分只存在於測試程式與本機 dev 啟動器（例如 `testing/` 目錄下的 resolver），**不得**被 `createDefaultSiteMediaRouters`（正式組裝）引用。
2. 加一條守門測試：正式組裝模組的匯入圖中不得出現 `testing/`（防止模擬身分帶入正式組裝）。
3. 合成素材以 sharp 產生，不使用真實商品照。

## 5. 待決（需 PO／WEB-GPT）

1. 憑證型態：passkey 優先，或 password+TOTP 起步。
2. 角色清單是否採用 `content_editor`／`content_publisher` 兩個新角色。
3. MFA 新鮮度時窗（建議 10 分鐘）。
4. H02 的負責人與排程（屬共用底座，不由 Hero 工作令實作）。
5. `x-admin-key` 改定時比對是否另開小工單先修。
