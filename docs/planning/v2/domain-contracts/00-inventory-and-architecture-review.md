# 00 — 第一輪技術盤點與架構審查

> 實讀 `apps/backend/prisma/schema.prisma`（base `da01ba2`）、`PLAN.md`、開放 PR 清單與 worktree。
> 本文是 K02–K07 的事實基礎；所有契約決議以此處盤點為準，**不把 scalar 當 FK**。

## 1. 現有 11 models（權威事實）

| model | 表 | 角色 | 關鍵欄位 | 關聯現況 |
|---|---|---|---|---|
| `Product` | products | **legacy 商品目錄** | name, category(**String**), priceType, price/min/max, currency, imageUrl, isAvailable | 無任何關聯；與 Work 功能重疊，權威來源待決 |
| `Work` | works | **公開作品展示** | 多語文案、materials[]、techniques[]、priceType、`coverImage`、`images Json`、status(draft/published/archived)、SEO/AI 欄位、viewCount | `categoryId` **scalar**（非 FK）；`favorites` 關聯 |
| `WorkImage` | work_images | 作品多圖 | `workId`(**scalar**)、url、alt/caption、sortOrder | 與 `Work.images Json` **雙重圖源** |
| `Category` | categories | 分類 | slugZh/slugEn(unique)、nameZh/En | 無反向關聯（Work.categoryId 未連） |
| `Inquiry` | inquiries | 詢價 | name/email/phone/message、`products Json`、`workId`(**scalar,nullable**)、inquiryType、status、adminNote、repliedAt | **無 member/customer FK** |
| `Order` | orders | 訂單（**僅基礎**） | `inquiryId`(**scalar,nullable**)、`status`(pending/paid/cancelled/refunded)、`totalAmount`、currency、paymentMethod、paidAt | **無明細、無付款紀錄、無工單** |
| `Campaign` | campaigns | 活動橫幅 | title/subtitle/cta、isActive、start/endDate、bg/accentColor | 將延伸為主題引擎（K11/F-07） |
| `Member` | members | **登入身分** | email(unique)、passwordHash、verify/reset token、lastLoginAt | `favorites` 關聯 |
| `Favorite` | favorites | 收藏 | memberId、workId | **唯二真 FK**：→Member、→Work（Cascade、@@unique） |
| `SnapshotSequence` | snapshot_sequences | 快照序號 | scope(id)、currentSeq(BigInt) | 可供事件/快照排序 |
| `OutboxEvent` | outbox_events | 事件 outbox | eventId、topic、aggregateType/Id、eventType、payload、metadata、causation/correlationId、status、retryCount… | **完整 envelope,K07 直接沿用** |

enums：`PriceType` / `WorkPriceType`（fixed/range/inquiry）、`WorkStatus`（draft/published/archived）、`InquiryType`（artwork/custom/appointment/corporate/international）、`InquiryStatus`（new/pending/replied/contacted/negotiating/completed/closed）、`OrderStatus`（pending/paid/cancelled/refunded）。

## 2. 硬缺口（契約必須處理，呼應 #54 R2）

1. **偽關聯**：全庫**只有 2 個真 FK**（Favorite）。`Work.categoryId`、`WorkImage.workId`、`Inquiry.workId`、`Order.inquiryId` 都是 scalar + 可能只有 @@index。→ 建 FK 前先盤點孤兒資料與映射（需 H 的真隔離 DB），不得假設約束存在。
2. **OrderStatus 混用**：單一 enum 同時表「訂單」與「付款」狀態。→ K03 拆成**訂單生命週期 / 付款餘額 / 履約(工單) / 交付**四條狀態，並給既有 `pending/paid/cancelled/refunded` 的相容映射，不簡單改 enum 丟歷史。
3. **雙重圖源**：`Work.images Json` 與 `WorkImage` 表並存。→ K02 標權威來源待 F 路線 + PO 決議；契約先定「讀取優先序 + 遷移方向」，不本包動手改。
4. **缺業務模型**：無 `Customer`（僅 Member 登入身分）、無 `Quote/QuoteVersion/QuoteLine`、`OrderLine`、`Payment`、`WorkOrder`、`InventoryItem`、`MaterialLot`、`StockMovement`、`MediaAsset`、`ServiceCase`、`Certificate`、`GoldPriceObservation`。→ K02 列為候選新模型（重用既有、禁止另造重複 Order/Work/Member）。
5. **Inquiry 無身分連結**：不得以「email 相同」直接授權查詢（K06 鐵則）。需 Customer/Member 明確關聯與逐筆所有權。
6. **Product vs Work 重疊**：兩個類商品模型。→ 權威來源待決（候選：Work 為公開展示權威、Product 退役或轉內部；E 路線的 InventoryItem 才是實體 SKU）。

## 3. 可重用資產（不重造輪子）

- **OutboxEvent**：envelope 齊全（含 causation/correlation/retry/status）→ K07 事件全部掛這張，**不另造 broker**；交易內寫 outbox、consumer 去重。
- **SnapshotSequence**：per-scope BigInt 序號 → 事件順序 / 對帳快照。
- **Member / Favorite**：既有登入與收藏，B 路線補全而非重做（#14/既有頁）。
- **現有 Inquiry**：C-02 詢價案件重用，不另造詢價表。

## 4. 相關 PR 所有權圖（保留，不接管）

| 範圍 | PR | owner | 本包關係 |
|---|---|---|---|
| 功能補全/後台設計 | #14、#27 | 既有 | 只讀其契約，不改 |
| 後端資安 | #13、#15、#16、#20、#37 | 既有/CODEX | K06 引用其結論，不改碼 |
| DB 重建（**BLOCKED**） | #43 | CODEX | K02/K03 的 FK/migration 以 H-01 修復為硬門；本包不碰 migration |
| 內容/SEO/設計 | #38、#39、#45、#46、#47、#53 | 既有 | 不塞業務功能進舊 PR |
| CODEX worktrees | catalog-audit / db-recovery / inquiry-privacy / jewelry-guides / media-audit / upload-security / sec001 / sec002 | CODEX | 與 `docs/planning/v2/` 零檔案交集 |

## 5. 本包交付邊界

- 產出 K02–K07 契約文件 + 合成 fixtures（`fixtures/`）。
- **不改** schema.prisma / migration / 現有 API；**不碰**正式 DB。
- FK/migration 的實際落地屬 H（單一 schema/migration 整合責任人）+ #43 修復後，本包只提**增量設計 + 回滾/前進修復建議**。
