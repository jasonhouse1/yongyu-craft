# K02 — 資料與 ID（ERD / 資料字典 / 候選模型）

> 重用既有模型，**禁止另造重複 Order/Work/Member**。候選新模型僅為契約設計，**本包不改 schema.prisma**。
> 落地 FK/migration 由 H（單一整合責任人）在 #43 修復後串行執行。

## 1. 身分與營運分離（鐵則）

- `Member`＝**登入身分**（既有）。`Customer`＝**營運客戶**（候選新模型）。兩者分離。
- 匿名 `Inquiry` 先掛 `Customer`（可無 Member）；會員驗證後以明確授權連結 `Customer.memberId`。
- **不得以 email 相同自動授權**（K06）；合併為人工流程（候選 `CustomerMergeLog`）。

## 2. 核心 ERD（候選；mermaid）

```mermaid
erDiagram
  Member ||--o| Customer : "verified link (memberId nullable)"
  Customer ||--o{ Inquiry : has
  Customer ||--o{ Quote : for
  Inquiry ||--o{ Quote : "converts to"
  Quote ||--o{ QuoteVersion : versions
  QuoteVersion ||--o{ QuoteLine : lines
  QuoteVersion ||--o| Order : "accepted creates"
  Order ||--o{ OrderLine : lines
  Order ||--o{ Payment : payments
  OrderLine ||--o{ WorkOrder : "fulfilled by"
  WorkOrder ||--o{ StockMovement : "issues/returns (via E)"
  InventoryItem ||--o{ StockMovement : moves
  MaterialLot ||--o{ StockMovement : moves
  Work ||--o| InventoryItem : "optional public mapping"
  Order ||--o{ ServiceCase : "after-sales"
  InventoryItem ||--o| Certificate : has
  MediaAsset }o--o{ Work : "referenced by (via F)"
```

> 關聯皆為**候選**；實際基數/nullable/owner 見下表。E（庫存）是 `StockMovement` 唯一寫入者，D（工坊）是 `WorkOrder` 唯一寫入者，C（銷售）是 `Quote/Order/Payment` 唯一寫入者。

## 3. 候選新模型 — 資料字典（摘要）

> 金額一律 `Decimal(14,2)` + `currency`（見 K04）。時間 UTC 儲存。所有狀態見 K03。owner＝唯一寫入路線。

### C 路線（owner: C 銷售核心）

**Customer**（營運客戶）— owner C
| 欄位 | 型別 | 說明 |
|---|---|---|
| id | uuid PK | |
| memberId | String? **FK→Member**(nullable, unique) | 會員驗證後連結；匿名客戶為 null |
| displayName | String | |
| primaryEmail / primaryPhone | String? | **非授權依據**，僅聯絡 |
| contactPreference | String? | |
| note | String? | 內部，公開/會員 DTO 遮罩 |
| createdAt/updatedAt | DateTime | |
索引：`@@index([memberId])`、`@@index([primaryEmail])`（查詢用，非 unique、非授權）

**Quote / QuoteVersion / QuoteLine** — owner C
- `Quote`：id、customerId FK、inquiryId FK?(來源詢價)、status（見 K03）、createdBy(admin)、currency。
- `QuoteVersion`：id、quoteId FK、versionNo(Int, `@@unique([quoteId,versionNo])`)、status（draft/sent/accepted/rejected/expired/superseded）、termsSnapshot(Json, 條款快照)、validUntil(DateTime?, **不預設有效期 R3**)、goldSnapshotId FK?(引用 K12 觀測)、subtotal/discount/tax/total(Decimal, 欄位依 PO)、sentAt/acceptedAt。
- `QuoteLine`：id、quoteVersionId FK、workId?(scalar 參照公開作品)、kind(fixed/custom)、description、qty、unitPrice、lineTotal、materialRef?、weight?/purity?（見 K04）。
- 鐵則：已 `sent`/`accepted` 版本**不可靜默覆寫**；改價開新 version。

**Order / OrderLine** — owner C（**重用既有 Order,不另造**）
- `Order`（擴充既有）：既有 id/inquiryId/currency/createdAt 保留；`status` 改為**訂單生命週期**（K03），付款狀態移出；新增 customerId FK、acceptedQuoteVersionId FK(unique, 冪等來源)、totalAmount 由明細重算。
- `OrderLine`（新）：id、orderId FK、quoteLineId FK?、workId?、description、qty、unitPriceSnapshot、lineTotalSnapshot、fulfillmentState（見 K03）。
- 鐵則：接受指定 QuoteVersion →**交易內**建唯一 Order（`acceptedQuoteVersionId` unique 防重送多建）。

