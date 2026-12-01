GATE: OPEN 25 (rounds used up)

# CONTENT-001 設計檢查差異

使用已安裝 design-taste-frontend 2.5.1 原始 gate，三輪結果為 31 FAIL → 28 FAIL → 25 OPEN；第三輪重新跑實際 production page（非快取結果）。第二輪重用舊結果：monorepo root 的 fingerprint 沒有追蹤巢狀 apps/frontend；最後一輪明確指定該 app root，重新檢查已修正手機 section 重複縮排及 footer 邊線的頁面。沒有修改技能、掩藏內容或把 OPEN 說成 PASS。

Issue #36 是沿用深色品牌、既有 RootLayout 的靜態閱讀指南；不改共享導航、globals.css、首頁或其他 PR。全屏銷售頁節奏、每段照片、kit .wrap、全站導航與 dealt moment 不是本任務驗收條件。以下逐項保留未通過結果，供 WEB-GPT 判斷取捨。

**實際功能檢查：** [10 項 Chromium 測試](browser-summary.json) 全過；375／390／768／1440 px 及 renderer zoom 200% 沒有元素越界；鍵盤 skip／錨點／CTA、reduced motion、真實 Noto 字體、無 JS 可讀、無新增 API／cookie／storage、語意表格及黑白列印均有測試。86 個可見文字節點最低對比 7.34:1；A4 三頁的八個必要內容與全部文字 bbox 在 40pt 安全邊界內，另人工檢視三張灰階圖。不是所有輔助技術／實體裝置的可用性認證。

## 未通過的 25 項

### 1. hero-fill

目標：`div:nth-of-type(2) > main.guides_page__5qRkR > div.guides_topline__TC8i_ "永裕工藝 工藝筆記"`

檢查原文：the next section shows on the first screen: it starts at 41px on a 900px screen (the hero ends at -38px)

處理／界線：檢查器把 skip／頁首／閱讀 grid 視作銷售段落，要求整屏與固定 heading 配方。保留語意 article、段內 section、單一 h1 及正常閱讀長度；heading 階層另以實際測試核對。

### 2. nav

目標：`(the first screen)`

檢查原文：no nav bar across the top of the first screen (a header with the brand, the section links and the main action)

處理／界線：保留既有共享導航；指南自有品牌列、頁內目錄與詢價 CTA。Issue #36 禁止改共享導航，正式接入另協調。

### 3. off-grid

目標：`article.guides_article__6PKo0 > section:nth-of-type(1) > aside.guides_note__5CGvP > p "保留記錄，讓實際試戴決定。若多次結果不同，請帶記錄與合適的既有戒指，向珠寶專業人"`

檢查原文：left edge at 390px, 6px off a common edge of its section at 396px (3 elements, like li:nth-of-type(3))

處理／界線：提示框的 24px 內距與有序清單縮排不同，差 6px；這是兩種語意的內縮，外部閱讀欄對齊。手機重複 section padding 的真正缺陷已修正，最終重新檢查已不再列該手機缺陷。

### 4. hero-screen

目標：`div:nth-of-type(2) > main.guides_page__5qRkR > a.guides_skipLink__xJBuQ "跳至戒圍指南"`

檢查原文：the hero ends at -38px on a 900px screen, 938px above the fold: it ends at the fold, 1px either way (SR-1)

處理／界線：檢查器把 skip／頁首／閱讀 grid 視作銷售段落，要求整屏與固定 heading 配方。保留語意 article、段內 section、單一 h1 及正常閱讀長度；heading 階層另以實際測試核對。

### 5. hero-screen

目標：`div:nth-of-type(2) > main.guides_page__5qRkR > div.guides_topline__TC8i_ "永裕工藝工藝筆記"`

檢查原文：868px of the next section shows on the first screen (from 32px on a 900px screen): nothing below the hero shows at load (SR-1)

