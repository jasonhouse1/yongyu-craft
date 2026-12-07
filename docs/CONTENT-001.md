# CONTENT-001 戒圍與保養指南：審稿與驗收

**繁中內容草稿，待 PO／工坊核准，未發布。** Issue #36；CODEX（AI）實作，WEB-GPT 主審，Claude Code 待獨立審查。Base `cc80c0b4a46951f4be0035d62244eb619cef7327`。

## 可審閱交付與範圍

`/guides` 單頁，目錄依序為戒圍、保養、來源。完整繁中正文在 [page.tsx](../apps/frontend/app/guides/page.tsx)，可直接閱讀 [完整 A4 黑白草稿 PDF](verification/content001/guide-a4.pdf)；桌機、手機及列印附件見下方。

只有新 guides 路由／CSS module、tools/guides-check/、本文件及專用 workflow。沿用既有 RootLayout、品牌 tokens、Noto Sans TC／Serif TC 和既有 `/inquiry` CTA。不改首頁、導航、globals.css、作品／詢價／後台、媒體、DB、root／frontend package／lock／ci.yml；頁面 metadata 只設本頁 title／description，沒有新增 canonical、sitemap 或 SEO 基礎設施。

版型影響只限新路由：以 `.page` 的 scoped `:has()` 選擇器讓既有 PageTransition 的文章在無 JS／減少動態時可見，補足本頁繼承 Footer 的文字對比／觸控／列印，並覆寫全站手機 `section !important` 造成的重複縮排。沒有修改上述共享檔案；指南移除後 scoped 樣式失效。

## 資料核對（2026-12-01，Asia/Taipei）