**Payment**（付款/退款**紀錄**，非金流）— owner C
| 欄位 | 型別 | 說明 |
|---|---|---|
| id | uuid PK | |
| orderId | FK→Order | |
| kind | enum(deposit/installment/final/refund/writeoff) | |
| amount | Decimal(14,2) | 退款為負或由 kind 區分 |
| method | String? | 參考編號 referenceNo? |
| recordedBy | admin | **人工確認**；不假設線上扣款 |
| occurredAt | DateTime | |
鐵則：訂金不得誤作全額付清；實收/應收/未收由 Payment 加總重算（K03/G）。

### D 路線（owner: D 工坊售後）
- `WorkOrder`：id、orderLineId FK、workOrderNo(unique)、assignee、status（見 K03）、dueAt、designSpec(Json)、waitReason?。只能引用合法 OrderLine；同一 OrderLine 重送不重建（冪等鍵 `@@unique([orderLineId, workOrderNo])` 或來源鍵）。
- `WorkOrderChange`：變更單；涉及金額**交回 C 重新核准**，不直接改 Order。
- `ServiceCase`（售後）：id、orderId FK?、inventoryItemId FK?(原序號)、type(repair/resize/maintenance)、status、policy 待 PO（P05，不假定免費）。

### E 路線（owner: E 實體庫存；唯一寫 StockMovement）
- `InventoryItem`：id、kind(finished/loose_stone/raw/semi/consignment)、serialNo(unique?)、ownershipType(own/consignment/customer_deposit/outsourced)、location、status、workId?(公開作品可選映射)、cost(Decimal, 政策待 PO P03)。
- `MaterialLot`：id、material、purity、weight（K04 單位）、lotNo、supplier、unitCost、receivedAt。
- `StockMovement`（**異動帳,不可改餘額代替**）：id、itemId?/lotId?、type(inbound/transfer/reserve/release/issue/return/scrap/recycle/adjust)、qty/weight、refType/refId(工單/訂單參照)、reason、operator、occurredAt、`@@unique(操作冪等鍵)`。
- `Certificate`：id、inventoryItemId FK、authority、certNo、originDoc(MediaAsset 參照)。
- 鐵則：併發不超賣、失敗整筆回滾、重送不重扣、客戶寄存不得誤售（K03 併發契約）。

### F 路線（owner: F 商品內容）
- `MediaAsset`：id、url、kind、ownership(public/private)、altZh/En、exifStripped(bool)、refType/refId。取代裸 URL 散落；公開/私有隔離。
- `Work`/`Category`/`WorkImage`/`images Json` 權威來源見 §4。

## 4. 權威來源決議（待 F + PO 共凍）

| 主題 | 現況 | 候選決議 | 待決 |
|---|---|---|---|
| 公開作品 | `Work`（富欄位）+ legacy `Product` | **Work 為公開展示權威**；Product 退役或轉內部參照 | F + PO（P 待補） |
| 作品圖 | `Work.images Json` + `WorkImage` 表 | 以 `MediaAsset` + `WorkImage` 為權威，`images Json` 遷移後唯讀/退役 | F 路線 |
| 分類 | `Work.categoryId` scalar | 盤點孤兒後建 FK→`Category` | H migration |
| 實體 SKU | 無 | `InventoryItem`（≠ Work；Work 是展示、Item 是實體） | E 路線 |

## 5. FK / unique / index 增量設計（供 H 落地，本包不改）

- 新 FK（孤兒盤點通過後）：`Customer.memberId→Member`、`Quote.customerId→Customer`、`Order.customerId→Customer`、`Order.acceptedQuoteVersionId→QuoteVersion`(unique)、`OrderLine.orderId→Order`、`Payment.orderId→Order`、`WorkOrder.orderLineId→OrderLine`、`StockMovement.itemId→InventoryItem`/`lotId→MaterialLot`、`Certificate.inventoryItemId→InventoryItem`、`Favorite`（既有保留）。
- 既有 scalar → FK 遷移：`Work.categoryId→Category`、`WorkImage.workId→Work`、`Inquiry.workId→Work?`、`Order.inquiryId→Inquiry?`（**先盤點孤兒，映射或補值後**才加約束；提供前進修復而非 restore 覆蓋）。
- 冪等 unique：`Order.acceptedQuoteVersionId`、`StockMovement` 操作鍵、`WorkOrder` 來源鍵。

## 6. Legacy 映射與相容（不丟歷史）

- 既有 `Order.status` 四值 → 映射到新四條狀態（見 K03 §對照表）；資料遷移保留原值於 audit。
- 既有 `Inquiry` 直接作為 C-02 來源，補 `customerId` 連結（回填 by 人工/規則，不以 email 自動授權）。
- `Product` 與 `Work` 去重：遷移計畫由 F + H 定，本包只標權威來源。

> 以上模型/欄位皆候選；**C0 凍結前不得據此改 schema.prisma 或建 migration**。孤兒資料盤點需 H 的隔離真 DB（#43 修復為硬門）。
