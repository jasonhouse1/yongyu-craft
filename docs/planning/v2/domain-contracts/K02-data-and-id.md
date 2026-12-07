# K02 — 資料與 ID（ERD / 資料字典 / 候選模型）

> 重用既有模型，**禁止另造重複 Order/Work/Member**。候選新模型僅契約設計，**本包不改 schema.prisma**。
> 落地 FK/migration 由 H（單一整合責任人）在 #43 修復後串行執行。
> **R1 補修**：ERD 基數修正、exactly-one 約束、MediaAsset 多引用、Quote 聚合、完整 FK/onDelete 表、單位/序列化規則。未決項一律標 `[PROPOSAL]`，不擅自定權威來源。

## 1. 身分與營運分離（鐵則）

- `Member`＝**登入身分**（既有）。`Customer`＝**營運客戶**（候選新模型）。兩者分離。
- 關聯基數：`Member 1 — 0..1 Customer`（`Customer.memberId` unique, nullable）。
  - **[PROPOSAL]** 預設一位 Member 至多連一個 Customer；一人多客戶（代採買/公司戶）**暫不支援**，需 PO（P04）另決議並改為 `Member 1 — 0..N`。
- 匿名 `Inquiry` 先掛 `Customer`（可無 Member）；會員驗證後**經人工/明確授權證據**連結 `Customer.memberId`。
- **不得以 email 相同自動授權或自動回填**（K06）；合併為人工流程（`CustomerMergeLog` 稽核）。

## 2. 核心 ERD（候選；基數已依 R1 修正）

```mermaid
erDiagram
  Member      ||--o| Customer       : "0..1 (memberId unique, nullable)"
  Customer    ||--o{ Inquiry        : "0..N (Inquiry.customerId nullable)"
  Customer    ||--o{ Quote          : "0..N"
  Inquiry     ||--o| Quote          : "0..1 (Quote.inquiryId nullable; 手動報價可無來源)"
  Quote       ||--o{ QuoteVersion   : "1..N (單一 activeVersionId)"
  QuoteVersion||--o{ QuoteLine      : "1..N"
  QuoteVersion||--o| Order          : "accepted → 0..1 (Order.acceptedQuoteVersionId unique)"
  Order       ||--o{ OrderLine      : "1..N"
  Order       ||--o{ Payment        : "0..N"
  Order       ||--o{ Delivery       : "0..N"
  OrderLine   ||--o{ WorkOrder      : "1..N (允許分段/多工單)"
  WorkOrder   ||--o{ Reservation    : "0..N"
  Reservation ||--o{ StockMovement  : "0..N (release/issue 參照 reservationId)"
  InventoryItem||--o{ StockMovement : "item 類異動"
  MaterialLot ||--o{ StockMovement  : "lot 類異動"
  Work        ||--o{ InventoryItem  : "0..N (一作品可多實體件)"
  InventoryItem||--o| Certificate   : "0..1"
  Order       ||--o{ ServiceCase    : "售後 0..N"
  InventoryItem||--o{ ServiceCase   : "原序號 0..N"
  MediaAsset  ||--o{ MediaAssetRef  : "1..N"
  MediaAssetRef }o--|| Work         : "多引用 join（亦可指 WorkOrder/Certificate…）"
```

> 關聯皆**候選 [PROPOSAL]**。唯一寫入者：C 寫 `Quote/Order/Payment`、D 寫 `WorkOrder/Reservation 請求`、E 寫 `StockMovement/InventoryItem/MaterialLot`、F 寫 `Work/MediaAsset`。
>
> **R2 自檢 F2**：`Quote.activeVersionId → QuoteVersion` 與 `QuoteVersion.quoteId → Quote` 互為循環參照 → H 落地需 **deferred constraint 或分兩步插入**（先建 Quote 無 active、建 version、再回填 activeVersionId），否則插入順序死結。

## 3. StockMovement 的 exactly-one 約束（P0-3）

