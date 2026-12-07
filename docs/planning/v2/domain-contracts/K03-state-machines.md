# K03 — 商業狀態機

> **R1 補修**：完整轉換表（actor/前置/禁止/結果/事件/補償）、報價接受原子性與不可變、工單來源冪等、物料守恆不變量與可驗證公式。
> 現有 `OrderStatus`（pending/paid/cancelled/refunded）**混合訂單與付款**，拆成四條獨立狀態 + 相容映射（R2 #4）。

## 1. 報價 QuoteVersion（owner C）— 聚合鎖與不可變（P0-1）

**聚合規則**
- 一個 `Quote` 任一時刻**至多一個 active version**（`Quote.activeVersionId`）；送新版→舊版轉 `superseded`，但**保留歷史**（`acceptedAt` 等欄位不清除，僅狀態轉換）。
- **接受**在 `Quote` 聚合上以 CAS/行鎖序列化：`UPDATE Quote SET ... WHERE id=? AND activeVersionId=? AND <無已接受版本>`；條件不符 → 409。
- **一個 Quote 僅能產生一筆初始 Order**（`Order.acceptedQuoteVersionId` unique，且接受交易檢查「此 Quote 尚無 Order」）。若未來允許一 Quote 多單，須 PO 另決議（`[PROPOSAL] 預設否`）。
- 已 `accepted` 版本**不可更改**；後續變更＝**另案 order revision / 新 Quote 版本**，不回改已接受版本。

**轉換表**

| from→to | actor | 前置 | 禁止 | 結果/事件 | 補償 |
|---|---|---|---|---|---|
| draft→sent | staff | 版本完整 | — | status=sent / `QuoteSent` | — |
| sent→accepted | 已認證且授權之本人(或 staff 代記+稽核) | **status=sent 且 未過期 且 ＝quote.activeVersionId 且 版本.quoteId＝quote.id 且 quote 尚無 Order** | 接受 draft/accepted/superseded/revoked/expired、接受非 active、跨 Quote、Quote 已有單 | **原子交易**：建 Order+OrderLine+寫 outbox；`QuoteAccepted`+`OrderCreated` | 交易失敗整筆 rollback，不留半 Order |
| sent→rejected | 客戶/staff | sent | — | `QuoteRejected` | — |
| sent→expired | 系統 | validUntil 到期（**未設則不自動過期**，R3） | — | `QuoteExpired` | — |
| **sent→revoked** | staff（規則待 P02） | **僅 sent（未接受）** | 撤銷 draft/已接受版本 | `QuoteRevoked` | — |
| any 未接受 active→superseded | staff | 送新版 | **不得取代已 accepted 版本** | 舊版 superseded、新版 active | — |

> **已接受不可變（去 R2 矛盾）**：`accepted` 版本**不可**轉 revoked/superseded——那會抹去已接受歷史。要反悔＝對已建立的 **Order 走取消/變更補償流程**（§2），`accepted` 版本本身與其 Order 永久留存。`revoke`/`supersede` 只作用於**尚未接受**的 active 版本。
> **DB 級約束（非僅查詢）**：`Order.quoteId` **unique**（一 Quote 僅一初始 Order）；`activeVersionId` 以**複合 FK `(quoteId, activeVersionId) → QuoteVersion(quoteId, id)`** 保證 active 版本屬於同一 Quote。

**併發/重送拒絕案例**（fixture 必含）：同 Quote 不同版本併發接受→僅一成功；同 idempotencyKey 同 payload→回同一 Order(200)；同 key 不同 payload→409；不同 key 不同版本→第二筆被「Quote 已有 Order」擋（409）。

## 2. 訂單生命週期 OrderLifecycle（owner C）

```
draft → confirmed → in_fulfillment → completed
   ↘ cancelled (任一非 completed，依 P01)
confirmed/in_fulfillment → changed (order revision；回 C 核准後回原狀態)
```

