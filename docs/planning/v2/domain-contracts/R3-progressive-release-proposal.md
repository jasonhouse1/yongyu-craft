# R3 分項凍結與逐步放行提案（K02–K07）

> **目的**：回應「成熟契約不應因其他契約有缺口就卡在審查，否則平行開發被反覆審查拖慢」的治理訴求。
> 本文件是**提案**，呈 R3 主審 + PO 裁決；本地 Claude Code 不單方宣布凍結（C0 閘門屬 PO + 主審）。
> base `da01ba2` → 現行 head 見 PR #60。承接 `R2-review-and-readiness.md` 與 WEB-GPT R2-B PROVISIONAL 裁決。

## 1. 問題：單一「凍/不凍」二分讓成熟契約被拖住

目前狀態只有「C0 FROZEN / 未凍」兩級，加上 R2-B 的 PROVISIONAL。結果是：
K04、K05(slice)、K03(核心) 內部已自洽、validator 真算覆蓋、外部只剩「數值/呈現」級待決，
卻因 K02 媒體（F1）、K07 事件名（待 C/D/E 共凍）仍 BLOCKED，而**整包一起留在審查迴圈**。
每輪主審都重審全部契約 → 成熟的被反覆檢、下游不敢接、平行開發失去意義。

## 2. 提案：四級凍結分級（分項驗收）

| 級別 | 定義 | 下游可做什麼 | 進入條件 | 審查待遇 |
|---|---|---|---|---|
| **C0 FROZEN** | 全域凍結，動共享 schema/DB/API 的唯一前提 | 落地 FK/migration/DTO（由 H 串行） | PO + 主審 + 全跨路線共凍 | 退出常規審查，改正式變更管制 |
| **LOCAL-FREEZE（局部凍結）** | 契約在**書面界定的範圍內**穩定，視同已凍供接入 | 以 contract-first + fixtures **立即開工**（mock provider、contract test） | ①無未解內部矛盾 ②validator 真推導覆蓋 ③外部僅剩「數值/呈現」級（非結構）待決 ④**範圍邊界書面化** | **退出反覆審查**，改變更管制（版本+影響清單+消費端通知） |
| **PROVISIONAL（暫行）** | R2-B 現態：可隔離/可替換開發 | 隔離開發，不保證不重做 | 結構大致穩定但仍有結構級待決 | 留在審查迴圈 |
| **BLOCKED** | 有硬外部依賴未解 | 僅 mock 候選值 | — | 留在審查迴圈，聚焦解阻擋 |

**關鍵**：LOCAL-FREEZE 一旦核定，該契約**離開每輪全量複審**，只在「有人提升版」時觸發定向審查。
這就是「逐步放行」——審查資源集中在 PROVISIONAL/BLOCKED，成熟契約不再被重複檢。

## 3. 逐契約 R3 建議級別

