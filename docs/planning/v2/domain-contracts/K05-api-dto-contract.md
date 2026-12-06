# K05 — API / DTO 契約慣例

> 既有 `/api/*` 保持相容；本契約定**慣例**，實際 route registry 與既有端點盤點由 H-03 協調。UI 不直接存取 DB。

## 1. 版本化與路徑

- 新業務 API 掛 `/api/v2/...`；既有 `/api/*`（inquiries、works、admin/works、upload…）**保持相容不破壞**。
- 資源命名複數名詞：`/api/v2/customers`、`/quotes`、`/quotes/:id/versions`、`/orders`、`/orders/:id/payments`、`/work-orders`、`/inventory/items`、`/inventory/movements`、`/media-assets`。
- 讀寫分離：UI → API → service → DB；前端不碰 DB。

## 2. Request / Response / Error

- 成功：`200/201`；body 為 DTO（見 §4）。
- 錯誤統一 envelope：`{ error: string, code: string, details?: object }`（沿用既有媒體 415 的 `{error,code}` 風格）。
- HTTP 狀態：400 驗證、401 未認證、403 越權、404 不存在/無權見、409 衝突（冪等/版本/狀態不允許）、422 商業規則、429 限流。
- 分頁：`?page=&pageSize=`（或 cursor）；回 `{ items, page, pageSize, total }`；排序 `?sort=field:asc`；過濾白名單欄位。

## 3. 冪等與併發

- 寫入冪等鍵：`Idempotency-Key` header **或** 業務唯一鍵（如 `acceptedQuoteVersionId`）；重送回**同一結果**、不重複副作用（K03）。
- 樂觀鎖：可變資源帶 `version`（或 `updatedAt`）；衝突回 `409`，要求重取。
- 冪等 scope：同一 key 綁資源+操作，避免跨資源誤判。

## 4. DTO 分層（public / member / admin）

| 層級 | 可見 | 禁見 |
|---|---|---|
| **public** | 已發布 Work、公開媒體、分類、Gold Pulse 參考 | 任何客資、成本、內部備註、草稿、庫存細節 |
| **member** | **自己**經授權的 Quote/Order/進度/證書 | 他人資料、內部成本/工作備註、admin 欄位 |
| **admin** | 營運所需（依角色矩陣 K06） | 超出角色的欄位仍遮罩 |

- 同一資源三套 DTO（或欄位白名單投影）；**內部成本、備註、客資不得出現在 public/無權限回應**。
- 逐筆所有權：member 查詢一律以 `customerId/memberId` 綁定，**不以 email/編號**直接取（K06）。

## 5. Fixtures 與 contract tests

- 每端點附 request/response 範例 + 合成 fixture（`fixtures/`）。
- B/G 等消費端先寫 **contract tests**（對 DTO 形狀/權限），用 fixture + mock provider 開發，不等真 API；**mock 不進正式 runtime**。
- 契約變更：升版 + 影響清單 + 通知消費端共同測試，**禁止默默改 DTO**。

## 6. 相容與既有端點（待 H-03 盤點）

- 既有：`GET /api/works`、`GET /api/works/:id`、`POST /api/inquiries`、`admin/works` CRUD、`upload`（x-media-upload / admin_key）。
- 盤點完整 route 樹後，於 H-03 的 API registry 登錄 v2 端點與既有端點相容矩陣；本包只提契約慣例，不改既有實作。