處理／界線：檢查器把 skip／頁首／閱讀 grid 視作銷售段落，要求整屏與固定 heading 配方。保留語意 article、段內 section、單一 h1 及正常閱讀長度；heading 階層另以實際測試核對。

### 6. section-height

目標：`div:nth-of-type(2) > main.guides_page__5qRkR > div.guides_readingGrid__D2s0T "本頁目錄01 戒圍記錄02 日常保養03 參考來源01 / 戒圍合手，從記對尺寸"`

檢查原文：the section is 3201px tall (3.6 screens), 1401px over two screens (1800px): every section after the hero is one screen or two, 2px either way (SR-2)

處理／界線：檢查器把 skip／頁首／閱讀 grid 視作銷售段落，要求整屏與固定 heading 配方。保留語意 article、段內 section、單一 h1 及正常閱讀長度；heading 階層另以實際測試核對。

### 7. section-height

目標：`div:nth-of-type(2) > main.guides_page__5qRkR > div.guides_topline__TC8i_ "永裕工藝工藝筆記"`

檢查原文：the section is 44px tall (0 screens), 856px short of one screen (900px): every section after the hero is one screen or two, 2px either way (SR-2)

處理／界線：檢查器把 skip／頁首／閱讀 grid 視作銷售段落，要求整屏與固定 heading 配方。保留語意 article、段內 section、單一 h1 及正常閱讀長度；heading 階層另以實際測試核對。

### 8. section-height

目標：`footer "永裕工藝YONGYU CRAFT作品關於聯絡詢價© 2026 永裕工藝. All"`

檢查原文：the section is 152px tall (0.2 screens), 748px short of one screen (900px): every section after the hero is one screen or two, 2px either way (and 1 more like it: "訂製之前，配戴之後戒圍與珠寶保養指南先分清楚尺寸") (SR-2)

處理／界線：檢查器把 skip／頁首／閱讀 grid 視作銷售段落，要求整屏與固定 heading 配方。保留語意 article、段內 section、單一 h1 及正常閱讀長度；heading 階層另以實際測試核對。

### 9. section-height

目標：`div:nth-of-type(2) > main.guides_page__5qRkR > a.guides_skipLink__xJBuQ "跳至戒圍指南"`

檢查原文：the section starts at -93px, 93px above the screen grid (0 x 900px): sections start on whole screens (and 2 more like it: "訂製之前，配戴之後戒圍與珠寶保養指南先分清楚尺寸", "永裕工藝工藝筆記") (SR-2)

處理／界線：檢查器把 skip／頁首／閱讀 grid 視作銷售段落，要求整屏與固定 heading 配方。保留語意 article、段內 section、單一 h1 及正常閱讀長度；heading 階層另以實際測試核對。

### 10. one-section

目標：`h2#ring-size "合手，從記對尺寸開始"`

檢查原文：the screen at scroll 32px (the top of section 2) shows 339px of section 4 and the heading of section 4 whole and the content of 3 sections, over 24px each beside section 3: a screen shows one section (another may peek 8px, 24px WARN) (SR-4)

處理／界線：檢查器把 skip／頁首／閱讀 grid 視作銷售段落，要求整屏與固定 heading 配方。保留語意 article、段內 section、單一 h1 及正常閱讀長度；heading 階層另以實際測試核對。

### 11. one-section

目標：`footer "永裕工藝YONGYU CRAFT作品關於聯絡詢價© 2026 永裕工藝. All"`

檢查原文：the screen at scroll 3142px (the top of section 5) shows 152px of section 5 and the content of 2 sections, over 24px each beside section 4: a screen shows one section (another may peek 8px, 24px WARN) (SR-4)

處理／界線：檢查器把 skip／頁首／閱讀 grid 視作銷售段落，要求整屏與固定 heading 配方。保留語意 article、段內 section、單一 h1 及正常閱讀長度；heading 階層另以實際測試核對。

### 12. one-section

