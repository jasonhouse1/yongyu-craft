# K07 — 事件契約（沿用 OutboxEvent）

> **沿用既有 `OutboxEvent` 表,不另造 broker。** 交易內寫 outbox，背景 worker 投遞，consumer 去重。
> 業務成功**不得依賴寄信/通知成功**（通知是 consumer，不是權威帳）。

## 1. Envelope（對應既有欄位）

| 契約欄位 | OutboxEvent 欄位 | 說明 |
|---|---|---|
| eventId | `eventId`(PK uuid) | 唯一 |
| eventType | `eventType` | 見 §2 命名 |
| aggregateType / aggregateId | `aggregateType` / `aggregateId` | 聚合根（Order/WorkOrder/InventoryItem…） |
| schemaVersion | `metadata.schemaVersion` | 事件 payload 版本 |
| occurredAt | `createdAt` | UTC |
| correlationId / causationId | `correlationId` / `causationId` | 追蹤因果鏈 |
| payload | `payload`(Json) | **最小必要**，PII 最小化 |
| status / retry | `status` / `retryCount` / `lastRetryAt` / `errorMessage` | pending→processing→done/failed(dead) |

- `@@index([status, processedAt])`、`([aggregateType, aggregateId, createdAt])`、`([correlationId])` 已存在 → 投遞/查詢/追蹤夠用。

## 2. 候選事件（名稱待與 D/E owner 共凍）

| 事件 | aggregate | 觸發 | 主要 consumer |
|---|---|---|---|
| `QuoteSent` / `QuoteAccepted` / `QuoteRejected` / `QuoteExpired` / `QuoteSuperseded` | Quote | C | B（報價中心）、G |
| `OrderCreated` / `OrderCancelled` / `OrderChanged` / `OrderCompleted` | Order | C | D、G、B、通知 |
| `PaymentRecorded` / `RefundRecorded` | Order | C | G、B、通知 |
| `WorkOrderStatusChanged` / `WorkOrderDelivered` | WorkOrder | D | B、G、通知 |
| `StockReserved` / `StockReleased` / `StockIssued` / `StockReturned` / `StockAdjusted` | InventoryItem/Lot | E | D、G |
| `DeliveryCompleted` | Order/WorkOrder | D | B、G、通知 |

## 3. 投遞語意

- **At-least-once + consumer 去重**：consumer 以 `eventId`（或 `aggregateId+eventType+version`）冪等。
- **順序**：同一 `aggregateId` 需有序 → 以 `SnapshotSequence`（per aggregate scope）或 `createdAt + eventId` 排序消費。
- **重試 / 死信**：`retryCount` 上限後標 dead + 告警，提供**手動重送**；失敗不回滾已提交業務交易（outbox 保證最終投遞）。
- **補償**：跨模組 do/undo 經事件（如 OrderCancelled → StockReleased → WorkOrder cancel）；每步冪等。

## 4. 交易邊界

- 事件寫入與業務變更**同一 DB 交易**（outbox pattern）→ 不丟事件、不幻影事件。
- modular monolith：跨模組仍同一應用/DB，不拆微服務、不引外部 broker。

## 5. 測試（對應 T05）

- 重複投遞（consumer 去重）、亂序（排序正確）、死信（重試上限 + 手動重送）、交易回滾（事件與業務一致）、重啟續跑——合成 fixtures 覆蓋。
- 「關鍵交易成功不依賴通知成功」需有反例測試（通知失敗但訂單/付款仍正確）。

> 事件名稱/payload 形狀**待 C/D/E owner 共凍（C0）**；凍結前 B/G 以本清單寫 consumer contract tests。
