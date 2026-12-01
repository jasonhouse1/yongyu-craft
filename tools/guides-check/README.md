# CONTENT-001 獨立驗收工具

非 workspace 的 private 測試套件，只安裝 Playwright 1.58.2；不改網站 runtime 依賴。pnpm 10.34.9，完整執行流程見 [審稿與驗收](../../docs/CONTENT-001.md)。

`node tools/guides-check/run.mjs` 從 repo root 執行，要求已完成 frontend production build。啟動自己 127.0.0.1:4316 的 next start，等自身 ready 訊號與指南 marker 後才測試；不會接管已占用埠，結束關閉自己的 Node 子程序。10 個真實 Chromium 測試、JSON／trace／截圖與 PDF 都在本工具 ignored artifacts/，不讀原工作樹 .env 或任何正式資料。

`font-cache.mjs <明確公開 Noto cache 目錄>` 是本地網路受限時的可選工具，僅複製已存在的公開 Noto WOFF2 與序列化 CSS，驗證 magic／family、保存 SHA256，不執行來源 CJS。只將本工具產出的 responses.cjs 設為建置用 `NEXT_FONT_GOOGLE_MOCKED_RESPONSES`；CI 及正常建置不使用它。

可選列印檢查（本地 Python，無全域安裝）：

```text
python -m pip install --no-user --target tools/guides-check/artifacts/pdf-tools PyMuPDF==1.26.7
python tools/guides-check/inspect_pdf.py <本工具產生的guide-a4.pdf> tools/guides-check/artifacts/print-inspection
```

使用 40pt 邊界檢查每頁所有文字 bbox，擷取八個關鍵內容並渲染各頁灰階 PNG；PDF 由瀏覽器 A4、16mm margin 產生。這是閱讀／列印驗證，不是戒圍比例校準工具。

可選設計技能 gate：已安裝該技能時，明確設定本地 `DESIGN_TASTE_SKILL_DIR`，從 repo root 執行 `node tools/guides-check/run.mjs --gate`。只會跑該本地技能自己的 script，與 Playwright 分開、逐一執行，不修改技能。其 landing-page 全屏／照片／動畫等規則與本任務長文限制不同，結果如實保留，不能替代 Issue #36 的驗收或 PO 文案核准。
