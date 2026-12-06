# K04 — 金額 / 計量 / 時間

> **R1 補修**：Payment 正數+kind+direction（去歧義）、應收/實收公式、退款上限、Decimal JSON 字串與捨入點、重量 g/ct 雙單位、UTC 實際欄位與序列化。
> PO 未決費率/比例/期限**明列待決、不採假值**（R3）。

## 1. 金額型別與序列化

- DB：`Decimal(14,2)`（新業務金額；既有 Work/Order 12,2 由 H 評估是否擴充）。
- **JSON 序列化：一律字串**（如 `"92000.00"`），**不用 number**（避免 IEEE754 失真）。前端以 decimal 函式庫運算。
- **幣別**：每筆金額必帶 `currency`（預設 `TWD`）；跨幣別不自動換算成交，FX 僅顯示參考。
- **捨入點**：儲存保留 2 位；**計算全程不先捨入**；TWD 顯示才四捨五入到整數。**應付＝未捨入儲存值**；顯示捨入不得造成應付與顯示差額（對帳以儲存值為準）。

## 2. Payment 模型（P0-4，去歧義）

- **amount 一律正數**；方向由 `direction`(in/out) + `kind` 決定，**不用負數**：
  | kind | direction | 現金流 | 說明 |
  |---|---|---|---|
  | deposit | in | 是 | 訂金 |
  | installment | in | 是 | 期中款 |
  | final | in | 是 | 尾款 |
  | refund | out | 是 | 退款（指向 `refPaymentId` 原款） |
  | writeoff | — | **否（非現金）** | 呆帳/折讓沖銷，不計實收現金 |
- **已記錄流水不可改寫**；更正走新增 writeoff/refund 指向原 `refPaymentId`。
- **退款上限**：Σ(refund for order) ≤ Σ(已收 in 的現金) − 既有 refund；超過→422。

## 3. 應收/實收/未收/溢付公式（PaymentState 衍生）

設訂單應收 `due`（由 OrderLine 快照加總）：
- `received_cash = Σ(amount where direction=in) − Σ(amount where kind=refund)`
- `writeoff_total = Σ(amount where kind=writeoff)`
- `outstanding = due − received_cash − writeoff_total`
- 狀態：`outstanding > 0`→ unpaid/partially_paid；`outstanding == 0`→ paid_in_full；`outstanding < 0`→ **overpaid（人工沖銷）**；有 refund 進行中→ refunding/partially_refunded。
- 一切由 Payment 列即時重算，**不存單一 enum**（K03 §3）。G 報表沿用同公式，應收≠下單總額、下單≠實收（避免誤報營收）。

## 4. 計量（珠寶）— 雙單位並存（P1-7）

- **金屬**：`weightG`（公克，`Decimal(10,3)`），`purity`（karat Int? / fineness Int?，如 18K=750）。
- **寶石**：`caratCt`（克拉，`Decimal(8,3)`）+ `originalStoneWeight`（保留原始鑑定值，不改寫）；尺寸 mm、等級（4C）為結構欄位（E-02）。
- **換算 1ct = 0.2g 僅供顯示**，不改寫儲存原值；金屬用 g、寶石用 ct，**不統一單位**（修正 R1 指出的 fixture g/ct 衝突）。
- **損耗**：R3 延期——不估算/不預設/不自動計算/不自動收費；只記 `StockMovement` 實際 scrap/recycle（K03 §5 淨耗為實領−實退）。

## 5. 時間（P1-7）

- DB 欄位 `timestamptz`（**UTC 儲存**）；**不依賴 Prisma DateTime 自動時區安全**。
- API 序列化：ISO-8601 帶 `Z`（如 `2026-12-07T09:30:00Z`）。
- 顯示層明確轉 **Asia/Taipei**。
- 活動/主題排程（K11）：`[start,end)` 半開、伺服器 UTC 判定。
- 報價 `validUntil`：**可 null（不自動過期）**；`null` **不得**當作「永遠有效」對客承諾（R3），只是未設期限，顧問個案處理。

## 6. 序號規則（owner 各路線；走 SnapshotSequence 交易內遞增）

| 對象 | 規則 | 唯一性 |
|---|---|---|
| Quote | `Q-{yyyy}-{seq}` | scope=quote |
| Order | `O-{yyyy}-{seq}` | 全域 |
| WorkOrder no | `W-{yyyy}-{seq}` | 顯示用；**來源冪等鍵另為 `(orderLineId,fulfillmentSegment)`**（K03 §4） |
| InventoryItem serial | 類別前綴+seq | unique |
| Payment referenceNo | 人工輸入外部憑證 | 非系統保證唯一 |

- 顯示序號 ≠ 內部 uuid PK。

> 稅務/費率/比例/精度最終值待 PO P01–P03；本契約只定型別、單位、時間基準、公式與結構，不替 PO 決定商業數字。
