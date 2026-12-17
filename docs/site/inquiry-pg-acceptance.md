# AP-R10 真 PostgreSQL 驗收清單

**第 5 輪 C4-A 結果為 FAIL。** 在董事長及 WEB-GPT 核准的本機 PostgreSQL 18.7 上成功套用現有的唯一 migration，其表結構不足以執行完整驗收。一般 `pnpm test` 不會選取此套件。工作站日期為 2026-12-18（台灣時間），執行者為 ChatGPT，待測程式基準為 `a29a096`。

## 實庫結果

| 項目 | 結果 | 實庫證據 |
| --- | --- | --- |
| 一次性庫、角色與既有 migration | PASS | `127.0.0.1:54329`、PostgreSQL 18.7。新庫成功套用 `20260428093949_init`，每次均查核已移除一次性角色及資料庫。 |
| 正式 Express 路由、Prisma、資料表相容性 | FAIL | `works`、`members` 缺表。實庫 `inquiries` 僅有十欄，缺現行必要欄位，例如 `inquiryType`、`workId`、`adminNote`。既有 SQL 的 `InquiryStatus` 只有 `pending`、`replied`、`closed`，現行 Prisma 寫入使用另有的 `new`。 |
| 一般詢價 | FAIL | 實際 POST 連續五次 503，詢價及事件均為 0。寫入後故障注入尚未執行。 |
| 作品／客製詢價、ID-01、同鍵異內容、交易回滾、提交後安全重試、IR-04 | BLOCKED | 主套件在寫入測試前停止。現有 `works` 缺表，且無法完成一次正常建單。 |
| 兩筆通知與部分寄件失敗 | BLOCKED | 無法透過建單產生兩筆事件，主套件的本機 HTTP 收件器未完成驗收。 |
| 後台登入驗證、會員登入 | FAIL | 正確管理憑證請求 `GET /api/admin/works?limit=1`、合成會員送 `POST /api/member/login` 均為 500／P2021。Next 登入頁與 cookie 實機流程待驗。 |
| 管理與會員權限、公開查單 | PASS（部分） | 實際路由公開查單 404、會員歷史 403、會員存取管理列表 401、錯誤管理憑證驗證 401。會員身分由本機簽發合成 JWT，成功登入及管理端資料讀寫受結構阻擋。 |
| 備註版本競爭 | BLOCKED | 缺少 `adminNote` 與現行狀態值，未能做成功寫入後的版本競爭。 |
| 限流 | PASS（回環路由） | 實際詢價中介層讓前五次進到路由（503），第六次 429。正式完整服務的 CORS、全域與登入限流待驗。 |
| 後台分頁與對帳 | FAIL | 用一筆符合舊結構的合成資料，`GET /api/admin/inquiries?page=1` 與 `?review=1` 均為 500／P2022。105 筆分頁及對帳效能未能量測。 |
| IR-07／08 多程序與恢復 | PARTIAL | 詳見下方量測。完整服務的訊號、有界排空、有效認領到期後的寄件競爭仍待驗。 |

S 級重現方式為以本頁指令在全新隔離庫重建，查核 `apps/backend/prisma/migrations/20260428093949_init/migration.sql` 與 `apps/backend/prisma/schema.prisma` 的差異，再重跑 `acceptance/inquiry.pg.ts`。一般詢價寫入位置是 `src/modules/inquiry/inquiry.repository.ts`，管理登入驗證及會員登入分別由 `src/modules/admin/admin-works.controller.ts`、`src/modules/member/member-auth.controller.ts` 讀表。列表及對帳的欄位選擇在 `src/modules/admin/inquiry-reconciliation.ts`。已在 `.escalate/chatgpt-c4-a-schema.md` 交接。

## 跨程序量測與證據

- 本機證據為 `.hub/round-5-checks/c4-a-final.log`。migration 子程序 11.323 秒，Vitest 子程序 24.865 秒，Vitest 報告 17.24 秒。兩組案例一通過、一因結構前置檢查失敗。
- IR-07／08 部分驗收使用現有 `outbox_events` 表與一個合成事件。兩個獨立程序同時放行輪詢，568 毫秒內完成，只有一個程序在認領後遇到實際 Inquiry 查詢失敗。手動把該合成事件的認領時間調早 301 秒後啟動第三程序，270 毫秒內轉為 `unknown / STALE_CLAIM`，重試次數維持 0。
- PostgreSQL 連線、主套件資料寫入路徑、獨立路由及輪詢程式使用實際 Prisma。郵件 SDK 在主套件指向本機收件器替身，跨程序探針封鎖所有 HTTP 投遞。模擬逾時僅用於一次性事件，未停止或重啟 PostgreSQL。完整停機訊號、寄件成功或不明後的恢復、仍在執行的過期認領者是否投遞均待驗。

## S 級複核（72cabf9c）

- 本機現有 Git refs 的 migration 版本歷史只有 `9374c1d` 新增的 `20260428093949_init`。同一提交的 Prisma schema 已宣告 `Work`。S 級以等價 schema 離線重產 SQL，確認初始 migration 代表舊表結構。C4-A 的 P2021／P2022 已歸因於 migration 鏈缺漏。
- S 級提供兩支待核准草案。第一支單獨新增詢價狀態值，讓該變更先提交給 PostgreSQL。第二支對齊現行 schema，包含刪除舊快照表的 DDL。草案實庫驗證與納入版本控制均待核准。`src/modules/product/snapshot/product-snapshot.ts:11` 的舊 `hidden` 型別另列為 S 級審查項目。
- 以 `28aff3a` 的執行器及 Prisma 驗收設定，在另一個一次性 PostgreSQL 18.7 資料庫重跑既有 migration。migration 4.442 秒，Vitest 子程序 10.499 秒。獨立路由及 outbox 案例通過，完整案例因缺表中止。兩程序認領一次用時 189 ms，第三程序將模擬逾期事件轉為 `unknown / STALE_CLAIM` 用時 142 ms。確認已刪除本次資料庫與角色。證據為 `.hub/round-5-checks/c4-a-s-review.log`。
- 限流與 IPC 握手問題已於 `28aff3a` 修正。限流驗收走獨立路徑，前五次 503、第六次 429。郵件子程序完成握手後才收集輪詢事件，重跑證實一次認領及零投遞。
- 等董事長核准本機 migration 後，在全新一次性庫部署完整三支 migration，比對該庫與現行 Prisma schema 並確認 `prisma migrate diff` 退出碼為 0，再重跑主驗收。正式庫需另行核准，先做唯讀結構比對，結構一致才評估以 `migrate resolve --applied` 建立基準。含 DROP 的草案禁止直接套用正式庫。

