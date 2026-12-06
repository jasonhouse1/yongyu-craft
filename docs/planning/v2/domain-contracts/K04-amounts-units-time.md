# K04 — 金額 / 計量 / 時間

> PO 未決的費率/比例/期限**明列為待決,不自行採用假值**（R3）。

## 1. 金額

- 型別：`Decimal(14,2)`（Prisma `@db.Decimal(14,2)`；既有 Work/Order 用 12,2，新業務金額統一 14,2 以容大額；遷移時既有欄位維持 12,2 或由 H 評估擴充）。
- **幣別**：每筆金額**必帶 `currency`**（預設 `TWD`）；跨幣別不自動換算成交；FX 僅供顯示參考（Gold Pulse / 報表），需來源+時間。
- 捨入：顯示層四捨五入到整數 TWD（台幣無分）；儲存保留 2 位；**計算中不先捨入**，僅最終呈現捨入。
- 加總/退款：`Payment` 逐筆加總重算應收/實收/未收；退款以 kind 區分、不改原付款列。
- **不預設**（R3 / PO 待決）：訂金比例（P01）、折讓/稅額欄位與稅率（P02）、成本計價法（P03）。契約留**可配置欄位**，未設則該計算封存、不對客顯示計算器。

## 2. 計量（珠寶）

- 重量：儲存 `Decimal`，單位固定 **公克 (g)**，欄位另存 `weightUnit`（預設 g；克拉 ct 僅顯示換算，1 ct = 0.2 g）。精度待 PO（P03），契約預設 `Decimal(10,3)`（毫克級）供審。
- 純度/金屬：`purity`（如 18K/750、Pt950）以字串 + 結構欄位（karat Int? / fineness Int?），不自由文字。
- 寶石：重量(ct)、尺寸(mm)、等級（4C 等）為結構欄位（E-02）；證書欄位見 K02 Certificate。
- **損耗**：R3 延期——不做耗損率估算/預設/自動計算/自動收費；只記 `StockMovement` 的實際 scrap/recycle 真實異動。

## 3. 時間

- **一律 UTC 儲存**（`DateTime`，Prisma 預設 UTC）；顯示層轉 **Asia/Taipei**。
- 活動/主題排程（K11）：`[start, end)` 半開區間，以伺服器時間判定（見 #54 R3）。
- 報價有效期 `validUntil`：**可為 null（不預設過期）**；設定才走 `expired` 轉換（K03）。

## 4. 序號規則（候選；owner 各路線）

| 對象 | 規則（候選） | 唯一性 |
|---|---|---|
| Quote | `Q-{yyyy}-{seq}` | 全域 seq（SnapshotSequence scope=quote） |
| Order | `O-{yyyy}-{seq}` | 全域 |
| WorkOrder | `W-{yyyy}-{seq}` | 全域；同 OrderLine 不重號 |
| InventoryItem serial | 依類別前綴 + seq | unique |
| Payment referenceNo | 人工輸入（外部憑證） | 非系統保證唯一 |

- 序號產生走 `SnapshotSequence`（BigInt，交易內遞增），避免併發重號。
- 顯示序號 ≠ 內部 uuid PK；對外用序號，內部關聯用 uuid。

> 具體稅務/費率/比例/精度最終值待 PO P01–P03；本契約只定**型別、單位、時間基準與結構**，不替 PO 決定商業數字。
