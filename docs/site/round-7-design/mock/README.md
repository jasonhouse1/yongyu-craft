# 第7輪靜態設計原型

以本機Microsoft Edge直接開啟 `index.html`，不需啟動伺服器、不需下載依賴。此資料夾為隔離設計稿，沒有連接網站API、資料庫、郵件或真實詢價服務。

## 四頁、八個主要畫面

| 頁面 | HTML | 桌面1440×900 | 手機390×844 |
| --- | --- | --- | --- |
| 首頁首屏 | [home.html](home.html) | [PNG](screens/home-1440.png) | [PNG](screens/home-390.png) |
| 型錄 | [works.html](works.html) | [PNG](screens/works-1440.png) | [PNG](screens/works-390.png) |
| 旗艦詳情 | [work.html](work.html) | [PNG](screens/work-1440.png) | [PNG](screens/work-390.png) |
| 品牌頁 | [about.html](about.html) | [PNG](screens/about-1440.png) | [PNG](screens/about-390.png) |

完整PNG清單在 [screens/INDEX.md](screens/INDEX.md)，共18張：八張主要視窗、四張詳情／品牌長頁、兩張元件狀態長頁、四張首頁0秒／3秒版位。首頁主要視窗為7.2秒完成態。

## 圖像、狀態與時間

- 全部珠寶圖均為本原型自繪SVG設計佔位；每個圖框及全站頂部均有揭露，不是真商品、實拍、寶石規格或工藝證明。
- 作品名稱、價格、供應、材質、品牌史與工坊內容均待確認。原型沒有新增真實商品或工坊宣稱。
- `states.html` 展示default／hover／focus／disabled四態，並明標hover與focus為狀態樣張；實際按鈕也有CSS hover與鍵盤focus。
- `home.html?frame=0`、`?frame=3`、`?frame=7.2`為可重現的時間軸靜態樣張，不冒稱是實際錄影逐格截取。`home.html`或`?play=1`可播放候選開場並使用暫停、略過、重播。
- 品牌、品類、CTA從首次內容繪製起可用；一般演出7.2秒、reduce候選0.6秒微光。短版仍待藝術核定，不是正式網站已更動偏好。
- 桌面型錄4:3（624×468），手機1:1（342×342）；這是依實際選品資訊可見性修訂的候選，不改apps/的現行比例。
- 會員入口通往停用狀態樣張；分類連結僅展示版面，目前不實際篩選資料。詢價為頁內表單示範，只有成功預覽提示，不傳送資料、不成立訂單；不得拿它取代正式詢價回歸驗收。
- 字體使用本機已安裝的Noto Serif TC／Noto Sans TC。其他機器未裝時採本機後備字體，不連外抓字體；移交後需留意不同字型的尺寸差異。

## 可重現證據

- 本機Edge `159.0.4402.55`，deviceScaleFactor=1，主要視窗1440×900及390×844。
- [evidence.json](evidence.json)：最終42項基本檢查PASS，含主要頁無橫溢、實際DOM文字對比、手機與桌面首件位置、焦點與選單Esc、圖廊縮放平移／退出、reduce、無JS、停止控制及200%文字放大模擬。
- 200%檢查明確採所有HTML文字的computed字級及行高乘二，確認不橫溢及型錄頁首不壓分類；它不是實機作業系統文字設定或完整讀屏測試。
- 色彩檢查只涵蓋主要頁面預設態的可見HTML文字與合成背景；沒有把這42項稱為完整WCAG認證，hover／focus等仍需搭配狀態樣張及審查。
- 正式網站、真實詢價後端、真素材品質、實機觸控及專用讀屏測試均NOT_RUN。
- 初次檢查曾發現桌面名稱不必要窄欄造成供應文字超出2px，以及導航檢查太早讀URL；已分別放開標題寬度及等待實際導航。最後JSON與PNG已重產，不把前次FAIL當成最終狀態。

`build.mjs`只產生本資料夾HTML；`prototype.css`與`prototype.js`是獨立原型資產。`capture.mjs`使用本機現成Playwright與Edge，從file://開啟，阻擋外部資源、完成後關閉瀏覽器。腳本中的本機套件路徑只供此機重跑；不需把任何apps/程式搬進原型。

不得將這份原型直接當正式商品頁發布。全部交付由指揮中心統一搬存；workspace/round-7-design已是核准交付位置，先前寫權支援已結案。
