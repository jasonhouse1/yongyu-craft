# SEC-001 驗收證據

日期：2026-12-01（Asia/Taipei）。實作者／自查：CODEX。交叉審查：Claude Code 待審；主審：WEB-GPT 第一輪已完成，補修後待複審。

基準 `cc80c0b4a46951f4be0035d62244eb619cef7327`；任務分支 `fix/codex-upload-security`。最終 head 由 PR 記錄，不把自查當作獨立核准。

## 已驗證

| Issue #32 AC | 結果與證據 |
| --- | --- |
| pre-body 權限、Origin、自訂標頭、缺配置 | PASS。匿名、錯 key、假／重複 cookie、缺 key／Origin／storage、停用寫入均測試；拒絕時 body pull／解碼／寫檔計數為 0，回應不含測試 key／路徑。 |
| JPEG／PNG／WebP 選圖、拖放、預覽、GET／HEAD | PASS。正式模式下桌機與手機 Chromium 視窗兩個實際瀏覽器測試；錯誤維持原欄位值；Noto 字體實際載入。 |
| 解碼、MIME、動畫、多頁、過量像素、隱私 | PASS。真解碼、假 PNG／SVG、截斷、MIME 不符、WebP 動畫、有效 CRC 的 APNG、JPEG MPF 標記、40MP 上限及超限；EXIF／GPS 相關 metadata 不輸出，附加內容不保留。 |
| 容量、chunked、慢速／取消、並發／限流 | PASS。10MiB 邊界、無／偽 Content-Length、串流超量；正式 HTTP chunked 超量 413，慢速接收約 30 秒回 408。native 開始後取消確認 PID 已退出，名額可復原。 |
| 儲存、碰撞、路徑、symlink、取消清理 | PASS。Linux 38 個非零測試、零略過；UUID 碰撞不覆蓋、file symlink／越界拒絕，written／published 中途取消清理本次檔，既有內容保持。實際唯讀卷與 ENOSPC tmpfs HTTP 驗證通過。 |
| 正式模式、Linux Sharp、重建容器持久性與安全停寫 | PASS。Node 20.20.2／Sharp 0.34.5／libvips 8.17.3，19 項容器檢查；移除並重建容器沿用專用卷，圖片 bytes 相同。停用 POST 後新舊圖片可讀；缺 storage 設定 503。 |
| 圖廊相容性 | PASS。隔離整合 PR31 commit `10eb0021adc7ff1d11fc2b9885ee7bd5bade0c0e` ＋ SEC 修復；桌機／手機 Chromium 共 2 項，實際作品頁顯示新媒體與舊 URL、2.5 倍放大、下一張及關閉。使用測試 API，原分支不動，無 DB。 |
| typecheck／lint | PASS。本任務前端 TypeScript、Next lint；沒有用這兩項替代上述執行期測試。 |
| GitHub CI | PR #33 最終 head 的實際 jobs 結果為準；本地結果不等於 CI PASS。首輪 Playwright 不支援 ubuntu-latest 的 26.04，已固定 ubuntu-24.04；後續標準 Docker build、host／容器內各 38 測試 PASS，但外層 harness 以 exit 13 結束。階段日誌確認 fixture 完成後停在服務就緒探測；改為有 1500ms 逾時的 native HTTP socket 探測。最終結果見 PR。 |
| Claude／WEB-GPT 審查 | WAITING。尚無獨立核准，未合併、未部署。 |

## 第一輪主審補修