| 草稿內容 | 已查閱的一手來源 | 採用與界線 |
| --- | --- | --- |
| 內徑／內周長、溫度、指節、寬版、紙條／線誤差及實測 | [GIA Ring Size Guide](https://4cs.gia.edu/en-us/blog/how-to-determine-ring-size-tips-and-ring-size-chart/) | 用 mm 清楚區分兩種量；提醒誤差與專業試戴。**未採用其國別尺寸表或任何數值換算，不宣稱台灣／國際標準。** |
| 指節、款式差異、列印比例限制 | [Tiffany Ring Size Guide](https://media.tiffany.com/is/content/Tiffany/Tiffany_Ring_Size_Guide) | 只採一般測量限制；沒有複製品牌圖、logo、紙尺、尺寸數值、可改圍範圍或服務政策。 |
| 金屬、表面處理、清潔劑及鑲嵌狀況 | [GIA How to Clean Jewelry](https://4cs.gia.edu/en-us/blog/holiday-buying-guide-clean-jewelry/) | 僅柔布／避免研磨與刺激化學品的一般保守提醒；不採通用浸洗／超音波／蒸氣配方。個別作品仍需確認。 |
| 珍珠 | [GIA Pearl Care and Cleaning](https://www.gia.edu/pearl-care-cleaning) | 柔布、避免化學品、禁超音波／蒸氣，串線／黏著另詢問。 |
| 祖母綠 | [GIA Emerald Care and Cleaning](https://www.gia.edu/emerald-care-cleaning) | 裂隙／填充會影響耐受性，不自行用超音波／蒸氣／高熱。 |
| 蛋白石 | [GIA Opal Care and Cleaning](https://www.gia.edu/opal-care-cleaning) | 高熱、驟變及化學品限制，實際處理與構造須確認，未提供一體適用洗法。 |

GIA care 文章以官方 `?wm=8001` 頁面讀得相同正文，網站連結使用乾淨的 canonical URL。Cartier 尺寸 PDF 曾回 403，未列為本稿採用來源；也未用次級網站替代其尺寸數值。來源是一般教育資料，不能證明本工坊特定商品的材質或服務條件。未使用照片、外來圖示、品牌 logo 或 AI 商品圖。

## PO／工坊審稿門

- [ ] 核准全部繁中文案、來源與表述，特別是寬版／指節及量測紀錄的實際詢問方式。
- [ ] 依真正販售材質、鍍層、表面處理、寶石／填充／黏著／鑲嵌狀況逐項確認適用提醒。
- [ ] 確認詢問 CTA 的工作流程；本稿沒有承諾免費服務、改圍可行性、保固、費用、時間或退換貨。
- [ ] 如果未來要尺寸對照表／紙尺，另驗證標準來源、品牌差異、100% 列印校準與真實工具量測；本版不能作量測尺。
- [ ] 導航正式接入由其負責人另協調；未核准前不新增現有導航連結。
- [ ] PO 另行核准內容、合併、部署；技術綠燈及本稿不等於發布核准。

## 隔離與可重現驗收

獨立分支 `feat/codex-jewelry-guides`／worktree；僅 127.0.0.1:4316 production next start，沒有 DB／會員資料／key。`tools/guides-check/` 是非 workspace 的獨立 pnpm 10.34.9 套件／lock，只有 Playwright 1.58.2，沒有改共享依賴。

```text
corepack pnpm@10.34.9 install --frozen-lockfile --filter frontend
cd tools/guides-check
corepack pnpm@10.34.9 install --ignore-workspace --frozen-lockfile
corepack pnpm@10.34.9 exec playwright install chromium
cd ../..
corepack pnpm@10.34.9 --filter frontend typecheck
corepack pnpm@10.34.9 --filter frontend lint
corepack pnpm@10.34.9 --filter frontend build
node tools/guides-check/run.mjs
```

本機 Google Fonts 有既知網路限制，production build 使用隔離驗證中已存在的 **216 個真 Noto WOFF2 公開產物**，不是假字體／fallback。可選 `font-cache.mjs <公開 Noto cache 目錄>` 只讀明確的公開 responses／WOFF2，不執行來源 CJS，不讀 .env／server／其他快取；產生本工具 artifacts/font-cache/ 與 SHA256 清單。Windows build 設 `NEXT_FONT_GOOGLE_MOCKED_RESPONSES` 為該 responses.cjs 的絕對路徑；只限隔離驗證，不設定於正式 runtime。

專用 `content-guides.yml` 在 Ubuntu24／Node20 安裝獨立測試依賴，**標準 next build 真正下載字體，不使用替代 cache**，接著執行同一套非零瀏覽器測試並上傳 artifact。最終 head 的 CI 結果見 PR，不把本機替代 build 當成標準網路 build。

瀏覽器驗證內容：375／390／768／1440、renderer CSS zoom 200% 與 720 CSS px／DPR2 的等效 reflow、語意 heading／table、鍵盤 skip／目錄／CTA、實際文字對比、減少動態、Noto 真載入、無 JS、無新增 API／cookie／storage、黑白列印及實際 A4 PDF。這不是實體 iPhone／Safari，也未操作實體印表機或原生 Chrome UI 的縮放選單；已明確區分模擬方式，不作精準量測承諾。

RootLayout 既有 CampaignBanner 的一次 API 請求在測試中以空活動 stub，不接 DB；Footer 的既有 Next Link 可能 prefetch。**指南本身沒有新增 fetch／追蹤／表單／cookie**，並停用自己的 Link prefetch。測試只把既有活動 API 列為允許項，沒有把全部網站請求說成零。

列印另以隔離 PyMuPDF 1.26.7 擷取八個關鍵文字與所有 text bounding boxes，核對 40pt 安全邊界並輸出逐頁灰階圖，再人工檢視；工具只在本任務 ignored artifacts 下安裝，不是 app 依賴。命令及最終證據見專用工具 README。

本機最終結果：**10 PASS／0 FAIL／0 SKIP**；typecheck／lint／production build PASS。86 個可見文字節點的最低對比 **7.34:1**。實際黑白 A4 為 **3 頁**，文字完整、所有 bbox 在安全邊界內，兩個表格均未裁切。證據：[瀏覽器摘要](verification/content001/browser-summary.json)、[對比](verification/content001/contrast.json)、[列印檢查](verification/content001/print-inspection.json)、[手機](verification/content001/guide-390.png)、[桌機](verification/content001/guide-1440.png)。

## 設計技能與限制

採 design-taste-frontend 的清楚文案、單一品牌系統、對比／鍵盤／減少動態與實際瀏覽器檢查。Issue #36 明定的既有品牌、長文／200%／列印與禁止改共享導航／版型優先：不另套淺色主題、全屏銷售段落、照片／3D、scroll moment 或 kit 全站 CSS／JS。技能原始檔未修改，未隱藏頁面或偽造檢查結果；通用 landing-page gate 的實際結果、未採用規則及理由另附 [設計檢查記錄](verification/content001/design-check.md)，不宣稱其所有規則都 PASS。

## 回滾

移除獨立 guides 路由、CSS、專用測試目錄／workflow 即可；沒有 DB／媒體／cookie 或現有導航回滾。Draft PR 尚未發布，維持待 WEB-GPT／Claude／PO 審閱。
