# 永裕工藝四輪獨立程式碼審查包

工作令 WO-SITE-AUTOPILOT-01 至 04，分支 `hub/site-autopilot`。共同基準是本機保存的 `origin/main`，`930473b6b378a3d194585443e6e9936170146e68`。未取得較新的遠端快照。準備正式送審時請用另行核准的遠端基準複核衝突與額外提交。

## 範圍

| 輪次 | 提交範圍 | 主要差異 |
| --- | --- | --- |
| 1 | `930473b..52e6f4e` | 對齊詢價必填與作品帶入、作品首屏導向詢價、改用後台圖像及洽詢入口、撤下未確認的聯絡管道。 |
| 2 | `52e6f4e..613ea75` | 沿用 Inquiry 主鍵去重及保留最初請求。郵件失敗處理的中間版本。增加圖廊、照片與價格狀態、收藏及共用版面回歸、隔離驗收。 |
| 3 | `613ea75..5a70a88` | 同交易建立詢價和分封通知，加入唯讀對帳與管理分頁、移除公開查單、管理備註附版本、會員欄位限制和實庫驗收腳本。 |
| 4 | `5a70a88..` 本文件所在提交 | 品牌文案查證、會員狀態與讀取錯誤、限流與備註複驗、瀏覽器證據、相容性與作業手冊。 |

完整檔案、統計、逐提交和差異可以用下列唯讀指令取得。指令在本包所在提交執行即可，不需遠端連線。

```powershell
git log --reverse --oneline 930473b..HEAD
git diff --name-status 930473b HEAD
git diff --stat 930473b HEAD
git diff --check 930473b HEAD
git diff 930473b HEAD
```

## 按模組審查

| 模組／目錄 | 查核與交叉影響 |
| --- | --- |
| 前台品牌、聯絡、首頁周邊 | `apps/frontend/app/{about,contact,page.tsx,globals.css}`、`messages/zh.json`、`components/ui/InnerNav.tsx`。品牌頁撤下歷史和工法宣稱，公開聯繫集中至站內。首頁戒指開場及 YY 設定維持原決策。 |
| 作品目錄、詳情及收藏 | `app/works`、`components/ui/Work*`、`components/works`、`lib/{workOffer,standInImages}.ts`、`app/member/favorites`。核對照片來源、缺圖、影片回退、幣別、供應狀態及詢價連結。圖片授權依圖像盤點。 |
| 詢價表單及送出 | `app/inquiry`、`lib/api.ts`、後端 `modules/inquiry`。核對 503／逾時保留原鍵、409、作品下架重試、並行競爭與回滾。第 3 輪契約覆蓋第 2 輪通知行為。 |
| 管理讀寫及權限 | 前端 `app/admin/{inquiries,layout.tsx}`、後端 `modules/admin/{admin-inquiries.controller,inquiry-reconciliation}.ts`、`server.ts`、`shared/middleware/inquiry-limits.ts`。核對摘要／詳情分離、具有版本的更新、管理請求來源及全量對帳。 |
| 會員 | `app/member`、`modules/member/member-profile.controller.ts`、`shared/middleware/member-auth.middleware.ts`。核對已驗證會員信箱、欄位白名單、無快取、舊狀態與登入失效。 |
| 郵件與佇列 | `modules/inquiry/{inquiry.events,inquiry.subscribers,inquiry.repository}.ts`、`shared/{email,outbox,db}`。確認分封寄件、結果不明、通用處理器排除詢價、歷史事件相容及日誌遮罩。 |
| 測試及營運 | 前後端 `tests`、`apps/backend/acceptance`、`docs/site`、`docs/ARCHITECTURE.md`。區分本機執行與替身、未執行的 PostgreSQL 腳本及待核准交班流程。 |

## 相容性與回退條件

1. 前後端需協調切換。優先核對後端、短期控管舊頁寫入，再切管理畫面。舊頁用完整清單，新頁要摘要、詳情及分封欄位。公開提交保留無識別的舊端相容性。會員兩處入口停止請求歷史，已登入直連固定回 403。
2. 如需回退，保留已收詢價、主鍵與事件。程式回退前後均維持會員歷史與公開查單關閉，避免恢復舊控制器的識別即查詢行為。舊頁與後端成對恢復前，先確認狀態寫入不會失去營運需要的版本保護或誤記歷史回覆時間。
3. 跨版本解析舊請求時，原本未保存的 products 無法還原。排隊或未知的分封事件不能改為舊 pending；回退前交班，新分封佇列會暫停，由營運按原詢價及兩封狀態核對，逐筆確認後才處理。不得以重送原表單作為回退方案。
4. 本次無 schema、migration 或依賴鎖定檔變更，回退仍須驗證事件消費、資料可見性、主鍵防重及去識別日誌。品牌頁若需回退，沿用核准的最少文案以免重新刊登未證實說法。

回應與呼叫端細節見[相容性盤點](inquiry-compatibility.md)。通知契約見[資料設計](inquiry-data-contract.md)。處理順序見[交班手冊](inquiry-operations.md)。

## 送審門檻

- 先審同鍵競爭、交易回滾、會員與公開個資邊界、版本檢查、代理計數及停機後投遞。AP-R10／ID-01 仍 BLOCKED，後續需核准隔離 PostgreSQL 並依[逐項驗收](inquiry-pg-acceptance.md)執行。
- 正式前仍須確認外部呼叫端、限流分級與代理日誌、實際收件負責及補寄核准、品牌資料與照片用途授權。不能以隔離瀏覽器、記憶體交易或郵件替身作為正式通過依據。
- AP-R12／R13／R16 的待判定契約、AP-R15 容量與 AP-R17 外層日誌列獨立審查事項。先完成審查及授權評估，再決定送審與後續工作量。
