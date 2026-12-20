# K05 — API / DTO 契約慣例

> **R1 補修**：第一條縱切片提供**機讀契約**（OpenAPI 3.1 / JSON Schema）、冪等鍵 scope + request hash + TTL、分頁上限/穩定排序/錯誤 envelope 相容既有 `{code,message}`。
> 既有 `/api/*` 保持相容；route registry 與既有端點盤點由 H-03 協調。UI 不直接存取 DB。

## 1. 機讀契約（4 路徑草案，非完整縱切片）

- **檔案**：[`schemas/slice.openapi.json`](./schemas/slice.openapi.json)（OpenAPI 3.1）。**精確只定義 4 條路徑**（R3-F05：不冒稱完整縱切片）：
  `POST /quotes/{id}/versions/{v}/accept`、`POST /orders/{id}/payments`、`POST /inventory/reservations`、`GET /me/orders`。
- **未涵蓋**（見 `x-coverage.notCovered`，完成前標非接入）：詢價建立、報價建立/送出、`GET /orders/{id}`、`GET /work-orders/{id}`、**issue/release**（契約未完成）。整條詢價→交付鏈**不在**本機讀檔保證範圍內。
- 每端點含：route/method/actor、request/response schema、error、HTTP 狀態、欄位型別/nullable/enum；`ReserveRequest` oneOf 強制 itemId/lotId exactly-one 且非空、金額/數量 not-零、`PaymentCreate` 以 allOf/if-then 綁 kind↔direction↔refPaymentId、`OrderLifecycle` 以 `x-declaredButOutOfSlice` 明示排除未落地狀態。
- validator（`validate.test.mjs`）對 fixtures 與本 schema 做**最小真實欄位驗證**（非完整 OpenAPI lint）。

## 2. 版本化與路徑

- 新業務 API 掛 `/api/v2/...`；既有 `/api/*`（inquiries/works/admin/works/upload）**保持相容**。
- 複數名詞資源：`/api/v2/customers`、`/quotes`、`/quotes/:id/versions`、`/quotes/:id/versions/:v/accept`、`/orders`、`/orders/:id/payments`、`/work-orders`、`/inventory/reservations`、`/inventory/movements`、`/me/orders`（會員摘要）。
- 讀寫分離：UI → API → service → DB。

## 3. 錯誤 envelope（相容既有）

- 統一：`{ "error": string, "code": string, "details"?: object }`——**相容既有媒體 415 的 `{error,code}`**。
- 既有端點回 `{code,message}` 者：v2 gateway 層補 `error=message`、保留 `code`，不破壞既有消費端（相容轉接，非改既有實作）。
- HTTP：400 驗證、401 未認證、403 越權、404 不存在/無權見、409 衝突（冪等/版本/狀態）、422 商業規則、429 限流。

## 4. 冪等與併發（P1-6）

- 寫入冪等鍵 `Idempotency-Key` header **或**業務唯一鍵（如 accept 用 `acceptedQuoteVersionId`、reserve 用 `reservationId`）。
- **存鍵 scope ＝ (principal, operation, resource, idempotencyKey)**；`requestHash`（canonical body hash）**另存**比對：
  - 同存鍵同 `requestHash` → 回**同一結果**（200），不重複副作用。
  - 同存鍵不同 `requestHash` → **409**（同鍵不同 payload）。
  - 不同 principal / 不同 resource 的相同 idempotencyKey **互不相干**（不得跨主體命中）。
- **TTL 24h 僅限「安全重送」**；**持久金錢/庫存操作**另有**業務級唯一鍵**（如 `Order.quoteId` unique、`Payment` 業務鍵、`reservationId`），**TTL 到期後也不得重做**（冪等窗過期 ≠ 可重複扣款/扣料）。
- **每次重送仍重新驗權**（不因命中冪等而跳過 authz）。
- 交易原子寫入：副作用與冪等記錄同一 tx。
- 樂觀鎖：可變資源帶 `version`/`updatedAt`，衝突 409 要求重取。

## 5. 分頁 / 排序

- 分頁：`?page=&pageSize=`，`pageSize` **上限 100**（預設 20）；回 `{ items, page, pageSize, total }`。
- **穩定排序**：預設 `sort=createdAt:desc,id:desc`（含 tie-breaker `id`，避免分頁漂移）；排序欄位白名單。
- 過濾：白名單欄位，型別校驗。

## 6. DTO 分層（public / member / admin）

| 層級 | 可見 | 禁見 |
|---|---|---|
| public | 已發布 Work、公開媒體、分類、Gold Pulse 參考 | 任何客資/成本/內部備註/草稿/庫存細節 |
| member | **本人**經授權 Quote/Order/進度/證書/付款摘要 | 他人、內部成本/備註、admin 欄位 |
| admin/staff | 依 K06 角色 | 超出角色欄位仍遮罩 |

- 同資源三套 DTO（或欄位白名單投影）；內部成本/備註/客資不得出現在 public/無權限回應。
- 逐筆所有權：member 查詢綁 customerId/memberId，**不以 email/編號**（K06）。

## 7. Fixtures 與 contract tests

- 消費端（B/G）先寫 contract tests（對 schema 形狀/權限），用 fixture + mock provider，不等真 API；**mock 不進正式 runtime**。
- 契約變更：升版 + 影響清單 + 通知消費端共同測試，禁止默默改 DTO。

## 8. 相容盤點（待 H-03）

既有：`GET /api/works`、`/api/works/:id`、`POST /api/inquiries`、`admin/works` CRUD、`upload`、會員 `GET /inquiries`（**K06 §0 待退場**）。完整 route 樹盤點後於 H-03 API registry 登錄 v2 與既有相容矩陣；本包只提慣例 + 縱切片機讀 schema，不改既有實作。
