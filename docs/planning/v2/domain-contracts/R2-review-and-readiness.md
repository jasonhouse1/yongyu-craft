# R2 深度審查與就緒判定（K02–K07）

> **⚠ 最新裁決：見 R3**。WEB-GPT **R3 主審**（PR #60）已**技術同意四級分級**（C0 FROZEN / LOCAL-FREEZE / PROVISIONAL / BLOCKED），K04/K05(slice)/K03(核心)/K06 原則之 in-scope 面經 **PO 核定（2026-12-07）為 LOCAL-FREEZE**（退出全量複審、按候選面接入），並完成 F01–F05 定向閉環（驗證器 25/25）。制度與登錄見 [`R3-progressive-release-proposal.md`](./R3-progressive-release-proposal.md)。out-of-scope 仍未決；LOCAL-FREEZE 不授權動共享 schema/DB/API/合併/部署。
> **R2 裁決（軌跡）**：WEB-GPT 獨立 R2 主審裁定正式 C0 未通過、無任一契約升 READY，僅 R2-B PROVISIONAL 範圍可隔離/可替換開發。下方本文件原為**作者自審建議**，其 §4「建議 🟢」已被主審裁決取代，保留作審查軌跡。
> **審查者**：本地 Claude Code（對抗性自審）；最終閘門＝PO + WEB-GPT 主審。
> **審查對象**：自審 head `194092c`；R2 定向補修後見 PR #60 最新 head 與 `README.md` R2 對照。base `da01ba2`。

## 1. 審查方法

1. 逐契約重讀，找**內部矛盾、與 base 事實不符、對 PO/他路線的隱藏依賴**。
2. 重檢驗證器：區分「真計算」與「讀回預期（套套邏輯）」。
3. 重檢 fixtures：數值是否自洽、是否覆蓋負面/併發/補償。
4. 對每契約給 🟢/🟡/🔴 與**可否 contract-first 接入**。

## 2. R2 新發現（審查者挑作者的毛病，已於本輪修補）

| # | 發現 | 嚴重度 | 處置 |
|---|---|---|---|
| **F1** | `MediaAssetRef` 用 polymorphic `refType/refId` → **DB 無法建真 FK**，與本包批評的「scalar 偽 FK」同類缺陷 | 高（打臉自身原則） | K02 §4 標 BLOCKED，列 per-type join（推薦）vs 應用層完整性二方案，待 F |
| **F2** | `Quote.activeVersionId` ↔ `QuoteVersion.quoteId` **循環 FK** | 中 | K02 §2/§5 註明需 deferred constraint / 兩步插入 |
| **F3** | `Order.customerId` 既有資料回填前**不可 NOT NULL** | 中 | K02 §5 改「兩階段 migration（先 nullable→回填→收緊）」 |
| **F4** | 物料守恆只建模 issue-against-reservation，**無預留直接領料**未定義 | 中 | K03 §5 補規則（issue 無 reservationId 時只扣 on_hand），待 E 確認是否納 C0 |
| **F5** | 驗證器中冪等/授權/事件 test 原為**讀回預期值（套套邏輯）**，非真驗證 | 高（P1-9 精神） | 改為**參考決策函式**推導再比對（`decideAuthz`/`resolveIdempotency`/`quoteAcceptGuard`/`dedupDeliveries`），能抓契約矛盾 |

> F5 是本輪最重要修補：原驗證器只有物料帳/付款是真算，其餘是「assert 預期==預期」。現全部由參考邏輯推導，驗證器升級為 **10/10 真推導 PASS**。

## 3. 逐契約重檢結論

- **K04 金額/計量/時間**：自洽、外部依賴最少（僅 PO *數值* 待決，非結構）。付款公式、退款上限、Decimal 字串、g/ct 雙單位、UTC 序列化皆 validator 覆蓋。**結構穩定**。
- **K05 API/DTO**：縱切片有機讀 OpenAPI，冪等/分頁/錯誤 envelope 完整。僅完整 route 樹待 H-03，**但 slice 契約穩定**。
- **K03 狀態機（核心）**：quote/order/payment/workorder/inventory 轉換 + 不變量自洽、validator 真算。取消/退款規則待 PO P01、OrderStatus 遷移待 H、F4 直接領料待 E。
- **K06 權限/個資**：原則（預設拒絕、禁 email 授權、父子逐層、遮罩）穩定且 validator 以 `decideAuthz` 驗證；legacy 退場策略明確。但 **P04（會員↔客戶連結/合併政策）影響行為**。
- **K02 資料/ID**：核心業務模型（Quote/Order/Payment/WorkOrder/Reservation/StockMovement）形狀穩定，FK 表完整。但 **F1 媒體關聯 BLOCKED**、權威來源待 F+PO、孤兒盤點待 H 真 DB。
- **K07 事件**：envelope/候選事件清楚，但**事件名稱待 C/D/E 共凍**、可靠 outbox（H-04）未落地（且不改 #16）。