| 契約 | 建議級別 | 書面範圍邊界（LOCAL-FREEZE 的凍結面） | 範圍外（仍 PROVISIONAL/BLOCKED） |
|---|---|---|---|
| **K04 金額/計量/時間** | **LOCAL-FREEZE** | 付款正負/2dp、退款上限去重、Decimal 字串規則、g/ct 雙單位、UTC 序列化 | PO「費率呈現方式」為*數值級*，不改結構 → 不阻凍 |
| **K05 API（縱切片）** | **LOCAL-FREEZE（限 4 條真路徑）** | accept / payments / reservations / me-orders 四路徑 + 冪等 scope + 分頁 + 錯誤 envelope | 完整 route 樹 → PROVISIONAL，待 H-03 registry |
| **K03 狀態機（核心路徑）** | **LOCAL-FREEZE（限主路徑）** | 接受→訂單→付款→工單→預留/領退料 的轉換與不變量 | 取消/退款(P01)、OrderStatus 遷移(H/#43)、F4 直接領料(E) → 另列 |
| **K06 權限原則** | **PROVISIONAL+** | 預設拒絕/禁 email 授權/父子逐層/遮罩/負例（原則可接入） | 會員↔客戶連結合併政策 P04(PO) → 行為定案前不升 |
| **K02 資料/ID** | **拆項**：核心模型 PROVISIONAL／媒體 **BLOCKED** | 核心業務模型形狀（Quote/Order/Payment/WorkOrder/Reservation/StockMovement）+ FK 表 | F1 媒體關聯(owner F)、權威來源(F+PO)、孤兒盤點(H+#43) |
| **K07 事件** | **BLOCKED** | — | 事件名稱共凍(C/D/E) + H-04 可靠 outbox（不改 #16） |

## 4. LOCAL-FREEZE 的安全性（為何可放行而不危險）

- 接入 = 各路線**對照契約 + `fixtures/` 寫介面與 contract test、用 mock 開發**；
  **不改共享 schema.prisma / 不建 migration / 不碰正式 DB / 不改既有 API**——全在既有護欄內。
- 真正落地 FK/migration/DTO 仍由 **H 單一整合責任人**於 **#43 重建 + 孤兒盤點**後串行，且**須 C0**。
- LOCAL-FREEZE 契約若需改 → **升版 + 影響清單 + 通知消費端**（K05 §7），不默默改；
  下游因此可安全地把它當「已凍」開工，這是契約先行的核心價值。

## 5. 調度缺口（影響逐步放行的前置，非本包可自解）

平行開發要跑起來，除了本包放行，另三個工作包需有人接：

| Issue | 工作包 | 認領/回報 | 與本包(W0-02)關係 |
|---|---|---|---|
| **#56** | W0-01 中央調度與基線盤點 **K01**（LOCAL GPT） | **無認領、0 回報** | **本包 K07 事件名共凍、K01 共享契約基線的真實上游**——未落地則 K07 無法解 BLOCKED |
| #58 | W0-03 CI/整合環境/發布安全 K09–K10（平台工程） | 無認領、0 回報 | H-03/H-04 整合期相關，非本包 contract-first 前置 |
| #59 | W0-04 3D/Gold Pulse/元件契約 K08/K11/K12（本地前端） | 無認領、0 回報 | 前端元件面，與本包領域契約無硬依賴 |

**建議**：PO / LOCAL GPT（指揮官）**優先解 #56 認領**——K01 基線 + C/D/E 事件名共凍一旦有人推，
K07 才可能離開 BLOCKED；#58/#59 屬其他路線調度，本包不越權認領或指派。

## 6. 給 R3 主審 / PO 的具體請求

1. **核定分級制度**（第 2 節）：是否採「LOCAL-FREEZE 離開全量複審、改變更管制」。
2. **逐項核級**（第 3 節）：K04 / K05(slice) / K03(核心) 可否標 **LOCAL-FREEZE**，即日供下游當「已凍」開工。
3. **PO 三裁**：K04 費率呈現(數值級)、K03 取消/退款 P01、K06 連結合併 P04。
4. **調度**：PO/指揮官優先處理 **#56** 認領，解 K07 上游。

> 驗收命令：`node --test docs/planning/v2/domain-contracts/fixtures/*.mjs`。
> 實際 DB/API/競態 **NOT_RUN**（待 H + 真環境）——LOCAL-FREEZE **不等於**通過真實整合驗證。

---

## 7. R3 主審裁決與 F01–F05 閉環（WEB-GPT R3，PR #60）

**R3-G（制度）**：主審**技術同意四級分級**（C0 FROZEN / LOCAL-FREEZE / PROVISIONAL / BLOCKED），**取消另創 PROVISIONAL+**。正式制度與局部凍結**仍須 PO 核定**；先在本 PR 以「候選登錄」使用，不擅改 PLAN/AGENTS。已核定面退出常規全量審查，僅變更/相依契約改動/重大安全或資料一致性缺陷/證據失效才定向重開；**不得靠不升版規避審查**。局部凍結不授權共享 schema/DB/API/合併/部署。

**R3-F（定向閉環，本輪已補修）**：主審注入反例，參考函式原仍不拒絕 → 已全部修正並加負回歸測試：

| 項 | 反例（原誤放行） | 修正 | 負回歸測試 |
|---|---|---|---|
| **F01** 授權 | `decideAuthz({authenticated:true},{private})` 因 `undefined===undefined` 誤 allow | 私有資源一律**顯式肯定才放行**：authenticated/active/verified 須 `===true`，principal/owner 非空，撤銷/過期 fail closed，parent 逐層 | `[NEG-R3-F01]` |
| **F02** 付款 | 退 50 引用僅 10 的原款、引用不存在原款、unknown kind in 計收、重複流水 | **逐原款剩餘上限** + 原款須存在 + **kind allowlist** + 缺幣別拒 + 流水去重；writeoff 不冒充實付、對齊 `paid_in_full` | `[NEG-R3-F02]` |
| **F03** 物料 | 同 reservation 領 A 退 B、用他筆預留釋放、憑空 `transfer_in`、`fulfillmentWithinCap(2,[3,-1])` | return/release 綁**同資產**（`r.key===key`）；transfer **配對守恆**（transferId、in≤out）；分段須**正整數+唯一**；adjust/scrap 需 reason+approver | `[NEG-R3-F03]` |
| **F04** 報價/冪等 | `validUntil="not-date"`、`now==validUntil`、缺 scope 的冪等 | 日期合法性檢查、`now>=validUntil` 即過期、**null validUntil 不視為永久**；冪等 scope 欄位+hash **全必填**、結構化序列化防碰撞 | `[NEG-R3-F04]` |
| **F05** 機讀 schema | `ReserveRequest.oneOf` 收 `itemId:null`、qty/amount 0、kind↔ref 僅 description、`OrderLifecycle` 缺宣稱狀態 | oneOf 分支改**非空 string**、金額/數量 **not-零**、`PaymentCreate` **allOf/if-then** 綁 kind↔direction↔ref、`OrderLifecycle` **x-declaredButOutOfSlice** 明示排除 | `[NEG-R3-F05]` |

> 驗收：`node --test …/fixtures/*.mjs` → **25/25 PASS**（原 20 + 新增 5 項 R3-F 反例）。真 HTTP/DB/race/security 仍 **NOT_RUN**；反例指的是**參考函式**，非正式系統。

**✅ PO 核定（2026-12-07，董事長）**：四級分級制度**正式採用**；K04-L1 / K05-L1 / K03-L1 / K06-L1（授權原則）之 **in-scope 凍結面核准為 LOCAL-FREEZE** → 即日**退出常規全量複審**，對應路線可正式按候選面接入。核准**僅限各列 in-scope 欄**；out-of-scope（P01 取消/退款、P04 連結合併、K04 費率呈現、完整 route 樹、K02 媒體、K07 事件）**仍未決**。LOCAL-FREEZE **不授權**動共享 schema/DB/API/合併/部署（R3-G 界線不變，仍須 C0 + H）。變更須升版 + 影響清單 + 通知消費端。

**R3-L｜LOCAL-FREEZE 候選登錄（PO 已核定 in-scope 面；out-of-scope 仍 PROVISIONAL/BLOCKED）**

| 契約 sub-ID | 版本 | 固定 SHA / 文件段落 | owner → consumer | in-scope（凍結面） | out-of-scope（仍未決/PROVISIONAL） | 證據 | 相依 | PO/主審確認 |
|---|---|---|---|---|---|---|---|---|
| **K04-L1** 金額表達 | v2 | 本次補修 commit / `K04 §1–§3` | 本包 → B/G/C | Decimal 字串、幣別必帶、不用 number、不靜默截斷、顯示＝入帳、g/ct 不混、UTC Z | DB 精度上限、全貨幣小數位、付款計算、期限政策（PO） | 25/25、OpenAPI Money | K01 基線 | ✅ PO 核准 2026-12-07 |
| **K05-L1** 4 路徑 API | 0.3.0-draft | 本次補修 commit / `slice.openapi.json` | 本包 → B/G | v2 命名空間、錯誤 envelope、分頁 shape（≤100/預設20）、DTO allowlist、4 路徑 request/response | 完整 route 樹、排序穩定性、生成 client（H-03） | 25/25、schema 結構斷言 | H-03 | ✅ PO 核准 2026-12-07 |
| **K03-L1** 核心狀態機 | v2 | 本次補修 commit / `K03 §1–§6` | 本包 → C/D/E | 一 Quote 一初始 Order、已接受版本不可變、付款/履約/工單分離、原子性不變量 | 取消/退款例外（P01）、OrderStatus 遷移（H/#43）、F4 直接領料（E）、DB 實作 | 25/25 | P01、#43 | ✅ PO 核准 2026-12-07 |
| **K06-L1** 授權原則 | v2 | 本次補修 commit / `K06 §0–§3` | 本包 → B/全路線 | 禁 email 授權、未證實預設拒絕、逐層授權、內部欄位白名單（**技術原則通過**） | 身分連結/合併/授權行為（P04）仍 PROVISIONAL | 25/25、`[NEG-R3-F01]` | P04 | ✅ PO 核准 2026-12-07 |
| K02 核心模型 | — | `K02` | 本包 → H | — | 核心 PROVISIONAL；**媒體 F1 BLOCKED**（owner F）、權威來源、孤兒盤點 | — | F、#43 | — |
| K07 事件 | — | `K07` | 本包 → C/D/E | — | **BLOCKED**：事件名共凍（C/D/E）+ H-04 可靠 outbox（不改 #16）；#56 是調度缺口但非唯一根因，H-04 與事件 owner/payload 仍須確認 | — | C/D/E、H-04 | — |

**調度補述（R3 主審）**：#56 是調度缺口但**不是 K07 唯一根因**，H-04 與事件 owner/payload 仍須確認；#58/#59 無留言**不等於**已確認本地無人，**不得自行接管**。
