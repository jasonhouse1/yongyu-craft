# K03 — 商業狀態機

> 每個 domain 各自狀態；轉換列前置條件、actor、允許/拒絕/補償、事件（K07）。
> 現有 `OrderStatus`（pending/paid/cancelled/refunded）**混合訂單與付款**，本契約拆成四條獨立狀態並給相容映射（R2 #4）。

## 1. 報價 QuoteVersion（owner C）

```
draft → sent → accepted
          ↘ rejected
          ↘ expired        (validUntil 到期；R3：不預設有效期，未設則不自動過期)
sent/accepted → superseded (開新 version 取代)
```
- `accepted`：actor=客戶確認（或 admin 代記來源+稽核）。前置：version=sent 且未過期未被取代。
- **拒絕路徑**：已 `accepted`/`superseded`/`expired` 版本不可再 accept（重送回既有結果,不重複建 Order）。
- 事件：`QuoteSent`、`QuoteAccepted`、`QuoteRejected`、`QuoteExpired`、`QuoteSuperseded`。

## 2. 訂單生命週期 OrderLifecycle（owner C；取代舊 status 的「訂單面」）

```
draft → confirmed → in_fulfillment → completed
   ↘ cancelled (任一非 completed 階段，依 P01 規則)
confirmed/in_fulfillment → changed (變更單，回 C 核准後回原狀態)
```
- `confirmed`：由 accepted QuoteVersion 在**交易內**建立（`acceptedQuoteVersionId` unique → 重送不多建）。
- `cancelled`：前置/補償＝釋放庫存預留（E）、停止工單（D）、退款紀錄（Payment）；規則待 P01。
- 事件：`OrderCreated`、`OrderCancelled`、`OrderChanged`、`OrderCompleted`。

## 3. 付款餘額 PaymentState（owner C；由 Payment 加總重算,非存單一 enum）

```
unpaid → partially_paid → paid_in_full
          ↘ refunding → refunded / partially_refunded
```
- **衍生狀態**：由 `Payment` 列（deposit/installment/final/refund/writeoff）加總 vs 訂單應收重算；不手改。
- 鐵則：訂金 ≠ 全額付清；只記錄**經人工確認的真實款項**；不假設線上扣款/自動退款。
- 事件：`PaymentRecorded`、`RefundRecorded`。

## 4. 履約/工單 WorkOrder（owner D）

```
created → design → design_approved → in_production
   → qc → qc_passed → delivered
          ↘ qc_failed → rework → qc
in_production → on_hold (待料/委外/暫停，記 waitReason)
any → cancelled (隨 Order 取消；補償釋放材料)
```
- 前置：只能引用合法 `OrderLine`；同一 OrderLine 重送不重建工單。
- 變更（價格/交期/材料）：走 `WorkOrderChange`；涉金額**交回 C 重新核准**，D 不改訂單價。
- 對客里程碑（B-05）只映射部分狀態；內部成本/備註不外洩。
- 事件：`WorkOrderStatusChanged`、`WorkOrderDelivered`。

## 5. 庫存異動 Inventory（owner E；唯一寫 StockMovement）

```
reserve → (issue | release)
issue → return (部分/全部) → ...
inbound / transfer / scrap / recycle / adjust (各為獨立異動,非狀態)
```
- `available = on_hand − reserved`；以條件更新/交易鎖防併發超賣。
- 鐵則：失敗整筆回滾；重送（同冪等鍵）不重扣；取消→釋放預留；客戶寄存不得誤售；不可直接改餘額（必走異動 + 沖銷稽核）。
- 事件：`StockReserved`、`StockReleased`、`StockIssued`、`StockReturned`、`StockAdjusted`。

## 6. 交付 Delivery（owner D，付款條件由 C 提供）

```
pending → ready → shipped/handed_over → signed
          ↘ failed → (retry | partial)
```
- 與付款順序（先款後交 or 分段）依 **P01**；契約不預設。

## 7. 舊 `OrderStatus` → 新狀態相容映射（遷移不丟歷史）

| 舊 `OrderStatus` | OrderLifecycle | PaymentState | 備註 |
|---|---|---|---|
| `pending` | draft / confirmed | unpaid | 依是否已有 accepted quote 細分（遷移時保守設 confirmed+unpaid，原值入 audit） |
| `paid` | in_fulfillment / completed | paid_in_full | 由 Payment 回填；無明細者標 `legacy_paid` 待人工核 |
| `cancelled` | cancelled | 依實際 | |
| `refunded` | cancelled/completed | refunded | |

- 遷移規則：保留原 `status` 值於 `Order.legacyStatus`（或 audit log），新欄位由映射 + 人工校正產生；**不簡單改 enum**。

## 8. 併發與補償（跨模組）

- Quote 接受 / Order 建立 / Payment 記錄 / Stock 預留領退 均需**冪等鍵**（K05）+ 交易邊界（同一應用/DB，modular monolith）。
- 失敗補償經 OutboxEvent（K07）觸發 consumer，do/undo 明確；業務成功**不依賴寄信成功**。
- 負面/重送/併發測試案例見 `fixtures/`（T02/T03 對應）。

> 取消/退款/部分交付/變更的**具體商業規則**待 PO（P01）；未決前相關操作以可配置欄位或封存，不偷設默認。
