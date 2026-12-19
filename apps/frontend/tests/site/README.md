# 站內詢價與展示離線驗收

在 `apps/frontend` 執行，需已安裝前後端相依套件、支援 Node 測試執行器的版本及本機 Edge。本次以 Node 24 執行。無須啟動原後端、設定資料庫、設定郵件憑證或使用任何正式帳號。

```powershell
node --test tests/site/*.test.mjs
node tests/site/run.mjs
```

第二行預設依序執行 inquiry、admin、gallery、regression、brand-member，也可以只指定一組，例如 `node tests/site/run.mjs gallery`。視窗截圖、合成收件清單、版面量測會寫入專案根目錄的 `.hub/round-3-checks/`。指定 `SITE_CHECK_ROUND=4` 時改寫第 4 輪目錄。再次執行會更新同名證據。

- **inquiry** 從作品連到表單，測試必填、信箱錯誤、連點、斷線、重整、伺服器建單後延遲 16 秒、重試、作品失效、通知拒收和後台狀態更新。未收到回應時使用同一個送出識別。資料只在同一輪的記憶體內有效。
- **admin** 使用合成身分及 105 筆同時間的測試詢價，核對六頁排序、總數、狀態篩選、跨頁對帳、內部備註及衝突、權限失效、空清單、失敗與重試。此組會清除前一組的記憶體詢價及事件；合成收件證據在 inquiry 結束時已保存。
- **gallery** 以合成作品和未核准銷售用途的本機參考圖測試滑動、放大、平移、縮圖、鍵盤與關閉焦點。刻意不複製影片並安排不存在的圖片，兩個 404 都是預期案例。
- **regression** 檢查首頁作品區、型錄、收藏、聯絡與一般詢價頁。視窗為 320 × 640、390 × 844、768 × 1024 及 1280 × 800。
- **brand-member** 以四種寬度檢查品牌頁的連結、未核實文案及水平溢出。以攔截的會員 API 驗證中文狀態、空清單、服務失敗和首頁筆數提示。

## 替身界線

只複製白名單頁面至隔離目錄，移除遠端字型載入。Next 開發伺服器和測試 HTTP 服務只綁定 127.0.0.1。瀏覽器只放行這兩個來源，會員使用合成資料，管理頁不載入正式登入中介層。沒有對外付款、傳訊、寄信或發佈動作。

`inquiry-fixture.mjs` 只轉譯指定的專案後端檔案。Express、Zod、管理路由及管理權限中介層均用實際程式。測試執行當下產生隔離管理身分，透過 Next 伺服器動作取得後端結果，未走登入頁。Prisma 使用記憶體替身，模擬序列化、主鍵衝突與回滾。郵件 SDK 由記憶體收件器接手。輪詢由腳本觸發，涵蓋分封拒收、回應不明、接單後回寫失敗。260 筆對帳測試涵蓋跨批次、漏事件與歷史合併事件。

在 `apps/backend` 執行 `pnpm test` 可另測管理權限、會員欄位及限流。限流測試掛載實際中介層及測試端點，沒有啟動整個正式服務。以上均不驗證實際 PostgreSQL、正式環境設定、外部郵件投遞、真機或報讀器。實庫驗收須另行核准，詳見[驗收清單](../../../../docs/site/inquiry-pg-acceptance.md)。

## 發布前素材驗收

在 `apps/frontend` 以 Node 24 逐項執行，與實庫、其他瀏覽器套件錯開。無需下載素材。合成測試檔只寫在工作區內，未使用正式核准紀錄。

```powershell
node tests/site/run.mjs media-live
node --conditions=react-server --test tests/site/media-withdrawal.mjs
node --conditions=react-server --expose-gc tests/site/media-load.mjs
```

- `media-live` 需要本機 Edge 可錄製 MP4。空白頁產生三張有測試標記的 WebP 及無音軌影片。以合成資料模擬權威版本前進、舊清冊仍在，核對詳情 HTML、RSC、預取與實際媒體請求。截圖位於 `.hub/hardening-03/synthetic-*.png`。不與使用舊參考圖的 gallery 混跑。
- `media-withdrawal` 以可控制的等待點驗證查核、傳輸與撤回。保留舊演算法 206 的負對照，另驗新守門遇到失聯、混版、重啟及回退均拒絕。未操作真實代理。
- `media-load` 用 20 MiB 合成位元組驗傳輸成本，獨立程序在每波前回收記憶體。輸出延遲陣列依序為最小值、下中位數與最大值（ms）。loads 是載入器次數。後端另有 `tests/media-capacity.test.ts` 和 `tests/media-pool.test.ts` 驗證限流、查詢數及共用池排隊，均不連實庫。