- `StockMovement` **必須恰好參照 item 或 lot 之一**（不可都空、不可都有）：
  - 成品/半成品序號件 → `itemId`（`lotId` null）。
  - 散裝金屬/料批 → `lotId`（`itemId` null）。
  - DB 落地以 `CHECK ((itemId IS NOT NULL) <> (lotId IS NOT NULL))`（H 落地）。契約層以此為不變量，fixture validator 強制。
- 不變量：見 K03 §物料守恆；每筆異動帶 `qtyOrWeight`、`unit`、`reservationId?`（reserve/issue/release/return 串鏈）、`refType/refId`（work_order/order）。

## 4. 候選新模型 — 資料字典（金額見 K04；狀態見 K03）

### C 路線（owner C）
- **Customer**：id(uuid PK)、`memberId`(String? unique FK→Member)、displayName、primaryEmail?/primaryPhone?（**非授權依據**，僅聯絡）、contactPreference?、internalNote?（遮罩）、createdAt/updatedAt。索引 `@@index([primaryEmail])`（查詢非 unique、非授權）。
- **Quote**：id、`customerId`(FK→Customer)、`inquiryId`(String? FK→Inquiry，手動報價可空)、`activeVersionId`(String? FK→QuoteVersion，單一 active)、status（見 K03）、currency、createdBy(adminId)、createdAt/updatedAt。
- **QuoteVersion**：id、`quoteId`(FK→Quote)、`versionNo`(Int, `@@unique([quoteId,versionNo])`)、status（draft/sent/accepted/rejected/expired/superseded/revoked）、termsSnapshot(Json)、validUntil(DateTime? **不預設**)、goldSnapshotId(String? FK→GoldPriceObservation)、subtotal/discount/tax/total(Decimal, 欄位依 PO)、sentAt?/acceptedAt?/revokedAt?。**已 sent/accepted 版本不可改**，改價→新 version。
- **QuoteLine**：id、`quoteVersionId`(FK)、`workId`(String? 參照公開作品，非 FK 約束)、kind(fixed/custom)、description、qty、unitPrice、lineTotal、materialRef?、weightG?(Decimal)、purity?。
- **Order**（**擴充既有,不另造**）：既有 id/inquiryId/currency/createdAt 保留；新增 `customerId`(FK)、`acceptedQuoteVersionId`(String unique FK→QuoteVersion，冪等來源)；`status` 改**訂單生命週期**（K03）、付款狀態移出；`totalAmount` 由明細重算。既有 `OrderStatus` 原值保留於 `legacyStatus`（遷移見 §7）。
- **OrderLine**：id、`orderId`(FK)、`quoteLineId`(String? FK)、`workId`?、description、qty、unitPriceSnapshot、lineTotalSnapshot、fulfillmentState（K03）。
- **Payment**（紀錄，非金流）：id、`orderId`(FK)、kind(deposit/installment/final/refund/writeoff)、`direction`(in/out，見 K04)、amount(Decimal **正數**)、currency、method?、referenceNo?、`refPaymentId`(String? 退款/沖銷指向原款)、recordedBy(adminId)、occurredAt(DateTime)、createdAt。**已記錄流水不可改寫**（更正走沖銷）。

### D 路線（owner D）
- **WorkOrder**：id、`orderLineId`(FK)、`fulfillmentSegment`(Int，來源冪等鍵 `@@unique([orderLineId, fulfillmentSegment])`)、workOrderNo(顯示序號，另 unique)、assignee?、status（K03）、dueAt?、designSpec(Json)、waitReason?。**允許一 OrderLine 對多 WorkOrder（1:N）**；同 `(orderLineId, fulfillmentSegment)` 重送不重建。
- **WorkOrderChange**：id、workOrderId(FK)、type、impact(Json)、涉金額→交回 C 核准（不改 Order 價）。
- **ServiceCase**：id、`orderId`(String? FK)、`inventoryItemId`(String? FK，原序號)、type(repair/resize/maintenance)、status、policy 待 PO（P05，不假定免費）。

