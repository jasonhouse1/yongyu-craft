# V2.0 商業領域契約（W0-02 / K02–K07）

> **Issue**：#57（W0-02 商業領域契約 K02–K07）。**上位追蹤**：#54。**設計規格**：#55。
> **Owner（候選）**：本地 Claude Code（待 LOCAL GPT 確認唯一認領）。
> **性質**：僅文件 + 合成 fixtures 的**契約草案**。**不改**共享 `schema.prisma`、歷史 migration、現有 API 實作。
> **狀態**：R1 補修後送 WEB-GPT **第二輪主審**；**C0 凍結前不得據此改共享 schema/API**。
> **base SHA**：`da01ba2`（origin/main）。**日期**：2026-12-07。
> **審查輪次**：R1（WEB-GPT CHANGES NEEDED，5×P0 + 4×P1）已逐項補修，見 §R1 對照。

## 這是什麼

為 C（銷售核心）/ D（工坊售後）/ E（實體庫存）/ B（會員）/ G（營運分析）跨模組**先行凍結最小共用契約**，
讓各路線在契約定案後可用合成 fixtures 平行開發，避免跨模組缺支援而返工。

本資料夾只產出**契約與測試資料**，對應 #54 的 C0 Gate 共用契約登錄 K02–K07。

## 文件索引