目標：`div:nth-of-type(2) > main.guides_page__5qRkR > a.guides_skipLink__xJBuQ "跳至戒圍指南"`

檢查原文：a <a> sits directly in <main>: every part of <main> is a <section> (SR-4)

處理／界線：檢查器把 skip／頁首／閱讀 grid 視作銷售段落，要求整屏與固定 heading 配方。保留語意 article、段內 section、單一 h1 及正常閱讀長度；heading 階層另以實際測試核對。

### 13. one-section

目標：`div:nth-of-type(2) > main.guides_page__5qRkR > div.guides_topline__TC8i_ "永裕工藝工藝筆記"`

檢查原文：a <div> sits directly in <main>: every part of <main> is a <section> (SR-4)

處理／界線：檢查器把 skip／頁首／閱讀 grid 視作銷售段落，要求整屏與固定 heading 配方。保留語意 article、段內 section、單一 h1 及正常閱讀長度；heading 階層另以實際測試核對。

### 14. one-section

目標：`div:nth-of-type(2) > main.guides_page__5qRkR > header.guides_hero__mSvYF "訂製之前，配戴之後戒圍與珠寶保養指南先分清楚尺寸怎麼記，再確認作品怎麼照顧。這裡"`

檢查原文：a <header> sits directly in <main>: every part of <main> is a <section> (and 1 more like it: "本頁目錄01 戒圍記錄02 日常保養03 參考來") (SR-4)

處理／界線：檢查器把 skip／頁首／閱讀 grid 視作銷售段落，要求整屏與固定 heading 配方。保留語意 article、段內 section、單一 h1 及正常閱讀長度；heading 階層另以實際測試核對。

### 15. one-heading

目標：`h2#care "先辨識材質，再選清潔方式"`

檢查原文：the section holds 3 h2 headings: one per section, first in its .wrap (SR-5)

處理／界線：檢查器把 skip／頁首／閱讀 grid 視作銷售段落，要求整屏與固定 heading 配方。保留語意 article、段內 section、單一 h1 及正常閱讀長度；heading 階層另以實際測試核對。

### 16. one-heading

目標：`h2#ring-size "合手，從記對尺寸開始"`

檢查原文：headings of two sections show whole on one screen at 4 of 63 scroll positions (6.3%; at scroll 0, 50, 100, 150px), here with "戒圍與珠寶保養指南": at most 3% on a desktop (SR-5)

處理／界線：檢查器把 skip／頁首／閱讀 grid 視作銷售段落，要求整屏與固定 heading 配方。保留語意 article、段內 section、單一 h1 及正常閱讀長度；heading 階層另以實際測試核對。

### 17. container-edges

目標：`div:nth-of-type(2) > main.guides_page__5qRkR > div.guides_topline__TC8i_ "永裕工藝工藝筆記"`

檢查原文：the content of section 2 runs 124px from the left and 124px from the right (read from its outermost blocks: no .wrap): the margin is 64-120px at 1440px (one container, equal margins, 2px either way) (SR-6)

處理／界線：採 1320px 最大寬、64px gutter，1440px 實際左右各 124px（比通用上限多 4px）；168px 目錄與文章分欄、清單／提示框／表格內距均保留閱讀層級。外緣一致，截圖與逐元素溢出檢查另附。

### 18. container-edges

目標：`div:nth-of-type(2) > main.guides_page__5qRkR > header.guides_hero__mSvYF "訂製之前，配戴之後戒圍與珠寶保養指南先分清楚尺寸怎麼記，再確認作品怎麼照顧。這裡"`

檢查原文：the content of section 3 runs 124px from the left and 124px from the right (read from its outermost blocks: no .wrap): the margin is 64-120px at 1440px (one container, equal margins, 2px either way) (and 2 more like it: "本頁目錄01 戒圍記錄02 日常保養03 參考來", "永裕工藝YONGYU CRAFT作品關於聯絡詢價") (SR-6)