依 [WEB-GPT 主審](https://github.com/jasonhouse1/yongyu-craft/pull/33#issuecomment-7301314217) 修正暫存 ownership：O_EXCL 成功前不標記 owned temp，EEXIST 不清理既有檔案；補上保留其 bytes 與同一 writer 名額復原測試。
容量改為既存項目 `>= 5000` 即拒絕；以實際 4999／5000／5001 檔案驗證，包括遺留暫存計數。只排除本次一個有界暫存，發布中短暫最多 5001，成功後最多 5000。

上述新增兩項，安全／功能套件由 38 增為 40。原始 38 項證據保留；補修結果與最終 head CI 另附 PR，不將舊 head 的綠燈當作新 head 結果。檔案發布／取消／快取、清理失敗及單實例讀取佔用限制已補於 runbook；Uploader 鍵盤／對比列為後續小修。

補修本機回歸：Windows 40 PASS／0 FAIL／0 SKIP；Linux Node 20、network none、1 GiB／2 CPU：40 PASS／0 FAIL／0 SKIP（[TAP 證據](verification/sec001/linux-review-tests.tap)）。Typecheck、lint、diff check 均 PASS；新 head 的完整 production Docker／瀏覽器與 CI 結果見 PR，未沿用舊 head 綠燈。

## 測量

- 1 GiB／2 CPU 的 next start 容器，同時兩張 8000×5000（40MP）自製 PNG，輸出各 4096×2560，約 3412 ms；容器 `memory.peak` **583,217,152 bytes（約 556 MiB）**。
- 慢速 HTTP 接收：**30,025 ms → 408**。曾發現先取消 reader 造成 ECONNRESET，修正後重跑正式模式通過。
- Linux 最終 38 項測試：**38 PASS、0 FAIL、0 SKIP**；`--network none`、1 GiB／2 CPU，約 30 秒。native 取消等待 child close 並驗證 PID 不存在。Windows 同組測試亦為 38 PASS。
- 2048×1024 自製金色漸層／細線／alpha，JPEG／PNG／WebP × sRGB／P3 共六組；輸出與正確定向／轉 sRGB 的 reference 在檢查區最大像素通道差 **0**。JPEG 對照以其已解碼來源為準，避免把來源既有壓縮損失算成上傳退化。
- 上述是可重現樣本的測量，並非所有照片的最壞記憶體保證。高熵圖片可能達 10 秒解碼限制或 20MiB 輸出限制，應明確拒絕；40MP／4096／並發2仍需 PO 用真實商品照確認最終攝影品質。

## 環境及建置限制

交付前再次 fetch：遠端 main 仍為上述 `cc80c0b4…`。重新讀取 #14／#27／#28／#30／#31 的檔案清單，與 SEC 修改檔案交集為零；Uploader props、`POST /api/upload` 及 `{url}` 契約保持。#31 的已提交圖廊完成上述隔離整合；#14／#27 的完整後台改版仍待其負責人驗收。原 `feat/work-detail-gallery` 的 HEAD、未提交程式與素材均保留。

本機標準 Dockerfile 的 Google Fonts 網路下載曾 ETIMEDOUT，該次為 FAIL。成功的本機 production build 使用既有 **216 個真 Noto WOFF2** 的公開產物快取及本任務的 webpack cache；沒有改網站字體或跳過 next build。
CI 使用標準 Dockerfile，結果另列；本機替代 build 不可用來宣稱 Google 網路下載已通過。

沒有讀取原工作樹 .env、沒有 DB／正式密鑰、沒有正式資源或付費服務。所有 test image 都是程式自製，非實際商品照片。
主測試只驗證既有後台表單的上傳互動，不測試未授權的作品 CRUD／修改正式資料；#14/#27 的未合併後台改版仍需各自完成整合審查。
手機驗證為 Chromium 的 iPhone 13 尺寸與觸控模擬，並非實體 iPhone 或 Safari。

曾同時執行 Linux 測試與圖廊瀏覽器／容器建置，在 4 GiB Docker VM 上的 40MP 雙解碼案例觸發 10 秒解碼逾時（該輪 37 PASS／1 FAIL）。停止競爭工作、單獨執行後為上述 38 PASS；沒有放寬安全逾時。發布前仍需依核准主機資源及真實照片負載決定容量，不承諾所有 40MP 圖片均成功。

## 重現與附件

執行方式、所有資源門檻、server-only 設定及安全回滾見 [SEC-001.md](SEC-001.md)。
`tests/media.test.ts`：安全、解碼、filesystem 及品質測試；`scripts/sec001-container.mjs`：真實 HTTP／容器重建／唯讀／磁碟滿與瀏覽器；`scripts/sec001-gallery.mjs`：專用整合 image 與純測試 API，無 DB。
CI artifact `sec001-verification` 包含測試 JSON、桌機／手機截圖。原始本機 logs 保留於隔離 artifacts，不公開私人工作路徑。

本機附件：[容器結果](verification/sec001/container-results.json)、[圖廊結果](verification/sec001/gallery-results.json)、[Linux 測試](verification/sec001/linux-tests.tap)、[桌機表單](verification/sec001/desktop-uploader.png)、[手機表單](verification/sec001/mobile-uploader.png)、[桌機圖廊](verification/sec001/desktop-gallery.png)、[手機圖廊](verification/sec001/mobile-gallery.png)。截圖中的漸層與細線是自製驗證素材。