### E 路線（owner E；唯一寫 StockMovement）
- **InventoryItem**：id、kind(finished/semi/loose_stone/raw)、`serialNo`(unique?)、ownershipType(own/consignment/customer_deposit/outsourced)、location、status、`workId`(String? 公開作品映射，**0..N：一作品多件**)、cost(Decimal，政策待 PO P03)。
- **MaterialLot**：id、material、purity、weightG(Decimal)、lotNo、supplier?、unitCost?、receivedAt。
- **Reservation**：id、`workOrderId`(FK)、`itemId?`/`lotId?`(exactly-one)、qtyOrWeight(Decimal)、unit、status(active/partially_issued/released/closed)、createdAt。
- **StockMovement**（異動帳）：id、`itemId?`/`lotId?`(**exactly-one**)、type(inbound/transfer/reserve/release/issue/return/scrap/recycle/adjust)、qtyOrWeight(Decimal)、unit、`reservationId`(String? FK→Reservation)、refType/refId、reason?、operator、occurredAt、`@@unique(操作冪等鍵)`。
- **Certificate**：id、`inventoryItemId`(FK)、authority、certNo、`originDocId`(String? FK→MediaAsset)。

### F 路線（owner F）
- **MediaAsset**：id、url、kind、ownership(public/private)、altZh?/altEn?、exifStripped(Bool)、createdAt。
- **MediaAssetRef**（**多引用 join，P1-7**）：id、`mediaAssetId`(FK→MediaAsset)、`refType`(work/work_order/certificate/service_case)、`refId`(String)、sortOrder、`@@unique([mediaAssetId, refType, refId])`。→ 一媒體可被多對象引用。
  - **⚠ R2 自檢 F1（未決，BLOCKS K02 READY）**：`refType/refId` 是 **polymorphic 參照，DB 無法建真 FK** → 與本包批評的「scalar 偽 FK」同類缺陷，refId 可指向不存在對象。二選一待 F 裁定：(a) **per-type join 表**（`WorkMedia`/`CertificateMedia`/`WorkOrderMedia`，各有真 FK + onDelete，推薦，整合性最強）；(b) 保留 polymorphic 但以**應用層完整性 + 定期稽核**補，明示無 DB 保證。**在 F 選定前 K02 媒體關聯維持 BLOCKED。**

## 5. 完整 FK / unique / index / onDelete 表（供 H 落地，本包不改）

| 子 | 關係 | nullable | unique | onDelete | 落地前置 |
|---|---|---|---|---|---|
| Customer.memberId | →Member | ✅ | ✅ | SET NULL | — |
| Quote.customerId | →Customer | ❌ | — | RESTRICT | — |
| Quote.inquiryId | →Inquiry | ✅ | — | SET NULL | 盤點既有 Inquiry |
| Quote.activeVersionId | →QuoteVersion | ✅ | — | SET NULL | **F2：與 QuoteVersion.quoteId 互為循環 FK** |
| QuoteVersion.quoteId | →Quote | ❌ | `([quoteId,versionNo])` | CASCADE | — |
| QuoteLine.quoteVersionId | →QuoteVersion | ❌ | — | CASCADE | — |
| Order.customerId | →Customer | **F3：初期✅** | — | RESTRICT | 既有 Order **回填完成前不可 NOT NULL**；兩階段 migration（先 nullable→回填→收緊） |
| Order.acceptedQuoteVersionId | →QuoteVersion | ✅ | ✅ | RESTRICT | — |
| Order.inquiryId（既有 scalar） | →Inquiry | ✅ | — | SET NULL | **盤孤兒後**才加約束 |
| OrderLine.orderId | →Order | ❌ | — | CASCADE | — |
| Payment.orderId | →Order | ❌ | — | RESTRICT | 歷史單據**禁 cascade 刪除** |
| Payment.refPaymentId | →Payment | ✅ | — | RESTRICT | — |
| **Order.quoteId** | →Quote | ✅(legacy/manual) | **✅（一 Quote 一單）** | RESTRICT | 既有 Order 回填前可空 |
| **(Order.quoteId,acceptedQuoteVersionId)** | 複合→QuoteVersion(quoteId,id) | — | — | RESTRICT | 保 active/accepted 版本屬同 Quote |
| **Inquiry.customerId** | →Customer | ✅ | — | SET NULL | **人工/證據回填**，不以 email |
| **QuoteVersion.goldSnapshotId** | →GoldPriceObservation | ✅ | — | RESTRICT | 取樣時點待 P02 |
| **Reservation.itemId / lotId** | →Item/Lot | 各✅ | — | RESTRICT | **CHECK exactly-one(XOR)** |
| **Delivery.orderId** | →Order | ❌ | — | RESTRICT | 歷史單據禁 cascade |
| **ServiceCase.orderId / inventoryItemId** | →Order/Item | 各✅ | — | RESTRICT | 售後政策待 P05 |
| **Certificate.originDocId** | →MediaAsset | ✅ | — | RESTRICT | F1 媒體方案定後落地 |
| WorkOrder.orderLineId | →OrderLine | ❌ | `([orderLineId,fulfillmentSegment])` | RESTRICT | — |
| Reservation.workOrderId | →WorkOrder | ❌ | — | CASCADE | — |
| StockMovement.itemId / lotId | →Item/Lot | 各✅ | — | RESTRICT | `CHECK exactly-one` |
| StockMovement.reservationId | →Reservation | ✅ | — | RESTRICT | — |
| Certificate.inventoryItemId | →InventoryItem | ❌ | — | RESTRICT | — |
| InventoryItem.workId | →Work | ✅ | — | SET NULL | — |
| MediaAssetRef.mediaAssetId | →MediaAsset | ❌ | `([mediaAssetId,refType,refId])` | CASCADE | — |
| **既有** Work.categoryId | →Category | ❌(現無約束) | — | RESTRICT | **盤孤兒/補值後** |
| **既有** WorkImage.workId | →Work | ❌(現無約束) | — | CASCADE | 與 images Json 去重後 |
| **既有** Favorite.memberId/workId | →Member/Work | ❌ | `([memberId,workId])` | CASCADE | 既有保留 |

