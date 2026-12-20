# K13 — Adaptive Localization Engine 契約（前後台共用）

> 契約面；呈共審（A-09/B-07/F-08/H-08、#59/K08）與 PO。本地 Claude Code 草案。
> 原則：**key-first、內容與畫面解耦、發布前翻譯、呈現不改值、新增語言零頁面複製零欄位新增**。
> 真實瀏覽器/DB/API/安全 **NOT_RUN**（本包僅契約 + 合成驗證）。

## 1. Key-first authoring（著作期）

- 所有**新** user-facing 靜態文字（nav/CTA/表單/驗證/aria/空態/SEO/通知/3D overlay/後台標籤）一律用**型別化 semantic namespace key + 具名參數**，採 **ICU MessageFormat（或等效）** 處理複數/性別/數字/日期；**不以原句作 key、不拼接句子**。
  - key 形如 `nav.catalog.title`、`checkout.payment.dueLabel`、`inventory.table.col.onHand`；參數具名 `{count}`、`{amount}`、`{locale}`。
  - 一次只編輯**源文（source string）**；AST/CI 擷取 key、檢查參數一致與**硬編碼字串**（合法例外需可稽核註記）。
- 既有 `89/58` keys 與 `31` 缺鍵**分批遷移**，原任務不返工；**新功能禁止新增硬編碼 UI 字串**（例外記錄）。
- **不翻譯**：機器識別碼（API code/state/id/SKU/品牌名）、使用者原始輸入、姓名、證書原文、數值。

## 2. Source of truth（兩類內容分治）

| 類別 | 來源 | 管理方式 |
|---|---|---|
| 程式靜態訊息 | **版本化 source registry** | key/參數/預設文案（預設 locale＝`zh-TW`），版本化、hash |
| 動態內容（商品/活動/分類/媒體 alt/品牌文） | **locale-keyed entity translations** | **唯一 (entityType, entityId, field, locale)**；entityType/entityId 為**多型引用，非單一真 FK**，實作採 **per-type join 或受控 authority 表**（候選待 F/H 定）；**不得每增語言加欄位** |

- entity translations 以**關聯表**存（非每語言一欄）；新增語言 = 新增 row，不改 schema 形狀。
- 使用者原始輸入/姓名/證書原文/SKU/品牌/數值**保留原文**；API 穩定 code 不隨語言變。

## 3. 自動增量翻譯（離線 job，發布前）

- 新增 locale 或 source revision → 產生**可重試、可暫停的離線翻譯 jobs**；**不在訪客請求中呼叫 AI**。
- **需更新判定** = `hash(source) + context + (key|entityField) + locale + glossary/promptVersion`；來源更新**只標受影響翻譯 stale**，不重跑全站、**不覆蓋人工核准版本**。
- 翻譯來源優先序：**精確核准 TM（translation memory）> 近似匹配（僅建議）> AI 草稿**。共用翻譯記憶庫/珠寶術語表/品牌語氣/地區詞彙/截圖語境。
- 競態控制：**revision CAS、job 去重、限額、錯誤重試**。
- **資料治理（硬規則）**：不將客資/密鑰/私有詢價/未核准資料傳外部供應商；**不擅自購買**模型/API/TMS。
- **AI 禁改**：價格、材質/純度數值、條款；所有模板參數與資料結構受保護。

## 4. Translation Studio（後台 F-08）

- 功能：新增語系（registry、字體/dir、fallback）、掃描缺譯、批次生成草稿、**預覽實際頁面**、逐語系審核、**版本化原子發布**、回退、匯出/匯入（XLIFF/JSON 候選）。
- 狀態機：`draft → reviewed → published`，來源更新使對應翻譯轉 `stale`。
  - 低風險 UI 可批次審核；**品牌/珠寶規格/交易/法律/安全**文案**需人工確認**。
  - **重要內容缺譯 → 阻擋對應頁面發布**；過期（stale）job **不可發布**；**不覆蓋**人工核准版本、**不假成功、不自動發布**。
- 「產生翻譯／重新翻譯／審核發布」是**另類操作按鈕**，與訪客語言切換**明確區隔**；顯示目標語系/範圍/受影響內容/缺譯數/已核准狀態，確認後才建任務；長任務可查進度/失敗/重試/取消。權限與成本護欄照 §3。

## 5. Runtime（前後台共用載入）

- 共用 Next.js 15 頁面 / 3D 場景 / 業務邏輯；按 **locale registry** 讀**已核准、不可變 locale pack**。
  - pack 按 **namespace 分包**，帶 **manifest + schema version + hash**，快取/ETag，**原子切換**。
  - fallback：**last-known-good**，最終 **bundled `zh-TW`**；故障不影響基本瀏覽/詢價/會員操作。
  - **伺服器與 client hydration 一致**；**訪客請求不呼叫 AI**。
