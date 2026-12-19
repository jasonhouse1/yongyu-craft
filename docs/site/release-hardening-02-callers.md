# AP-R20 詢價狀態寫入清冊與遷移

RH2-02 · 2026-12-19 · `ec7bcea` · 倉庫清冊 PASS，全面強制版本 DEFERRED。F 指 `apps/frontend`，B 指 `apps/backend`。

## 現行介面

管理者先 GET `/api/admin/inquiries/:id`，再 PUT `/api/admin/inquiries/:id/status`。送出 `status` 與詳情原樣的 `updatedAt`（UTC、Z 結尾、最多三位小數）。不改備註時省略 `adminNote`，清空送空字串。不可以列表或本機時間代填。成功只回 id、status，再編輯要重讀。版本嚴格遞增證據見 [WR-04](release-hardening-01-verify.md)。

| 呼叫端／檔案 | 現況及切換影響 |
| --- | --- |
| F `app/admin/inquiries/_components/{InquiriesTable,InquiryDetail}.tsx`、`actions.ts:39–60` | 唯一正式 UI。詳情取得版本，純狀態與變更備註均經 markInquiry 帶版本。成功回列表，409 提示保留草稿再重讀，不自動覆蓋。 |
| B `src/modules/admin/admin-inquiries.controller.ts:34–41,75–113`、`inquiry-status.ts` | 唯一寫入 API，已驗權。寫備註無版 400，純狀態無版仍可成功，最後提交生效。額外欄位被過濾，拼錯版本名可能被當作無版。內層也要同步收緊。 |
| 前台詢價、會員、通知／對帳、B `demo/verify.mjs` | 建單、查詢、投遞或驗證，未發現直接寫狀態。作品管理狀態為另一資源。 |
| F `tests/site/{admin,inquiry}.mjs`、`inquiry-chain.test.mjs:23,76`、`inquiry-fixture.mjs:81,145,181–196` | 走 UI 或帶版本 PUT。fixture 掛真路由、以記憶體實作更新，僅能佐證互動與契約。保留衝突、清空、權限失效、重新讀取。 |
| B `tests/admin-inquiries.test.ts:43–51,91–149`、`tests/inquiry-status.test.ts:25–38` | 包含未授權、同版競爭、錯誤格式、無版純狀態成功、過濾其他欄位與無版 SQL 組裝。收緊後授權檢查仍優先，無版成功改斷言 400／零寫入，另以帶版保留過濾測試。 |
| B `acceptance/inquiry.pg.ts:142–172,211–214,496–506` | 衝突、缺版清空與越權均有覆蓋。**對帳占槽時的管理 PUT 明確依賴無版成功**。切換前先取詳情版本，保留管理可用性及對帳配額驗收，隔離額度須容納多一次讀取。 |
| B `acceptance/{versions.pg,version-worker}.ts` | V1、V2、V3 刻意依賴 legacy 成功，V4／V5 含帶版本狀態及錯誤情境。保留舊版重現證據。強制版另驗同版純狀態、狀態與備註互搶只准一勝、無版拒絕、時鐘與 Outbox Δ0。不得用新契約重寫歷史結論。 |
| 維護與整合 | 搜尋追蹤檔的路由片段、markInquiry、Prisma 委派、inquiries SQL、腳本與工作流程。只見隔離建資料、既存 DDL 及上述呼叫。未見倉內排程、批次或 SDK 直寫。倉庫外舊版後台、人工 HTTP、CRM、自動化、匯入及直連 SQL 由營運逐一確認，現況未知。 |

## 正式切換前的順序與退出條件

1. 由營運建立每個外部端的負責人、版本、用途、呼叫頻率與退場紀錄。另案授權後在已驗權的 PUT 分類記錄有版、無版、格式錯及結果碼的彙總。僅使用可信的呼叫端分類，未知單列。不得記請求內容、憑證或個資。共用管理身分無法識別操作者。
2. 先遷移仍依賴舊介面的端點、操作手冊及測試，覆蓋最慢排程的完整週期。409 保留本地草稿，讀取最新內容讓人重比再送。400 修正請求，404 停止編輯，429 遵守 Retry-After。斷線先重讀判斷是否已生效，不以新版本盲目重試。
3. 各負責人簽認、完整觀測窗無合法無版呼叫、未知來源已釐清、舊前端已退場，才交主審另行核准。無流量、沒有觀測或只驗 UI 均不足。
4. 核准後路由要求 updatedAt，內層輸入與執行時同樣拒絕缺版，保留原子比較、單調推進與 400／404／409。驗收所有副本一致，避免混版期間可繞路。由非作者重驗新版矩陣後再考慮上線。
5. 切換後按來源觀測 400／409、登入與成功寫入。異常先停有問題的寫入端、保留草稿與證據。任何暫回相容版須另核、限時並保留 WR-04 修補，絕不回退到倒退版本。
