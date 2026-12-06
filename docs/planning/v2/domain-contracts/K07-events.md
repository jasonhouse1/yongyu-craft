# K07 — 事件契約

> **R1 補修**：既有 OutboxEvent **不等於**已具備可靠事件能力。本契約明列 base 限制與 H-04 須落地的要求；**本 docs PR 不改碼、不動 #16**；H-04 另行落地。

## 0. Base 現況與限制（實證，`apps/backend/src/shared/outbox/outbox-processor.ts`）

| 行為 | 行號 | 限制 |
|---|---|---|
| `publish` 用**全域 prisma** `prisma.outboxEvent.create` | :57 | **非 tx-aware**：無法與呼叫端業務交易同一 tx → 可能業務成功而事件漏寫、或反之 |
| 輪詢 `findMany(status=pending, retryCount<maxRetries)` | :72-75 | **無 claim/lease**：多 worker 併發會重複處理同事件 |
| handler 取 `map.get(eventType) ?? []`，空陣列不做事 | :82-85 | **未註冊 handler 仍往下** |
| 迴圈後 `update status=processed` | :94-96 | **handler 找不到仍標 processed → 事件靜默丟失** |
| 失敗 `retryCount++`，達上限轉 failed，否則 pending | :99-106 | **失敗重跑該事件的所有 handler**（無 per-consumer 進度）；無死信重放稽核 |
| status：pending/processing/processed/failed；`maxRetries` 預設 3 | :21,:66 | 無 consumer inbox、無 schema version、無持久 aggregate sequence |

→ **結論**：現有 envelope/索引**不足以**保證「最終投遞」或「因果順序」；`createdAt + eventId` 排序**不能**保證跨筆因果。不得在契約宣稱已具備。

## 1. Envelope（沿用欄位 + 契約要求）

沿用 `OutboxEvent` 欄位（eventId/aggregateType/aggregateId/eventType/payload/metadata/causationId/correlationId/status/retryCount…），**並要求 H-04 補**：
- `metadata.schemaVersion`（事件 payload 版本）必填。
- 持久 **aggregate sequence**：per `aggregateId` 單調遞增序號（用 `SnapshotSequence` scope=aggregate，交易內遞增），作為因果順序依據（非靠時間戳）。
- payload **最小必要**、PII 最小化。

## 2. H-04 須落地的可靠性要求（契約，非既有能力）

1. **tx-aware publish**：`publish` 接受呼叫端 tx client，事件寫入與業務變更**同一 DB 交易**（真 outbox pattern）。
2. **consumer inbox 去重 + 本地副作用同 tx**：`ConsumerInbox(eventId, consumerId)` `@@unique`；consumer 處理時，**inbox 標記與其本地 DB 副作用在同一交易**提交（否則「已處理但副作用未落」或反之）。per-consumer 進度，失敗只重跑**該 consumer**。
3. **claim/lease/fencing/recovery**：worker 以 `FOR UPDATE SKIP LOCKED` 或 lease 欄位搶佔，**lease 帶 fencing token**（過期 worker 復活不得覆蓋新 worker），租約逾時回收 + 重試。
4. **未註冊 handler 處理**：無對應 consumer 的事件**不得標 processed 丟失**；保留 pending 或進 `no_consumer` 稽核狀態。
5. **dead/replay 稽核**：達重試上限進死信 + 告警；提供**手動重放**，重放亦經 inbox 去重。
6. **schema version**：consumer 依 `schemaVersion` 相容處理；不相容進稽核。
7. **順序保證界限（A6）**：aggregate sequence `scope=(aggregateType, aggregateId)`；**保證同一聚合內順序 + 缺序偵測/等待**；**跨聚合不假設全局順序**（consumer 不得依賴跨聚合時序）。
8. **外部副作用去重界限**：對外（寄信/第三方）**at-least-once + 外部冪等鍵**；**不承諾 exactly-once**；若外部不支援冪等，**明示可能重複與去重界限**。

## 3. 核心一致性 vs 異步通知（明確分界）

- **同交易核心一致性**（必須原子，不靠 worker）：接受報價→建 Order+OrderLine、扣料（reserve/issue 的庫存不變量）、付款紀錄寫入——都在**呼叫端交易內**完成，不依賴事件投遞成功。
- **異步通知/跨模組反應**（走事件）：寄信、報表重算、對客里程碑更新等——**最終一致**，業務成功**不依賴**其成功。
- 取消/釋放/工單停止等**補償**：定義明確中間狀態（如 `cancel_pending`、`release_pending`）；**補償失敗**不靜默，進中間狀態 + 告警 + 人工介入，重試冪等。

## 4. 候選事件（名稱/payload 待 C/D/E owner 共凍）

| 事件 | aggregate | 觸發 owner | consumer |
|---|---|---|---|
| QuoteSent/Accepted/Rejected/Expired/Superseded/Revoked | Quote | C | B、G |
| OrderCreated/Cancelled/Changed/Completed | Order | C | D、G、B、通知 |
| PaymentRecorded/RefundRecorded | Order | C | G、B、通知 |
| WorkOrderStatusChanged/Delivered | WorkOrder | D | B、G、通知 |
| StockReserved/Released/Issued/Returned/Adjusted | Item/Lot | E | D、G |
| DeliveryCompleted | Order/WorkOrder | D | B、G、通知 |

## 5. 測試（對應 T05；fixture + validator，不改 #16）

- 重複投遞 → consumer inbox 去重（同 eventId,consumerId 只生效一次）。
- 併發 worker → claim/lease 不重複處理。
- 未註冊 handler → **不標 processed 丟失**（反例：base 行為會丟）。
- 失敗 → per-consumer 重試、達上限死信 + 可重放。
- 交易回滾 → 事件與業務一致（tx-aware）。
- 通知失敗但核心交易成功（業務不依賴通知）。

> 事件名稱/payload 形狀**待 C/D/E owner 共凍（C0）**。H-04 的可靠 outbox 為落地工作，**不在本 docs PR、不改 #16**；本契約僅定目標能力與驗收。