- 目標是**內容發布**而非重新 build；但新增**程式 key/能力/字體/新 script**仍走正常 PR/deploy（**不承諾無限語言零工程**）。
- 語系**只影響呈現**：數值/金價/**已接受報價不變**；通知記**實際發出版本**。報表金額/單位**只按 locale 格式化，不改值/幣別/原始時間**。

## 6. Locale / market registry

- **BCP47**、語言自稱（endonym）、**LTR/RTL**、CJK/越南變音/長字串容納、啟停與 fallback、locale-aware 路由與 cache、SSR/SEO **canonical/hreflang/sitemap（只公開已核准）**。
- **保留中文舊 URL**；表單/登入/收藏/可行 3D 鏡頭於切換時保留。
- 季節主題（#55）與市場排程分離；**中國大陸網路可達性/CDN/字體/外部服務/合規另驗**，不能以翻譯代替。

## 7. public / member / admin 隔離（PO R3.5）

- **同一** registry/compiler/translation workflow；**獨立 namespace/manifest/cache/access control**。
- **admin-only pack 不得**經匿名 endpoint/public CDN/公開 SEO 洩漏；回退 pack 與**權限範圍一致**，故障仍可讀可操作。
- admin 預設 `zh-TW` + 個人語言偏好；切換**不改他人設定或全站預設**。登入頁僅用**經核准的非敏感** auth 字串。
- 介面語言、內容編輯語言、前台預覽語言、客戶通知/單據語言、market/currency/timezone **各自獨立**。
- 切換同頁**保留身份/篩選/分頁/排序/未儲存表單/編輯目標**，必要時提示取消，**不默默丟失、不重送 mutation**。

## 8. 語言入口行為契約（#55 §10–§12；造型待 PO 藝術確認）

- **中立化（硬規則）**：入口圖示/固定按鈕外觀**不得**嵌入「繁中/EN/ZH」或任何固定語言文字/縮寫，**不以國旗**代表語言；圖示**不因 locale 或新增語言而重畫**。
- tooltip/aria-label 走**當前語系 key**；無障礙名稱明示「切換語言」。展開後由 **registry** 列出各語言**自稱**與**當前選取**。
- 前台/會員/後台**同一行為與語意 tokens**，各自表面/排版；前台精品、會員一致、後台 Operate 密度優先；**不強制 WebGL/3D**。
- **前案已否決**（#55 §11）：黑金框、金屬經緯儀、卡片格選單、裝飾動畫、`Language Atelier` 命名**不採用**。候選方向（**閉合態一律中立圖形，不顯示任何語言字母/名稱/國旗；展開後才由 registry 列出各語言自稱**，見 §12）：A 編輯式導覽文字入口（閉合＝單一中立細線圖示＋克制方向提示，展開為單欄無卡片語言目錄，當前選取以狀態標記非閉合顯示）；B 整合至導覽側欄/索引的語言區（同一中立入口在第一層，展開才顯示自稱）。**至少 2 個真正不同構圖**，置於真實首頁/作品詳情/季節場景/行動版比較，PO 視覺驗收。
- 狀態矩陣：`default/hover/focus-visible/pressed/open/selected/loading/success/error/retry/disabled/offline/reduced-motion`；**文字＋符號**表達狀態，不單靠顏色。原生可訪問 button + 合適 dialog/listbox 語意、`aria-expanded/controls`、鍵盤 Tab/方向鍵/Enter/Escape、關閉還焦、觸控與螢幕閱讀器。對比 4.5:1（一般）/3:1（大字與非文字控制）。
- 切換 runtime：只切**已核准 pack**，載入成功後**原子更新**文案 + `html lang/dir` + URL/metadata + 個人偏好；慢網路顯示局部進度，失敗**保留舊語系可重試**，**不露 key、不半切換、不丟表單/登入/篩選/3D 鏡頭、不重送 mutation**；連點只採**最後有效請求**（取消/版本守衛）。只預載必要資源，**不預載全部 11 包、不每次切換重建整個 3D 場景**。

## 9. 本契約**不**決定的事（待他路線/PO）

- 具體 i18n runtime、AI/TMS 供應商、資料模型落地、發布機制（共審 + H 整合）。
- 語言入口最終造型/色彩/圖示/動效（PO 藝術確認）。
- 市場/幣別/配送/法律政策（非本引擎；語言與市場分離）。
- 既有 `89/58` key 遷移與缺鍵補齊的實際 PR（分批、不返工）。