## 6. 權威來源決議（待 F + PO 共凍；一律 `[PROPOSAL]`）

| 主題 | 現況 | [PROPOSAL] | 待決 owner |
|---|---|---|---|
| 公開作品 | Work + legacy Product | Work 為公開展示權威；Product 退役或轉內部 | F + PO |
| 作品圖 | Work.images Json + WorkImage | MediaAsset + MediaAssetRef 為權威；images Json 遷移後唯讀/退役 | F |
| 分類 | Work.categoryId scalar | 盤孤兒後建 FK→Category | H migration |
| 實體件 | 無 | InventoryItem（≠Work；一作品 0..N 件） | E |

## 7. Legacy 映射與相容（不丟歷史）

- 既有 `Order.status`（pending/paid/cancelled/refunded）→ 保留於 `Order.legacyStatus`，新 lifecycle/payment 狀態由映射 + 人工校正產生（對照表見 K03 §7）。
- 既有 `Inquiry` 作 C-02 來源，補 `customerId`（**人工/證據回填,不以 email 自動授權**）。
- `Product`/`Work` 去重遷移由 F + H 定；本包只標權威來源。

## 8. 計量單位與時間序列化（P1-7）

- **重量雙單位並存，不統一**：金屬以 `weightG`（公克，`Decimal(10,3)`）；寶石以 `caratCt`（克拉，`Decimal(8,3)`）+ 保留 `originalStoneWeight`。換算 1ct=0.2g 僅顯示，**不改寫原始值**。fixture 依此分欄（修正 R1 指出的 g/ct 衝突）。
- 金額 `Decimal`，JSON 以**字串**序列化（避免浮點失真，見 K04）；TWD 顯示捨入只在呈現層，應付值與顯示值以「應付＝未捨入儲存值」為準，不因顯示捨入產生差額。
- 時間：DB 用 `timestamptz`（UTC 儲存）；API 序列化為 ISO-8601 `Z`；**不依賴 Prisma DateTime 自動時區安全**，顯示層明確轉 Asia/Taipei。

> 所有模型/欄位為 `[PROPOSAL]`；**C0 凍結前不得據此改 schema.prisma 或建 migration**。孤兒盤點需 H 隔離真 DB（#43 修復為硬門）。
