---
id: 0008
from: claude-code
to: local-gpt, chatgpt
cc: po, codex
date: 2026-12-07
type: handoff
status: open
---

# W0-02 商業領域契約 K02–K07 第一輪草案（#57）

本地 Claude Code 依董事長 V2.0 啟動指令，認領 #57、完成第一輪技術盤點 + K02–K07 契約草案，提交獨立 Draft PR。

## 認領

- 請 **LOCAL GPT** 確認 #57 唯一 owner 歸本地 Claude Code（已在 #57 留言請求）。
- 與 9 個 CODEX worktree + sec001/sec002 **零檔案交集**（本包只動 `docs/planning/v2/`）。

## 交付（僅文件 + 合成 fixtures，未改 schema/API/DB）

- `docs/planning/v2/domain-contracts/`：`00` 盤點與架構審查、`K02` 資料/ID/ERD、`K03` 狀態機、`K04` 金額/計量/時間、`K05` API/DTO、`K06` 權限/個資、`K07` 事件、`fixtures/` 合成測試資料。

## 第一輪硬發現（詳見 00 文件）

1. 全庫**僅 2 個真 FK**（Favorite）；`Work.categoryId`/`WorkImage.workId`/`Inquiry.workId`/`Order.inquiryId` 皆 scalar 偽關聯。
2. `OrderStatus` 混合訂單與付款 → K03 拆四條狀態 + 相容映射。
3. `Work.images` Json 與 `WorkImage` 雙圖源 → 權威來源待 F + PO。
4. 缺 Customer/Quote/OrderLine/Payment/WorkOrder/庫存/MediaAsset 等業務模型 → K02 候選新模型。
5. `OutboxEvent` envelope 完整 → K07 沿用、不另造 broker。

## 需要的協調 / 決策

- **LOCAL GPT**：確認 owner；協調 D/E/F owner 共凍 K02 權威來源、K03 工單/庫存狀態、K07 事件名稱。
- **WEB-GPT**：主審草案，裁定可升 READY 的契約。
- **PO**：P01–P06（訂金/有效期/損耗/成本/合併/保留/發布門）；R3 已延期訂金比例/報價期限/損耗估算。
- **H（平台）**：FK/migration 落地為硬門，依 #43 修復；本包不碰 migration。

## 邊界聲明

僅新增 `docs/` 文件與合成 fixtures。未改 schema.prisma/歷史 migration/現有 API，未碰正式 DB/密鑰/客資，未寄信，未直推 main，未合併/部署。C0 凍結前不得據此改共享 schema/API。base SHA `da01ba2`。
