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

## ✅ 已開放 contract-first 接入（本包 R2 判定，即刻生效）

**K04 金額/計量/時間、K05 API(slice)、K03 狀態機(核心路徑)** 契約已穩定，**即日起開放其他路線以 contract-first 方式接入**（對本契約 + `fixtures/` 開發與 contract test）。
- 接入 = **不動共享 `schema.prisma` / 不建 migration / 不碰正式 DB / 不改既有 API**，完全在護欄內。
- 範例：[`fixtures/consumer-integration.example.mjs`](./fixtures/)（B 會員 / G 報表 / C 銷售 四個可跑接入斷言，`node --test` 4/4 PASS）。
- **C0 凍結（定稿）與真正落地 FK/migration** 仍是 PO + 主審閘門 + H（#43 後串行）；開放接入只讓各路線先行開工、不等凍結，契約若變更走升版 + 影響清單（K05 §7）。
- K06 原則可一併接入（預設拒絕/禁 email/遮罩/負例）；**連結合併（P04）待 PO**。K02 媒體（F1）、K07 事件名稱有硬阻擋，**暫不接入**。

> 下列狀態表為閘門凍結用途；開放接入不等於 C0 凍結。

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

## 驗收（P1-9）

- 命令：`node --test docs/planning/v2/domain-contracts/fixtures/validate.test.mjs`
- 結果：**10 tests / 10 pass / 0 fail**（實算物料守恆、付款公式、冪等/授權/事件結構、OpenAPI 形狀）。
- JSON 可解析：PASS。
- **NOT_RUN**（依設計，H migration + 真環境後才跑）：實際 DB/API/競態、孤兒資料盤點、真實併發鎖。
- 界限：validator 只證**契約自洽與 fixture 數值自洽**，不證正式實作；合成資料不進正式 runtime。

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