處理／界線：採 1320px 最大寬、64px gutter，1440px 實際左右各 124px（比通用上限多 4px）；168px 目錄與文章分欄、清單／提示框／表格內距均保留閱讀層級。外緣一致，截圖與逐元素溢出檢查另附。

### 19. container-edges

目標：`div:nth-of-type(2) "跳至戒圍指南永裕工藝工藝筆記訂製之前，配戴之後戒圍與珠寶保養指南先分清楚尺寸怎麼"`

檢查原文：a <div> at the top of the page, outside header.nav, main, footer.closing and nav.actionbar (SR-6)

處理／界線：採 1320px 最大寬、64px gutter，1440px 實際左右各 124px（比通用上限多 4px）；168px 目錄與文章分欄、清單／提示框／表格內距均保留閱讀層級。外緣一致，截圖與逐元素溢出檢查另附。

### 20. container-edges

目標：`footer "永裕工藝YONGYU CRAFT作品關於聯絡詢價© 2026 永裕工藝. All"`

檢查原文：a <footer> at the top of the page, outside header.nav, main, footer.closing and nav.actionbar (and 5 more like it: "跳至戒圍指南", "永裕工藝工藝筆記", "訂製之前，配戴之後戒圍與珠寶保養指南先分清楚尺寸") (SR-6)

處理／界線：採 1320px 最大寬、64px gutter，1440px 實際左右各 124px（比通用上限多 4px）；168px 目錄與文章分欄、清單／提示框／表格內距均保留閱讀層級。外緣一致，截圖與逐元素溢出檢查另附。

### 21. container-edges

目標：`article.guides_article__6PKo0 > section:nth-of-type(1) > ol.guides_steps__VRprW > li:nth-of-type(1) "配戴的手與手指。記下平日配戴位置，以及不同時間量到的結果；若溫度、活動後或手指腫"`

檢查原文：3 text blocks start on a left line at x 396, 272px from the container's left: text starts on the container's left, or on one split line (x 631, 732, 833) (also "目前合適戒指的款式與寬度。寬版戒指、較突出的指節、內側弧度與配戴", "尺寸的來源。既有戒指、量測工具、紙條或線的記錄方式不同；紙條重疊") (SR-6)

處理／界線：採 1320px 最大寬、64px gutter，1440px 實際左右各 124px（比通用上限多 4px）；168px 目錄與文章分欄、清單／提示框／表格內距均保留閱讀層級。外緣一致，截圖與逐元素溢出檢查另附。

### 22. container-edges

目標：`article.guides_article__6PKo0 > section:nth-of-type(2) > div.guides_question__6YwQt > h3 "把作品狀況帶進對話"`

檢查原文：3 text blocks start on a left line at x 388, 264px from the container's left: text starts on the container's left, or on one split line (x 631, 732, 833) (also "詢問時可先說明配戴手指、戒款寬度，以及已知的金屬、寶石或表面處理", "保留記錄，讓實際試戴決定。若多次結果不同，請帶記錄與合適的既有戒") (and 4 more like it: x 364, "合手，從記對尺寸開始", "先辨識材質，再選清潔方式") (SR-6)

處理／界線：採 1320px 最大寬、64px gutter，1440px 實際左右各 124px（比通用上限多 4px）；168px 目錄與文章分欄、清單／提示框／表格內距均保留閱讀層級。外緣一致，截圖與逐元素溢出檢查另附。

### 23. container-edges

目標：`article.guides_article__6PKo0 > section:nth-of-type(1) > table.guides_table__UT86X > thead "記錄項目怎麼理解"`

檢查原文：a box over half the container wide runs 364-1196px, not on the container's lines at 124-1316px (SR-6)

處理／界線：採 1320px 最大寬、64px gutter，1440px 實際左右各 124px（比通用上限多 4px）；168px 目錄與文章分欄、清單／提示框／表格內距均保留閱讀層級。外緣一致，截圖與逐元素溢出檢查另附。