## 4. 就緒判定矩陣（建議，待 PO+主審裁決）

| 契約 | 閘門判定 | 可否 contract-first 接入 | 升 READY 的唯一前置 |
|---|---|---|---|
| **K04 金額/計量/時間** | 🟡→**建議 READY** | ✅ **可立即接入**（B/G/C 寫金額/時間處理與 contract test） | PO 確認*不預設*費率的呈現方式（R3）即可凍 |
| **K05 API（縱切片）** | 🟡→**建議 READY（slice）** | ✅ **slice 可接入**（B/G 對 OpenAPI 寫 contract test、mock provider） | H-03 route registry 收錄 slice；完整 API 面另批 |
| **K03 狀態機（核心路徑）** | 🟡→**核心建議 READY** | ✅ **核心可接入**（接受→訂單→付款→工單→預留/領退料主路徑） | 取消/退款（P01）、OrderStatus 遷移（H/#43）、F4（E）另凍 |
| **K06 權限原則** | 🟡 | ⚠ **原則可接入**（預設拒絕/禁 email/遮罩/負例） | 連結合併政策 P04（PO）→ 行為定案 |
| **K02 核心模型** | 🔴（媒體）/🟡（核心） | ⚠ **核心模型形狀可接入**；**媒體關聯不可** | **F1 媒體方案（F）**、權威來源（F+PO）、孤兒盤點（H+#43） |
| **K07 事件** | 🔴 | ⚠ 僅 B/G 可用候選事件 mock | **事件名稱共凍（C/D/E）** + H-04 可靠 outbox |

**白話結論**：
- **沒有任一契約可由我單方宣布 C0 凍結**——每項都還掛一個 PO 決策、他路線共凍、或 H 依賴。這是誠實結論，不灌水。
- **但 K04 / K05(slice) / K03(核心)** 已**穩定到足以讓其他路線「以 contract-first + fixtures 立即開工」**，不必等凍結；這正是契約先行的價值，且**安全**（不動共享 schema/API、不碰真 DB）。
- **K06 原則**可接入，**連結合併**待 P04。**K02 媒體**與 **K07 事件名稱**有硬阻擋，接入前須先解。

## 5. 「正式接入」的安全邊界（重要）

- **接入 = 各路線對照本契約 + `fixtures/` 撰寫服務介面與 contract test、用 mock provider 開發**。此為 contract-first，**不改共享 schema.prisma / 不建 migration / 不碰正式 DB / 不改既有 API**，完全在護欄內。
- **真正落地 FK/migration/DTO** 仍由 **H 單一整合責任人**在 **#43 資料庫重建 + 孤兒盤點**後串行執行；**C0 凍結後**才動共享 schema。
- 契約若在接入後需改 → 升版 + 影響清單 + 通知消費端（K05 §7），不默默改。

## 6. 給閘門的具體請求

1. **PO**：裁 K04（R3 呈現）、K03 取消/退款 P01、K06 連結合併 P04——這三項定了，對應契約即可凍。
2. **WEB-GPT R2**：覆核本判定與驗證器強化；裁定 K04 / K05(slice) / K03(核心) 可否標 🟢。
3. **F owner**：F1 媒體方案（建議 per-type join）、Work/Product 與 images Json/WorkImage 權威來源。
4. **C/D/E owner**：共凍 K07 事件名稱、K03 工單分段鍵與庫存異動類型、F4 直接領料是否納 C0。
5. **H**：#43 修復 + 孤兒盤點 + F2 循環 FK / F3 兩階段回填 / H-04 可靠 outbox 排程。

> 驗收命令：`node --test docs/planning/v2/domain-contracts/fixtures/validate.test.mjs` → **10/10 PASS**。實際 DB/API/競態 **NOT_RUN**（待 H + 真環境）。