| from→to | actor | 前置 | 禁止 | 事件 | 補償 |
|---|---|---|---|---|---|
| (建立)→confirmed | C | 由 accepted QuoteVersion 原子建立 | 無 accepted 版本 | `OrderCreated` | — |
| confirmed→in_fulfillment | C/D | 至少一 WorkOrder 開立或 PO 規則 | — | — | — |
| in_fulfillment→completed | C | 所有 OrderLine 履約完成且交付 signed | 有未結工單/未交付 | `OrderCompleted` | — |
| any(非 completed)→cancelled | C | P01 規則 | 已 completed | `OrderCancelled` | **釋放庫存預留(E)、停止工單(D)、退款紀錄(C)**；補償失敗→標 `cancel_pending` 人工介入 |
| confirmed/in_fulfillment→changed→(回原) | C | 變更經核准 | 直接改已接受報價 | `OrderChanged` | — |

- 相容：舊 `paid` **不推論**已開工/已交付；`refunded` **不推論**全額退款（見 §7）。

## 3. 付款餘額 PaymentState（owner C）— 由 Payment 加總重算

```
unpaid → partially_paid → paid_in_full
         ↘ refunding → partially_refunded / refunded
         ↘ overpaid (溢付，需人工沖銷)
```
- **衍生**，非存單一 enum。公式見 K04 §應收/實收/未收。
- 鐵則：只記**經人工確認**的真實款項；訂金≠全額；不假設線上扣款/自動退款；已記錄流水不改寫（更正走 writeoff/沖銷，指向 `refPaymentId`）。
- 事件：`PaymentRecorded`、`RefundRecorded`。

## 4. 工單 WorkOrder（owner D）— 來源冪等（P0-1）

```
created → design → design_approved → in_production → qc → qc_passed → delivered
                                       ↘ qc_failed → rework → qc
in_production → on_hold → (resume→in_production)      (待料/委外/暫停, 記 waitReason)
any(非 delivered) → cancelled (隨 Order 取消; 補償釋放預留/領料)
```

| from→to | actor | 前置 | 禁止 | 事件 | 補償 |
|---|---|---|---|---|---|
| (建立)→created | D | 合法 OrderLine；同 `(orderLineId,fulfillmentSegment)` 不存在 | 重送重建、引用非法 OrderLine | `WorkOrderStatusChanged` | — |
| design_approved | 客戶確認 | 設計稿已確認 | — | — | — |
| →in_production | D | 料已預留/領取 | 無預留 | — | — |
| →on_hold / resume | D | — | — | — | — |
| qc→qc_passed/qc_failed | QC | — | — | — | qc_failed→rework |
| →delivered | D | qc_passed | 未過 QC | `WorkOrderDelivered` | — |
| any→cancelled | D(隨 Order) | Order cancelled | 已 delivered | — | 釋放 Reservation、退回未耗料 |

- **來源冪等鍵＝`(orderLineId, fulfillmentSegment)`**（非 workOrderNo）；允許一 OrderLine 多工單（1:N，分段履約）；重送同鍵回同一工單。
- 變更（價/期/料）走 `WorkOrderChange`；涉金額交回 C 重新核准，D 不改訂單價。
- 對客里程碑（B-05）只映射部分狀態；成本/內部備註不外洩。

## 5. 物料守恆 Inventory（owner E；唯一寫 StockMovement）— 不變量與公式（P0-3）

**量的定義**（每 item/lot）
- `on_hand`＝Σ(inbound+return+adjust⁺) − Σ(issue+scrap+transfer_out+adjust⁻)
- `reserved`＝Σ(reserve) − Σ(release) − Σ(issue_against_reservation)
- `available`＝`on_hand − reserved`（**恆 ≥ 0**；併發以條件更新/行鎖保證）

**Reservation 串鏈規則**
- `reserve(resId, q)`：reserved += q（需 available ≥ q，否則整筆失敗 `INSUFFICIENT_STOCK`）。
- `issue(resId, q_issued)`：on_hand −= q_issued **且** reserved −= q_issued（同步扣）；q_issued ≤ 該 reservation 剩餘。
- `return(resId, q_ret)`：on_hand += q_ret（實際返還/處置，**不可憑空恢復**，須有對應實物動作）。
- `release(resId, q_rem)`：reserved −= 剩餘未領量（取消/部分完成時釋放**剩餘預留**，不動已領）。
- 取消工單：對每個 active/partial reservation 執行 release(剩餘)，已領料依實際返還或 scrap 處置，不自動恢復。