## 本機重跑

下列指令對應 `28aff3a` 內的 `run-pg.mjs` 與 `prisma.pg.config.ts`。請確認使用已提交的既有 migration 版本，再從專案根目錄執行。管理者連線檔由本機執行器直接取用，連線前限定核准的回環端點。一次性密碼僅透過程序記憶體傳遞。Prisma 以獨立驗收設定取得當次明確配置的 `DATABASE_URL`，Vitest 則以固定端點、庫名及角色與單次密碼建立 Prisma adapter。

```powershell
$env:YY_APPROVED_LOCAL_PG = 'AP-R10-disposable-only'
try { node apps/backend/acceptance/run-pg.mjs $localAdminConnectionFile }
finally { Remove-Item Env:YY_APPROVED_LOCAL_PG -ErrorAction SilentlyContinue }
```

`$localAdminConnectionFile` 是已核准的本機管理者連線檔路徑。執行器會拒絕已存在的專用名稱，並在結束時清理這次建立的庫與角色。

## 執行前

- [ ] 董事長已核准獨立、單次使用的本機環境，已記錄責任人、日期及測試版本。工作站只放行 127.0.0.1，隔離正式服務、郵件、資源及資料。禁止把正式資料複製過來。
- [ ] 由環境負責人預備固定端點 127.0.0.1、連接埠 54329、庫名 `yongyu_r5_acceptance`、專用低權限角色 `yy_r5_test`。驗收連線使用當次產生的憑證。驗收庫必須可整體丟棄，禁止轉送連接埠或指向共用實例。
- [ ] 表結構已與待測版本一致。詢價、事件、作品、會員表起始必須為空。驗收程式在確認空庫後自行建立合成作品與會員。沒有其他寫入者、輪詢程序或排程。腳本不建表、不處理 migration 或 seed，也不清空任何表。前置條件不符即停止。
- [ ] 郵件 SDK 已由本機 HTTP 收件器接手，只用測試網域。驗收期間不啟動一般 server.ts。測試程式掛載實際 Express 路由，連線建立點指定獨立 Prisma Client，使用真 PostgreSQL。錯誤注入只在事件寫入後拋出例外。
- [ ] 在 `apps/backend` 可先用 `pnpm exec tsc --noEmit -p acceptance/tsconfig.json` 靜態檢查。上方執行器會寫入合成測資，只能在核准的本機環境執行。



## 表結構補齊後的驗收清單

- [ ] 事件寫入後故障回 503，用另一個 Prisma Client 查詢，單與事件同為零；原識別仍可重試。
- [ ] 8 個同識別並行請求只形成 1 單及 2 個不同收件目的的事件。不同內容回 409，原內容不變。改狀態及內部備註後重試仍只保留原單。
- [ ] 作品、客製及一般詢價實際建單。客製在完成後切斷回應，另一連線確認已提交，再送同識別不增加筆數。
- [ ] 公開查單回 404、未授權詳情回 401、受權限保護的管理詳情可讀。管理操作使用當次合成的身分，登入頁另驗。
- [ ] 兩個輪詢同時啟動，僅客戶確認信明確拒收。撤銷拒收後只補該封。服務商使用替身，完整 HTML、主旨、收件者送進隔離 HTTP 收件器。
- [ ] 啟用實際詢價限流中介層時，5 次通過，第 6 次回 429。大量建單走另一條未掛該限流的隔離測試路徑。105 筆分成 6 頁，逐一核對編號、總數、210 筆事件及測試信，待核對清單為零。

## 人工及跨程序驗收，未驗不得結案

- [ ] 於核准的可重啟環境重啟應用程式及隔離庫後，用原識別重試、核對持久性與事件不重建。跨兩個程序並行提交，包含同識別不同內容競爭。再次執行全套腳本前請使用全新隔離庫。
- [ ] 在測試收件器分別安排兩封皆成功、只拒工作室、只拒客戶、兩封都拒、斷線、接單後回寫失敗及程序中止。核對各封次數、錯誤分類、未確認停寄、逾時對帳與缺事件。檢查測試服務只收到合成信，無外寄。
- [ ] 隔離 Next 登入頁與實際登入驗證串接，確認未登入、失效、一般會員、管理者的讀寫權限，及公開、會員、管理回應的欄位界線。現況只有共用管理身分，細分角色仍待設計。用兩個測試會員確認彼此資料不可見。
- [ ] 使用完整服務的 CORS、代理來源、一般及管理限流。確認正常翻頁不消耗登入嘗試額度、失敗嘗試受限、429 後原識別可重試。瀏覽器重整、同一時間多筆及跨頁插入分別驗收。
- [ ] 檢查日誌及反向代理遮罩，不留完整識別、聯絡資料或需求。報告只記合成案例、筆數、版本和分類。驗收庫由核准的管理者依環境銷毀流程處理，腳本不刪資料。