| 檔案 | 契約 | 內容 |
|---|---|---|
| [`00-inventory-and-architecture-review.md`](./00-inventory-and-architecture-review.md) | — | 實際 11 models 盤點、偽 FK/雙圖源/狀態混用等硬缺口、缺失模型、PR 所有權圖 |
| [`R2-review-and-readiness.md`](./R2-review-and-readiness.md) | — | **R2 深度審查**：對抗性自檢 F1–F5、逐契約重檢、**READY/BLOCKED 判定矩陣**、接入安全邊界 |
| [`R3-progressive-release-proposal.md`](./R3-progressive-release-proposal.md) | — | **R3 分項凍結提案**：四級凍結分級、逐契約建議級別、LOCAL-FREEZE 安全性、調度缺口(#56/#58/#59)、放行請求 |
| [`K02-data-and-id.md`](./K02-data-and-id.md) | K02 | ERD、資料字典、候選新模型、FK/unique/index、legacy mapping、權威來源決議 |
| [`K03-state-machines.md`](./K03-state-machines.md) | K03 | 訂單/付款/履約/工單/庫存狀態機、前置/actor/允許拒絕/補償/事件 |
| [`K04-amounts-units-time.md`](./K04-amounts-units-time.md) | K04 | Decimal 精度/幣別/捨入、重量純度單位、UTC↔Taipei、序號規則 |
| [`K05-api-dto-contract.md`](./K05-api-dto-contract.md) | K05 | API 版本化、request/response/error、分頁、idempotency、public/member/admin DTO |
| [`K06-authz-and-pii.md`](./K06-authz-and-pii.md) | K06 | 角色×操作×資源矩陣、逐筆所有權、欄位遮罩、無 email 授權、保留政策 |
| [`K07-events.md`](./K07-events.md) | K07 | base outbox 限制（實證行號）、H-04 須落地的可靠事件要求、同交易 vs 異步、補償 |
| [`schemas/slice.openapi.json`](./schemas/slice.openapi.json) | K05 | 縱切片**機讀契約**（OpenAPI 3.1）：route/method/actor/request/response/error/狀態/型別 |
| [`fixtures/domain-slice.fixtures.json`](./fixtures/) | — | 可重現合成測試資料（全鏈正常 + 負面/重送/併發/退款/授權/事件案例，含明確物料帳預期值） |
| [`fixtures/validate.test.mjs`](./fixtures/) | — | **非零驗證器**（node:test，純 Node）：實算物料守恆/付款、參考決策推導冪等/授權/事件、校驗 OpenAPI |
| [`fixtures/consumer-integration.example.mjs`](./fixtures/) | — | **消費端接入範例**：B/G/C 路線對契約+fixtures 的 contract test 示範（可跑） |

## K02–K07 就緒狀態（C0 檢核）

| 契約 | 狀態 | 阻擋 / 待決 |
|---|---|---|
| **K02 資料與 ID** | 🟡 DRAFT | 權威來源（Product vs Work、images Json vs WorkImage）待 F 路線 + PO 決議；legacy 孤兒盤點需真 DB |
| **K03 商業狀態** | 🟡 DRAFT | OrderStatus 拆分需與既有資料相容方案（依 H-01/#43）；部分依 PO（取消/退款規則 P01） |
| **K04 金額/計量** | 🟡 DRAFT（部分 BLOCKED） | 訂金比例/報價有效期/損耗率**依 R3 延期**、不設預設；成本計價政策待 PO（P02/P03） |
| **K05 API/DTO** | 🟡 DRAFT | 需與 H-03（API registry）協調；既有 `/api/*` 相容性以實際 route 盤點為準 |
| **K06 權限/個資** | 🟡 DRAFT | Member↔Customer 關聯/合併、保留/刪除政策待 PO（P04）；admin_key 退役依 H-02/#15/#37 |
| **K07 事件** | 🟡 DRAFT | 事件名稱待與 D/E owner 共凍；沿用 OutboxEvent 不另造 broker |

> 🟢 READY＝可供跨模組依賴；🟡 DRAFT＝審查中；🔴 BLOCKED＝有硬阻擋。

## ⚠ PROVISIONAL 隔離接入（依 WEB-GPT R2-B 裁決；**非 C0 凍結、無任一契約 READY**）

WEB-GPT R2-B（AI 技術主審，非 PO 合併批准）裁定下列**限定範圍**可作隔離/可替換開發，須標 **PROVISIONAL + 變更影響**，固定版本、可回退：
- **K04**：Decimal 字串、幣別/單位、UTC/Taipei 的**隔離顯示與測試**可用；**付款公式/捨入/資金操作未 READY**。
- **K05(slice)**：B/G/C 以目前版本作**可替換 mock、UI/DTO 草案、負例**；**非穩定 provider 契約**，生成 client/凍結待 A5+H-03。
- **K03(核心)**：**流程 UI/狀態示意、純規則/測試草案**；接受/扣料/付款的可靠業務交易規格**未 READY**。
- **K06**：預設拒絕/禁 email/欄位白名單**原則**可用；實際連結/角色/授權驗證**未 READY**。
- **K02**：核心形狀**候選可參考**，媒體 F1/資料來源/遷移待定；**K07** 僅候選 mock。

接入 = **不動共享 `schema.prisma` / 不建 migration / 不碰正式 DB / 不改既有 API**，契約變更走升版 + 影響清單（K05 §7）。
範例 [`fixtures/consumer-integration.example.mjs`](./fixtures/) 四例均標可替換 mock。**正式 C0 未通過；升 READY / 落地 FK/migration 仍待 PO + 主審 + H（#43 後串行）。** #56/#58/#59 認領由 LOCAL GPT 確認，不得冒稱各組已開工。

## R1 主審補修對照（WEB-GPT R1 → 本輪）

| R1 項 | 補修位置 |
|---|---|
| P0-1 報價接受冪等/聚合鎖/工單來源冪等 | K03 §1（聚合鎖/CAS/單一 Order/不可變/revision）、§4（`(orderLineId,fulfillmentSegment)` 1:N）；fixtures `concurrent_accept_two_versions`/`resend_accept_*` |
| P0-2 K06 email 授權 legacy 缺口 | K06 §0（`member-profile.controller.ts:148-162` 實證 + 退場策略）、§1-§3 細分角色/父子授權、§7 負例 |
| P0-3 物料守恆 | K02 §3 exactly-one、K03 §5 不變量與公式；fixtures 明確物料帳 + validator 實算（含 0.5g 懸置預留釋放） |
| P0-4 付款與 legacy | K04 §2 正數+kind+direction、§3 應收/實收公式、退款上限；K03 §7 舊 OrderStatus 不推論 |
| P0-5 事件非既有能力 | K07 §0 base 限制（實證行號）、§2 H-04 要求、§3 同交易 vs 異步；fixtures `event_*` |
| P1-6 K05 機讀契約 | `schemas/slice.openapi.json`（OpenAPI 3.1）、K05 §1/§4 冪等 scope+hash+TTL+重送驗權 |
| P1-7 ERD/字典/fixture 對齊 | K02 §2 基數修正/§5 FK-onDelete 表/MediaAssetRef 多引用、K04 §4 g/ct 雙單位、§5 UTC 序列化 |
| P1-8 完整狀態轉換表 | K03 §1-§6 actor/前置/禁止/結果/事件/補償；fixtures 全鏈 + 結構化 expect |
| P1-9 驗收非零驗證器 | `fixtures/validate.test.mjs`（10/10 PASS）、本 §驗收矩陣 |

## R2 主審補修對照（WEB-GPT R2-A1~A7 → 本輪）

| R2 項 | 補修 |
|---|---|
| A1 付款/精度 | K04 退款上限去重複（可退現金餘額、分幣別/原款）、writeoff=none 非現金、§3 排除 writeoff、顯示=儲存；`toScaled` 精度超限**拒絕**；`paymentState` 校驗 scale/正數/幣別/kind-direction/refPaymentId/退款上限；consumer G 範例排除 writeoff |
| A2 報價/舊單 | K03 接受守衛＝sent+未過期+active+同Quote+尚無單；**已接受不可變**（撤銷走 Order 取消、不 revoke/supersede accepted）；`Order.quoteId` unique + 複合 FK；§7 舊 paid 不臆測、改 `pending_manual`；補償中間狀態納 enum |
| A3 庫存/工單 | `runLedger` 重寫：嚴格 XOR、正量、reservationId 綁定、來源追蹤、issue≤剩餘、單位一致；無來源退料/負量/無預留領料全拒（負對照） |
| A4 權限 | `decideAuthz` 以 session(authenticated+verified+active+principal) 推導、**不信任 flag/email**；guest 假 flag/換信箱同 email/未驗證/撤銷/父子/跨客 全拒；K06 註明 verified_email+self_confirm 不足需個案核准 |
| A5 機讀契約 | OpenAPI 縮到**實際 4 路徑** + `x-coverage` 已/未涵蓋清單；補必填 path 參數、PaymentCreate/Payment 輸入輸出分離、`additionalProperties:false`、ReserveRequest `oneOf` XOR、reserve 回 reservationId；冪等存鍵 scope + TTL 到期金錢/庫存不可重做 |
| A6 跨 owner | K02 FK 表補 Inquiry.customerId/goldSnapshotId/Reservation XOR/Delivery/ServiceCase/Certificate.originDocId + 歷史禁 cascade；K07 inbox 同 tx/lease fencing/sequence scope/跨聚合不保證全局/對外非 exactly-once（標 BLOCKED） |
| A7 驗收 | 反例納負對照（對錯誤輸入斷言拒絕、不硬編 expected）；README/PR/readiness/bus 同步實際接入狀態與測試數、固定 head、NOT_RUN |

## 驗收（R3 後；固定 head、含反例負對照）

- 命令：`node --test docs/planning/v2/domain-contracts/fixtures/*.mjs`
- 結果：**25 tests / 25 pass / 0 fail** ＝ validator 21（R2 反例 + **R3 主審反例 F01–F05 負對照**：授權缺欄/過期 fail-closed、退款逐原款上限/引用不存在/未知 kind/缺幣別/重複流水、物料領A退B/他筆預留釋放/憑空 transfer_in/負量重複分段、報價非法 validUntil/now==validUntil/缺 validUntil/缺冪等 scope、機讀 schema oneOf 擋 null/非零/if-then/狀態明示排除——**全部斷言拒絕**）+ consumer 接入範例 4。R3 四級分級與 LOCAL-FREEZE 登錄見 [`R3-progressive-release-proposal.md`](./R3-progressive-release-proposal.md)。**PO 已核定（2026-12-07）**四級制度 + K04-L1/K05-L1/K03-L1/K06-L1(原則) 之 in-scope 面為 **LOCAL-FREEZE**，退出全量複審、開放按候選面接入；out-of-scope(P01/P04/K04 呈現/完整樹/K02 媒體/K07 事件)仍未決；仍不授權動共享 schema/DB/API/合併/部署。**R3 定向複核後**(見 §7.1/§7.2)：本包宣告 **W0-02 草案交付完成**、跨 owner 與未凍結面待整合(轉 C/D/E/H)——**非 C0 READY、非合併許可**，PR 維持 Draft。
- JSON（fixtures + OpenAPI）可解析：PASS。
- **界限（不冒稱）**：這**不是**真實 HTTP/DB/併發/安全驗證；循序模擬 ≠ 真併發。**NOT_RUN**：實際 DB/API/race/security、孤兒盤點（待 H + 真環境、#43 硬門）。
- validator 以**嚴格參考函式**實算並對錯誤輸入拒絕，測試不硬編 expected。

## 需跨 owner 共審/共凍事項（升 READY 前置）

| 事項 | 需求 owner |
|---|---|
| Work/Product、images Json/WorkImage 權威來源 | F + PO |
| 事件名稱/payload 形狀凍結 | C + D + E |
| 工單履約分段鍵、庫存異動類型與單位 | D + E |
| 舊 OrderStatus → 新 lifecycle/payment 遷移方案 | H（#43 修復為硬門）+ C |
| legacy `GET /inquiries` 退場、admin_key 退役 | H + C + B（#37/#15） |
| 可靠 outbox（tx-aware/inbox/lease） | H-04（不改 #16） |

## PO 待決清單（不阻擋不相關工作；未決項以可配置欄位或封存操作，不偷設默認值）

- **P01**：訂金比例／開工條件／尾款交付／退款取消改單規則。（R3：不作對客自動設定）
- **P02**：報價有效期、金屬取樣時點、折讓/稅額欄位與幣別、誰可核准。（R3：有效期不固定）
- **P03**：庫存成本計價、重量精度/合理耗損、寄售/寄存/委外與調整核准。（R3：損耗不估算）
- **P04**：客戶↔會員關聯與合併、資料保留/刪除/稽核、角色與可見欄位。
- **P05**：售後範圍、保養/保固/改圍/維修費及期限、政策文案。
- **P06**：發布 RPO/RTO、效能與監控目標、線上金流/外部寄信/付費服務是否啟用。

## 護欄（本工作包嚴守）

- 僅文件 + 合成 fixtures。**不改** `schema.prisma`、歷史 migration、現有 API。不碰正式 DB/密鑰/客資、不寄真信、不直推 main、不合併/部署。
- 合成資料**不得進正式 runtime**；mock 測試成功**不等於**真實整合成功。
- 不接管 #40/#34/#41/#43 等既有授權工作與其分支。
- 共享核心檔案（schema.prisma、server.ts、route registry、CI）由 H 單一整合責任人串行處理;本包只提「增量設計 + 回滾/前進修復方案」，不平行自改。