**可驗證範例（修正 happy_path 的 0.5g 懸置預留）**
初始 lot `on_hand=10.000g, reserved=0`：
1. reserve 7.000g → on_hand 10, reserved 7, available 3。
2. issue 6.500g（against res）→ on_hand 3.500, reserved 0.500, available 3.000。
3. return 0.300g → on_hand 3.800, reserved 0.500, available 3.300。
4. **工單完成 → release 剩餘 0.500g** → on_hand 3.800, reserved 0.000, available 3.800。
→ fixture 必須含步驟 4 的 release，並斷言最終 `reserved=0`、`on_hand=3.800`、工單材料帳＝實領 6.5 − 實退 0.3 = **淨耗 6.200g**（不估損耗、不自動收費，R3）。

- **R2 自檢 F4（直接領料）**：上述 issue 皆「against reservation」。若允許**無預留直接領料**（如小額耗材），須定獨立規則：`issue` 無 `reservationId` 時只扣 `on_hand`、不動 `reserved`（需 `available ≥ q`）；validator 目前只覆蓋 against-reservation 路徑，直接領料待 E owner 確認是否納入 C0。
- 鐵則：併發不超賣（available≥0）、失敗整筆回滾、同冪等鍵重送不重扣、客戶寄存(ownership=customer_deposit)不得售、不可直接改餘額（必走異動＋沖銷稽核）。
- 事件：`StockReserved`/`StockReleased`/`StockIssued`/`StockReturned`/`StockAdjusted`。
- 跨批次/轉移/沖銷：transfer 產生一出一進兩筆、adjust 需原因+雙核（P03），皆以上述公式校驗。

## 6. 交付 Delivery（owner D，款項條件由 C 提供）

| from→to | 前置 | 事件 |
|---|---|---|
| pending→ready→shipped/handed_over→signed | qc_passed；款項條件依 P01 | `DeliveryCompleted` |
| shipped→failed→(retry/partial) | — | — |
- 取消已出貨：不可直接 cancel，走退貨/售後（ServiceCase），**不憑空回復庫存**。

## 7. 舊 `OrderStatus` → 新狀態相容映射（不丟歷史）

| 舊值 | OrderLifecycle | PaymentState | 備註 |
|---|---|---|---|
| pending | **unknown→人工核** | **unknown**（不假設 unpaid） | 原值存 `legacyStatus`；不臆測 |
| paid | **unknown→人工核** | **unknown**（**不自動 paid_in_full**） | **不臆測**已收款/已開工/交付；需 Payment 實據才轉 |
| cancelled | cancelled | 依實際 | — |
| refunded | **unknown→人工核** | **unknown** | **不推論全額退款** |

- 遷移鐵則：保留 `legacyStatus` 原值；新欄位一律先標 **`pending_manual`**，由實據 + 人工校正產生；**不以舊狀態創造付款或歷史**（R2-A2）。
- **補償中間狀態納入一致 enum**：`cancel_pending`、`release_pending` 是 OrderLifecycle/WorkOrder 的**正式狀態**（非註記），補償未完成**不得**先進終態（completed/cancelled）；補償全數成功才落終態，失敗則停在 `*_pending` + 告警 + 人工。

## 8. 併發與補償（跨模組）

- Quote 接受 / Order 建立 / Payment / Reserve-Issue-Release 均需**冪等鍵**（K05）+ 交易邊界（同一應用/DB，modular monolith）。
- 核心一致性（建單/扣料）走**同一交易**；跨模組補償走事件（K07）、每步冪等；**補償失敗**進中間狀態（如 `cancel_pending`）+ 告警 + 人工介入，不靜默。
- 業務成功**不依賴**通知/寄信成功。

> 取消/退款/部分交付/變更/售後的**商業規則**待 PO（P01/P05）；未決前相關操作以可配置欄位或封存，不偷設默認。顧問確認/撤銷報價規則待 P02。