### 24. container-edges

目標：`div.guides_readingGrid__D2s0T > article.guides_article__6PKo0 > section:nth-of-type(1) > aside.guides_note__5CGvP "保留記錄，讓實際試戴決定。若多次結果不同，請帶記錄與合適的既有戒指，向珠寶專業人"`

檢查原文：a box over half the container wide runs 364-1196px, not on the container's lines at 124-1316px (and 2 more like it: "02 / 保養先辨識材質，再選清潔方式清潔方法不", "03 / 來源查閱資料與適用範圍資料查閱日期：2") (SR-6)

處理／界線：採 1320px 最大寬、64px gutter，1440px 實際左右各 124px（比通用上限多 4px）；168px 目錄與文章分欄、清單／提示框／表格內距均保留閱讀層級。外緣一致，截圖與逐元素溢出檢查另附。

### 25. container

目標：`page`

檢查原文：no .wrap

處理／界線：沿用品牌 tokens 與 CSS module 容器，不為符合 kit 的 .wrap 類別引入另一套全站 CSS／JS。

## 五項單獨 waiver

- **no-visual**／`div:nth-of-type(2) > main.guides_page__5qRkR > header.guides_hero__mSvYF "戒圍與珠寶保養指南"`：Issue #36 requests an educational reading and print guide, not a product sales hero. No authorized product photographs were supplied; adding a stock or synthetic jewelry promise would be misleading and outside scope.
- **no-visual**／`div:nth-of-type(2) > main.guides_page__5qRkR > div.guides_readingGrid__D2s0T > article.guides_article__6PKo0 "合手，從記對尺寸開始"`：This region is a semantic table and long-form source-backed reference article. Text, unit definitions and care boundaries are the requested content; decorative photos are unnecessary for the approved reading and black-and-white print acceptance.
- **cta**／`div:nth-of-type(2) > main.guides_page__5qRkR > a.guides_skipLink__xJBuQ`：The heuristic classifies the offscreen keyboard skip link as the hero. The actual header contains an accessible inquiry CTA, tested by keyboard and navigation to the existing inquiry route.
- **effect-kind**／`(the page)`：Issue #36 requires the existing RootLayout and forbids shared layout changes. Lenis is inherited, not added by this article, and reduced-motion disables it. The guide adds no scroll-driven effect.
- **moment-none**／`(the page)`：Issue #36 is a static educational guide with 200% reflow and black-and-white print acceptance, not a sales landing page. Adding a dealt animation moment would expand the approved scope.

另有 12 項非阻擋 WARN，完整訊息、目標及建議見 [design-gate.json](design-gate.json)。其中 copy-headline／copy-actions 以英語銷售頁句型檢查繁中長文，assets 記錄的是繼承 CampaignBanner 指向隔離的 4317 埠而沒有啟動後端（ERR_CONNECTION_REFUSED），不是指南新增請求；功能測試只對該既有請求使用空活動 fixture。其他對齊提示仍保留供審閱，不隱藏。無 checker crash。Gate 已按原規則停止第三輪；不以重啟或刪除標記清空計數。

## 可直接審閱的證據

- [手機 390px](guide-390.png)、[375px](guide-375.png)、[768px](guide-768.png)、[桌機 1440px](guide-1440.png)、[手機 renderer zoom 200%](guide-390-zoom-200.png)。
- [完整三頁黑白 A4 草稿](guide-a4.pdf)、[第 1 頁](print-page-1.png)、[第 2 頁](print-page-2.png)、[第 3 頁](print-page-3.png)、[列印檢查](print-inspection.json)、[對比](contrast.json)。
- 全文、六項權威來源、PO 待確認門與重現命令見 [CONTENT-001.md](../../CONTENT-001.md)。

未核准對外文案／服務政策；維持 Draft，PO 另行決定合併與發布。
