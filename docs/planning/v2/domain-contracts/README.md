# V2.0 商業領域契約（W0-02 / K02–K07）

> **Issue**：#57（W0-02 商業領域契約 K02–K07）。**上位追蹤**：#54。**設計規格**：#55。
> **Owner（候選）**：本地 Claude Code（待 LOCAL GPT 確認唯一認領）。
> **性質**：僅文件 + 合成 fixtures 的**契約草案**。**不改**共享 `schema.prisma`、歷史 migration、現有 API 實作。
> **狀態**：草案送 WEB-GPT 主審；**C0 凍結前不得據此改共享 schema/API**。
> **base SHA**：`da01ba2`（origin/main）。**日期**：2026-12-07。

## 這是什麼

為 C（銷售核心）/ D（工坊售後）/ E（實體庫存）/ B（會員）/ G（營運分析）跨模組**先行凍結最小共用契約**，
讓各路線在契約定案後可用合成 fixtures 平行開發，避免跨模組缺支援而返工。

本資料夾只產出**契約與測試資料**，對應 #54 的 C0 Gate 共用契約登錄 K02–K07。

## 文件索引

| 檔案 | 契約 | 內容 |
|---|---|---|
| [`00-inventory-and-architecture-review.md`](./00-inventory-and-architecture-review.md) | — | 實際 11 models 盤點、偽 FK/雙圖源/狀態混用等硬缺口、缺失模型、PR 所有權圖 |
| [`K02-data-and-id.md`](./K02-data-and-id.md) | K02 | ERD、資料字典、候選新模型、FK/unique/index、legacy mapping、權威來源決議 |
| [`K03-state-machines.md`](./K03-state-machines.md) | K03 | 訂單/付款/履約/工單/庫存狀態機、前置/actor/允許拒絕/補償/事件 |
| [`K04-amounts-units-time.md`](./K04-amounts-units-time.md) | K04 | Decimal 精度/幣別/捨入、重量純度單位、UTC↔Taipei、序號規則 |
| [`K05-api-dto-contract.md`](./K05-api-dto-contract.md) | K05 | API 版本化、request/response/error、分頁、idempotency、public/member/admin DTO |
| [`K06-authz-and-pii.md`](./K06-authz-and-pii.md) | K06 | 角色×操作×資源矩陣、逐筆所有權、欄位遮罩、無 email 授權、保留政策 |
| [`K07-events.md`](./K07-events.md) | K07 | 沿用 OutboxEvent 的事件 envelope、候選事件、去重/順序/重試/補償 |
| [`fixtures/`](./fixtures/) | — | 可重現合成測試資料（正常/負面/重送/併發案例） |

## K02–K07 就緒狀態（C0 檢核）

| 契約 | 狀態 | 阻擋 / 待決 |
|---|---|---|
| **K02 資料與 ID** | 🟡 DRAFT | 權威來源（Product vs Work、images Json vs WorkImage）待 F 路線 + PO 決議；legacy 孤兒盤點需真 DB |
| **K03 商業狀態** | 🟡 DRAFT | OrderStatus 拆分需與既有資料相容方案（依 H-01/#43）；部分依 PO（取消/退款規則 P01） |
| **K04 金額/計量** | 🟡 DRAFT（部分 BLOCKED） | 訂金比例/報價有效期/損耗率**依 R3 延期**、不設預設；成本計價政策待 PO（P02/P03） |
| **K05 API/DTO** | 🟡 DRAFT | 需與 H-03（API registry）協調；既有 `/api/*` 相容性以實際 route 盤點為準 |
| **K06 權限/個資** | 🟡 DRAFT | Member↔Customer 關聯/合併、保留/刪除政策待 PO（P04）；admin_key 退役依 H-02/#15/#37 |
| **K07 事件** | 🟡 DRAFT | 事件名稱待與 D/E owner 共凍；沿用 OutboxEvent 不另造 broker |

> 🟢 READY＝可供跨模組依賴；🟡 DRAFT＝審查中；🔴 BLOCKED＝有硬阻擋。目前全為 DRAFT，待 WEB-GPT 主審 + LOCAL GPT 協調 D/E/F owner 後逐項升 READY。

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
