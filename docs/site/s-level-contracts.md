# 第 5 輪 C3　詢價系統 S 級修補契約

2026-12-18（台灣時間） · `hub/site-autopilot` · 程式基準 `d387c72`

**本次只交設計。** 依工作區 `.hub/gpt-r5-interim-ruling.md`、`.hub/gpt-r4-ruling.md` 的 AP-R19、AP-R22，對照[獨立審查](independent-review.md)、`.hub/round-5.md`「實庫驗收」與 [C4-A 紀錄](inquiry-pg-acceptance.md)。下列新增函式、內部分類及測試都是待實作規格。C3 未重跑資料庫、未核定上線。Schema、Migration、對外寄送、PR、合併及部署維持 **HOLD**。

| 交辦順序 | A 級可接的工作 | 預估風險及停止條件 |
| --- | --- | --- |
| 1 · [IR-09](#ir-09) | 分開正反測資，共用重複判定，在認領與投遞前阻擋異常 | **高**。誤寄無法撤回。不能證明唯一就停該目的，保留人工核對 |
| 2 · [IR-06](#ir-06) | 在單一 Express 程序拆計數、限制對帳並行、實測原有入口 | **中高**。誤限會阻擋收件或整個後台。具名身分、代理信任與正式限額交 S 級 |
| 3 · [IR-07／08](#ir-07-08) | 先做停止控制器及測試控制點，再串接認領、投遞與回寫。與 IR-09 共用一套認領邏輯 | **高**。遲到的工作可能寄出第二封。未完成實庫競爭及停機演練，不得宣稱能安全切換 |
| 4 · [Migration 漂移](#drift) | 只整理離線差異、合成案例及驗收計畫 | **極高**。資料損失或歷史誤標。總監選路、董事長另行核准前不建立檔案、不執行變更 |

**讀法與證據。** `B/` 代表 `apps/backend/`，`F/` 代表 `apps/frontend/`。標「本機 PG 必驗」的案例須在後續獲准的低權限一次性庫用真 Prisma、第二連線及合成資料驗證。保留 `B/acceptance/run-pg.mjs` 和 `inquiry.pg.ts` 的回環、角色、空庫、防誤連及清理檢查。郵件僅接本機收件器，地址用 `example.test` 等保留網域。逐案記錄版本、程序數、注入點、各狀態筆數、呼叫數、接受數、回寫列數、耗時與清理結果。日誌只留階段和固定分類，識別、原始錯誤、內容、聯絡資料及認證資訊均不輸出。

## C4-A 的證據範圍

本機 PostgreSQL 18.7 以 `45cf375` 程式及現行 schema 由空庫產生的 DDL 驗收。以下是既有量測，不能當作修補後的驗收。舊 migration 的失敗另見第 4 節。

| 已實測 | 尚待驗證或不得推論的事項 |
| --- | --- |
| ID-01 同鍵 8 請求均 201、同回執、1 單 2 事件，異內容 409。IR-04 觀察到 advisory、transactionid 等鎖，下架後重播 201、新鍵 404。故障回滾 0 單 0 事件 | 保留建單交易及原識別重試。尚需兩個應用程序並行建單及重啟後的持久性驗證 |
| 工作室已接受、客戶信模擬 422，只補客戶信後共 2 封。105 單 6 頁 45 ms，找出 1 筆未知 14 ms，最後 210 事件、210 封 | 收件器是替身。未知案例由測試主動復原測資，不能據此允許自動重寄。單次時間不能推算容量 |
| 兩程序爭一個事件編號，替身呼叫 1 次，169 ms。第三程序處理人為調早 301 秒的認領，121 ms，轉 `unknown / STALE_CLAIM`，0 投遞、0 重試 | 未測不同編號同目的、仍活著的舊程序、真 SIGTERM、PG 重啟或完整服務排空。原探針的資料安排還會觸發 IR-09 |

<a id="ir-09"></a>

## 1　IR-09　同一詢價、同一目的出現多筆事件

**決策。** 一旦識別歧義，該目的新增寄件呼叫必須為零。只有工作室通知重複時，唯一且合法的客戶確認仍可投遞，反向亦同。舊合併事件涵蓋兩個目的，與分封共存時兩邊都要停。從資料判斷，不依賴管理者曾開啟對帳頁。

### 1.1　檔案與責任

| 檔案 | A 級修改點 |
| --- | --- |
| `B/src/modules/inquiry/inquiry.events.ts` | 保留 `mailEvents`、兩種目的、舊事件、狀態及 `attempts = 3`。新增純函式 `classifyMailGroup` 供兩端共用，回傳各目的筆數、是否有舊事件及歧義範圍 |
| `B/src/modules/inquiry/inquiry.subscribers.ts` | `processInquiryMail` 仍只抓候選。把 `dispatch` 的直接認領改為 `claimIfUnique`，讀單後呼叫 `authorizeDelivery`。短交易及條件更新可獨立放在同目錄新檔 `inquiry-mail-claim.ts` |
| `B/src/modules/admin/inquiry-reconciliation.ts` | `withNotifications`、`reconcile`、`channel` 共用上述分組規則，保留 `reviewPage` 從詢價查起的唯讀快照。列表、詳情、待核對篩選三者一致 |
| `B/src/modules/inquiry/inquiry.repository.ts`、`B/src/shared/outbox/outbox-processor.ts` | 只回歸 `InquiryRepository.create` 同交易寫兩事件、重播不增建及 `processPending` 排除 inquiry。勿改業務回執或讓通用輪詢接手 |

### 1.2　判定、隔離與錯誤分類

以 `aggregateType = inquiry` 加 `aggregateId = Inquiry.id` 取同單的 `INQUIRY_STUDIO`、`INQUIRY_CONFIRMATION`、`INQUIRY_SUBMITTED` **所有狀態**。分封按 `eventType` 分組。不能按 `eventId`、`correlationId`、topic、收件地址、批次、建立先後或「尚可重試」切掉歷史。兩個正常目的共享 correlationId。不同詢價即使聯絡資料相同也各自處理。

| 同單快照，依上到下優先 | 寄件端 | 既有管理回應 |
| --- | --- | --- |
| 舊合併加任一分封，或多個舊合併 | 不消費舊事件。兩側有歧義的待寄分封隔離，原因 `LEGACY_MIXED` | 兩側 `duplicate`、`review=true` |
| 只有一筆舊合併 | 不分拆、不推定各封結果 | 已 processed 為 `legacy`，其餘 `legacyReview` 並待核對 |
| 某目的至少兩筆，含已接受、失敗、不明、寄送中與排隊的任意組合 | 該目的可投遞的排隊列全隔離，原因 `DUPLICATE_EVENT`。不得挑一筆當正本 | 該側 `duplicate`、`review=true`，另一側獨立判定 |
| 目的為零筆或唯一但非可領狀態 | 缺件不補建。已結案、未知、認領中及已達上限皆不領 | 沿用 `missing`、`accepted`、`unknown`、`sending`、`failed` 等判定，缺漏列待核對 |
| 目的唯一、無舊合併、仍為此次候選 | 僅 `inquiry_queued` 且 `0 ≤ retryCount < 3` 可經條件認領 | 沿用 `queued`、`retrying`、`delayed` 與原有 10 分鐘延遲判定 |

1. **認領前重讀。** 每次只處理一單。在 `ReadCommitted` 短交易先以參數化查詢取得與 `InquiryRepository.create` 同規則的交易級鎖，用 `"inquiry:" + aggregateId` 作為 `pg_advisory_xact_lock(hashtextextended($1, 0))` 的綁定參數。等鎖後另起查詢重讀整組，不能拿取批次時的快照判斷。只查識別、分類、狀態、計次與時間，不載入歷史信件內容。依固定事件編號順序鎖定要改的列。批次上限 10 只限制候選，不能限制同單查核。不同程序遵循同一順序。
2. **只改仍可領的異常列。** 按事件編號、單號、類型、原狀態及讀到的重試次數逐列條件更新為 `unknown`。原因碼寫既有 `errorMessage`，若原有失敗原因則保留並另計去識別的隔離原因。保留 `retryCount`、時間、payload、關聯及所有歷史列。隔離要提交後才返回跳過，不能拋錯使隔離回滾。若本次候選屬正常另一側，仍按該側規則認領。隔離後不能反覆占滿前 10 筆。取候選時也要排除負數及已達上限的重試次數。
3. **唯一才領。** 更新條件再比對本次候選的 `eventId + aggregateType + aggregateId + eventType + inquiry_queued + retryCount`。只在更新恰好一列且交易確認提交後交出認領證明。零列表示其他工作已推進，跳過。查核失敗、鎖逾時、提交不明或非預期列數記 `MAIL_GROUP_UNCONFIRMED`，本輪不寄，後續依持久狀態對帳。
4. **寄件前再核。** 讀完詢價後，在第二個同鎖短交易重查整組及第 3 節的認領有效性。期間新增重複時，除隔離待寄列，只能把自己仍持有且確知尚未呼叫的那一列條件改為 `unknown`。其他程序的 `inquiry_sending` 留給原持有人或逾時對帳。交易結束才可呼叫寄件端。已開始的外部呼叫無法追回，按真實結果及原認領條件結案。

**邊界。** 新原因碼只供內部使用，無新 HTTP 錯誤，保留 `F/app/admin/inquiries/model.ts` 現有通知值。禁止刪除、合併、重編或覆寫已完成事件，禁止把不明轉成功、把整組退回佇列或按時間自動補寄。依[交班流程](inquiry-operations.md)逐單核對服務商接受證據、時間與兩個目的，無證據就維持待核對。補寄須另行逐筆核准。交易鎖只協調遵循協定的寫入者，不能排除最後檢查後的外部插入，也無法保證跨資料庫和寄件端恰好一次。永久唯一約束另案。

### 1.3　交付驗收

- **離線。** 在 `F/tests/site/notification.test.mjs`、`reconciliation.test.mjs` 驗上表及工作室／客戶互換。讀取對帳前後逐列相同且呼叫數為零。`inquiry-fixture.mjs` 只補必要的模組白名單與條件比對，不放寬既有 IR-04 鎖斷言。另驗相同信箱不同單、缺單、無事件、舊版單獨存在。
- **本機 PG 必驗。** 修改 `B/acceptance/inquiry.pg.ts` 的 `startMailWorker` 案例與 `mail-pg-worker.ts` 的 `main`。原第 291–319 行在已完成兩封的同一單再插事件，且手建事件未指定正式 topic。保留此反例，另用 `mailEvents` 產生同 topic、不同編號的反例。已接受加排隊時兩程序合計 **0 次新呼叫**，原 processed 與 processedAt 不變，待寄者隔離。正例另建乾淨詢價，僅一個目的待寄、另一個已完成，兩程序合計 **1 次**。過期正例也用獨立單。
- **本機 PG 必驗。** 兩筆排隊、未知加排隊、失敗加排隊、有效認領加排隊、新舊混合、跨批次及認領後讀單暫停再插重複。用程序間同步點控制順序。兩程序各跑兩輪再重啟，異常側新增呼叫一直為 0，合法另一側只成功一次，沒有刪列或增加重試。前 10 筆皆異常時後方正常件仍能前進。以第二連線及管理 API 對照待核對結果。再跑 C4-A 部分拒收與 ID-01，確認正常流程未退化。

<a id="ir-06"></a>

## 2　IR-06／AP-R19　單程序分級限流

**決策。** 先修計數混用與對帳並行。保留外層保護，單一程序內每類分設額度、時窗與計數器。現有管理驗證只證明共用權限，無法分辨甲、乙。**具名管理者分額、全站跨副本一致性及正式數值仍待裁定。**

### 2.1　現在實際怎麼計數

`B/src/server.ts:23–65` 先處理 CORS 和 JSON，再掛限流及路由。未設定可信代理。下列值為非開發模式現值，記憶體按 Express 所見來源分配，重啟清零。一般上限是每來源保護，沒有把所有來源合成全站總量。

| 來源與成本 | 現行機制與缺口 |
| --- | --- |
| 瀏覽器 → Express 公開詢價。表單每次送出或重試各 1 POST，前端逾時 15 秒 | `generalApiLimiter` 對 `/api` 每 15 分鐘 100 次。`inquiryLimiter` 對整個 `/api/inquiries` 每小時 5 次。查單 GET 回 404 仍會消耗 POST 額度 |
| 管理登入直接試讀 `GET /api/admin/works?limit=1`，每次 1 GET。作品初讀經 Next，每頁 100 件，瀏覽器批次 N 件 N 寫、最多 4 並行，失敗可能重讀。活動管理亦可直連 | `adminLimiter` 每 15 分鐘 10 次，先扣再以網址正規式退還成功的詢價 2xx。作品／活動成功、業務 400／404／409、系統 5xx 都可能吃掉登入額度。成功作品讀取 10 次後查詢價曾回 429 |
| 瀏覽器 → Next Server Action → Express 管理詢價。清單、詳情、儲存、回列表合計 3 GET、1 PUT。105 筆每頁 20 筆須 6 GET | 代轉可能共用出口。每次 `review=1` 重掃符合條件的全部歷史，每批 250 筆。交易期限 10 秒，Next 等待 12 秒。無獨立並行保護 |
| 瀏覽器 → Express 會員登入／註冊，各次提交各 1 POST | `server.ts` 同一個 `authLimiter` 掛兩條路徑，**共用**每來源 15 分鐘 10 次，成功也計。以此修正[舊盤點](inquiry-compatibility.md)的「各有」描述。會員歷史兩入口目前不請求，直接呼叫仍受保護 |
| 詢價與通用 Outbox → PG／寄件端 | 各有 3 秒計時器，每批至多 10 筆，可能重疊。背景工作不經 HTTP 限流，並行預算見第 3 節 |

核對呼叫端為 `F/lib/api.ts`、`F/app/admin/login/page.tsx::handleSubmit`、`F/app/admin/inquiries/actions.ts::request/listInquiries/readInquiry/markInquiry`、`F/app/admin/works/page.tsx` 和 `_components/{work-mapping.ts,WorksArchive.tsx}` 的 `loadAllWorks/runLimited`。以上為程式次數。正式代理跳數、尖峰、帳號數、副本數及入口能否繞過均未查證。

### 2.2　A 級實作順序

1. **集中建立，分開使用。** 在 `B/src/shared/middleware/inquiry-limits.ts` 新增 `createInquiryLimits(policy, clock)`，由 `B/src/server.ts` 每個應用程序組裝一次，三個管理 Router 共用。不得每請求或每路由重建計數器。維持現有開發模式開關，驗收強制啟用。時窗到期清除，限制記憶體項數，容量耗盡採保守拒絕，不能逐出尚有效的限制。只收伺服器組裝的設定，不接受請求指定限額。
2. **保留一般准入。** `generalApiLimiter` 的 100／15 分鐘繼續涵蓋管理、會員、公開及被內層拒絕的 API。來源沿用未信任代理時的直接連線位址及既有 IP 正規化。不可直接取 `Forwarded`、`X-Forwarded-For`、`X-Real-IP`、自填身分或任意代理跳數，不得開 `trust proxy=true`。CORS 預檢不得耗提交或驗證額度。
3. **只在公開提交扣提交額度。** 把 `inquiryLimiter` 的 5／小時掛在 `B/src/modules/inquiry/inquiry.controller.ts` 的 `inquiryRouter.post("/")` 處理器之前，移除舊的整段重複掛載。每次進入該路由都計，包括重播、驗證錯誤及後端 503。GET／HEAD 仍受一般保護且不查單。新增可測的程序總提交額度與同時在辦件數，超限在 `createInquiry` 前拒絕。取得名額後以 `try/finally` 包住實際工作，所有返回路徑都要釋放。
4. **分開驗證失敗。** 將現行 `adminLimiter` 改為驗證前查額、驗證明確失敗才記帳。由 `B/src/shared/middleware/admin-auth.middleware.ts::adminAuthMiddleware` 在缺少或錯誤憑證時記一次，禁止依網址猜登入或按所有非 2xx 記帳。原 10／15 分鐘作每來源失敗基線。成功試讀作品歸一般管理讀取。服務未設定回 `503 CONFIG_ERROR`，不記驗證失敗。達額先拒絕後續嘗試，不再進入業務查詢。
5. **會員保留兩層。** 原登入與註冊共用的 10／15 分鐘准入保留。另在 `B/src/modules/member/member-auth.controller.ts` 登入分支辨認 `401 INVALID_CREDENTIALS`，包含查無帳號及驗證不符。驗證／重設的 `400 INVALID_TOKEN`、`B/src/shared/middleware/member-auth.middleware.ts` 的 `401 UNAUTHORIZED` 各按驗證類別分開。無可靠帳號時僅按可信來源和程序總量。格式錯誤、尚未驗證、註冊衝突、會員歷史固定 403 及服務失敗不計為憑證錯誤，仍受各自准入保護。不可改會員授權。
6. **分配管理操作。** `B/src/modules/admin/{admin-inquiries.controller.ts,admin-works.controller.ts}` 及 `B/src/modules/campaign/admin-campaign.controller.ts` 一律先驗權，再依下表計一次操作。保留現有 private、no-store 及版本檢查。禁止從 `originalUrl` 推斷是否成功或用 `limit=1` 當登入證據。

| 類別 | 計入點與範圍 | 滿額時 |
| --- | --- | --- |
| 一般管理讀取 | 詢價一般清單、詳情、作品及活動 GET，含對應 HEAD。詢價清單先以 `QuerySchema.safeParse` 分辨模式 | 不查資料。不得扣寫入、對帳或驗證失敗額度 |
| 管理寫入 | 驗權後的 POST／PUT／PATCH／DELETE，每件請求一筆，含備註版本衝突、批次及復原 | 在寫入前拒絕。正常的 400／404／409 仍是業務結果 |
| 高成本對帳 | 只有結構驗證成功的清單 `review=1`（含 HEAD）使用獨立額度及程序共用的並行槽，取代一般讀取計數。非法或多值參數回 `400 VALIDATION_ERROR` | 先查額度並同步嘗試取得槽，無槽立即拒絕，不排隊、不啟動 `$transaction` 或 `reviewPage`。持有到交易 Promise 確實結束，在 `finally` 釋放一次。用戶端先斷線不能提早釋放 |
| 郵件輪詢 | 個別工作迴圈與投遞槽，保留互動請求所需的 DB 容量 | 忙碌時略過本輪，不占任何 HTTP 額度 |

**身分與額度。** 管理操作暫用伺服器固定的共用管理身分，各類分額，來源層仍可能連帶限制同一 Next 出口。不得拿共用憑證雜湊、瀏覽器識別、IP 或任意標頭充當個人。會員登入可按與查詢相同規則處理的帳號輸入在程序內短期去識別化，已知及不存在帳號同樣計數。帳號、來源與整體分開累計，不得只用兩者拼接。對非同步驗證，進入前同步預留容量，明確失敗才轉正，其餘在結束時釋回，避免並行穿透或重複記帳。不得記錄帳號、位址、憑證或原始標頭。

**接線方式。** 各 Router 由組裝層注入同一組限流函式，避免從 `server.ts` 反向匯入。測試資料生成與待驗服務使用不同應用實例。同步更新 `B/tests/admin-inquiries.test.ts`、`member-inquiries.test.ts` 及前端 `inquiry-fixture.mjs` 用到的路由組裝，不得在正式路由加入測試專用的略過條件。

**參數交付。** 沿用既有 100、10、5 的對應基線。新增額度以可注入的測試設定驗證。例如在獨立的邊界案例，同一時窗讀 12、寫 4、對帳 2、對帳並行 1。第 13 讀、第 5 寫、第 3 次對帳各自回 429，並行滿額的請求不再扣次。總量另設低於各來源合計的可達門檻。啟用分級的測試設定缺值、零或非正整數均拒絕啟動該案例，記 `LIMIT_POLICY_INVALID`。整合及瀏覽器案例各自建立足夠覆蓋其正常流量的測試額度，不能沿用剛耗盡的計數。新數值不寫成正式預設。既有外層及來源保護繼續生效，新增的正式額度留待裁定。

**錯誤契約。** 各類超限沿用 `429 TOO_MANY_REQUESTS`，回簡短訊息、`Cache-Control: no-store` 及整數秒 `Retry-After`（剩餘時窗向上取整，並行忙碌給正數重試提示）。不暴露命中身分、存在性或計數鍵。內部按 `ADMIN_READ`、`ADMIN_WRITE`、`REVIEW_RATE`、`REVIEW_BUSY`、`AUTH_FAILURE`、`PUBLIC_SUBMIT`、`API_SOURCE` 分類。維持未達額的原始 401／403、業務碼及 5xx。前端沿用 `limited`、保留詢價內容與重試識別、登入 429 不建立登入狀態。

### 2.3　交付驗收

- **單程序必驗。** 重寫 `B/tests/inquiry-limits.test.ts`，以實際驗證中介層及可控時鐘跑。5 次公開 404 後仍可送 5 次，第 6 次 429。10 次成功作品讀取後仍能讀詢價。10 次明確管理失敗各回 401，第 11 次 429。會員登入加註冊合計測第 11 次。測有效窗、重設、一般第 101 次、任意轉送標頭不換額度、已驗證作品和活動直連與 Next 代轉、業務失敗不扣驗證額度。逐類耗盡，外層未滿時其餘類別仍可用。分開測同帳號多來源、同來源多帳號及整體上限。重啟或兩個程序各有獨立計數，將限制如實記錄。
- **本機 PG 必驗。** `B/acceptance/inquiry.pg.ts::checkAdminBrowser` 原本把 Edge 的一次失敗、一次成功試讀和後續 8 次拒絕混算，不能當成 10 次失敗。瀏覽器與失敗序列分開計數，明確送 10 次失敗再測第 11 次。12 次正常翻頁不扣失敗額度。用與服務相同的掛載順序跑 105 筆、6 頁、備註競爭與對帳。調整既有 `/limited` 掛載，避免與路由內的限流重複扣次，預置資料的獨立通道不能充當限流驗收。用控制點占住對帳交易，第二個對帳 429 且新開掃描交易數為 0，同時一般讀寫可用。成功、例外、逾時及用戶端中斷後待交易結束均能再取得槽。重送公開 429 的原識別只留 1 單 2 事件。記錄掃描批數、連線等待及一般請求延遲。
- **正式同等環境另驗。** 逐跳確認入口清洗並重建來源、後端不能繞過代理、具名身分可驗證且有有效期限與受眾。同一 Next 出口下，甲達額乙仍能操作。量測跨副本、一段時間內的實際頻率及過載時的拒絕率，再送定額。沒有具名身分或可信入口即維持未通過。禁止新增 Redis、付費服務、擅自信任代理、停用現有限制或宣稱單程序等同全站。

<a id="ir-07-08"></a>

## 3　IR-07／08、AP-R22　停止認領、有界排空、重啟對帳

**決策。** 停機的分界點是第一次收到停止訊號。從該點起，不發起新認領、不開始新的外部投遞。已開始的呼叫與其回寫共用同一個絕對期限。先前已發出的 SQL 可能在訊號後才返回，必須追蹤到交班。無法確認的工作不得當作未寄出。

### 3.1　工程分工與時限

| 檔案 | A 級修改點 |
| --- | --- |
| `B/src/server.ts` | 抽出可注入的服務組裝與 `shutdown`。替換目前的 `mailTimer`、只處理 SIGTERM 及 `server.close` 回呼直接退出。SIGTERM／SIGINT 進同一控制器。測試可載入組裝函式，不載入一般啟動設定或連外 |
| 建議新檔 `B/src/shared/outbox/poll-loop.ts`、`B/src/shared/shutdown.ts` | 前者提供 `start/stopScheduling/drain`，後者持有程序狀態、期限、HTTP 在辦工作與退出結果。停止排程是同步操作，排空另回傳 Promise |
| `B/src/shared/outbox/outbox-processor.ts` | `OutboxProcessor.start/stop/processPending` 接入相同停止旗標與獨立單輪互斥。逐事件檢查，已開始的處理及回寫納入排空。未啟動的事件不更新。保留非詢價原處理器及重試語意，不承諾其他領域跨程序去重 |
| `B/src/modules/inquiry/inquiry.subscribers.ts`、`inquiry-mail-claim.ts`、`inquiry.events.ts` | `processInquiryMail/dispatch` 接停止旗標，`claimIfUnique/authorizeDelivery/finishClaim/expireClaims` 負責持有權。與 `B/src/modules/admin/inquiry-reconciliation.ts::channel` 共用過期常數和等號邊界 |
| `B/src/shared/email/email.service.ts`、`B/src/shared/db/prisma.ts` | `deliver/sendInquiryNotification/sendInquiryConfirmation` 傳遞投遞期限，固定傳輸錯誤分類。共用 Prisma Client 只由程序最外層在排空後呼叫一次 `$disconnect()`，不可由單輪或單封關閉 |

**預算。** 用單調時鐘計算程序剩餘時間。令平台從發訊到強制終止為 P，安全餘裕為 M，程序總期限 G 必須滿足 `0 < G ≤ P − M`。對正在送的最慢一封保留 `投遞上限 + 條件回寫上限 + 關閉資源預算 < G`。HTTP、查庫、取連線、等鎖和輪詢也須各有限時，停止後各段取原上限與剩餘預算的較小值，不能每一步各等一次 G。認領有效期 L 先沿用 300 秒，須涵蓋讀單、再核、投遞、回寫與餘裕。L 不代表平台等待時間。P、M、實際寄件及 PG 尾端延遲未定前，只注入測試值，不核定正式秒數。

### 3.2　停止契約與實作範本

每個程序至多一輪詢價工作、一輪通用工作。詢價輪每批仍至多 10 筆、逐封處理。前輪完全結束才安排下一個 3 秒計時器，重複 `start` 或手動觸發不得疊加。每輪取件、每筆進入、等鎖後執行認領 SQL 前、讀單後、寄件前都再看停止旗標。訊號前已受理的建單請求照常完成交易或回滾，新事件留隊。既有 HTTP 處理器需追蹤實際工作結束，不能只看 socket 關閉。

下列為 TypeScript 風格範本。控制器先同步停止接單才開始等待。`runBatch` 必須 await 每個子工作，包含查詢、結果分類及條件回寫，不能讓未追蹤的 Promise 脫離該輪。每個工作開始前就登記到對應的追蹤器，於 `finally` 移除。`drain` 等到實際工作結束，不得只等到請求回應或逾時通知。

```ts
// 每個工作迴圈各有自己的 timer、active 和 stopped。兩者共用 stopping。
function tick() {
  if (stopping || stopped || active) return
  clearTimeout(timer)
  active = Promise.resolve()
    .then(() => { if (!stopping && !stopped) return runBatch(shouldStop) })
    .catch(() => record("POLL_FAILED"))
    .finally(() => {
      active = undefined
      if (!stopping && !stopped) timer = setTimeout(tick, pollMs)
    })
}
function stopScheduling() {
  stopped = true
  clearTimeout(timer)
}
function drain() {
  return active ?? Promise.resolve()
}

// 程序層。closeHttp 立即呼叫 server.close，用 Promise 包裝其回呼。
function shutdown() {
  if (stopping) return closing
  stopping = true
  const deadline = monotonicNow() + graceMs
  markUnready()
  mail.stopScheduling()
  generic.stopScheduling()
  const watchdog = armHardExit(deadline, "SHUTDOWN_TIMEOUT", 1)
  const httpClosed = closeHttp()
  closing = (async () => {
    const results = await until(deadline - closeBudgetMs, Promise.allSettled([
      httpClosed, httpWork.drain(), mail.drain(), generic.drain(), transport.drain()
    ]))
    requireSettledSuccessfully(results)
    await until(deadline, prisma.$disconnect())
    finishOnce(watchdog, 0)
  })().catch(() => {
    record("SHUTDOWN_INCOMPLETE")
    // 不提前斷開仍在使用的 DB。保留原 watchdog，最遲到 deadline 強制退出。
  })
  return closing
}
process.on("SIGTERM", shutdown)
process.on("SIGINT", shutdown)
```

- `markUnready` 同步拒收新工作，停止中的健康檢查與既有連線上的新請求若仍可回應則給 `503 SERVICE_STOPPING`、no-store 及關閉連線提示。已進入處理的請求沿原契約。空閒連線可先關閉，不能為了快速結束而立即中斷在辦請求。
- `until` 使用同一絕對期限，時間不足立即走未排空路徑，正常完成清除自身計時器。等待逾時不代表底層已取消。`armHardExit` 須保持有效，涵蓋 HTTP 長連線、卡住的 SDK、資料庫和關閉程序。到期只記階段與未完成數，關閉剩餘連線並以非零狀態退出，不再等無界清理。`finishOnce` 僅在所有工作及斷線完成後取消 watchdog 並正常退出。重複訊號不得重啟排程、延長期限或重複斷線。事件迴圈完全被阻塞或硬終止時仍靠重啟對帳。
- 本專案安裝的寄件 SDK 型別 `CreateEmailRequestOptions`／`PostOptions` 未明列投遞用的 `signal` 或 `timeout`。先封裝可測的傳輸介面，確認實際取消能力。不能靠型別斷言或 `Promise.race` 宣稱已取消。若只能限時等待，逾時即按不明處理，底層 Promise 另由 `transport` 追蹤到落定或程序到期，未落定前不釋放投遞槽。遲到結果不得另啟回寫或第二次寄件。禁止 SDK 或包裝層自動重試不明請求。

### 3.3　IR-08 認領證明與狀態機

1. **生成證明。** 認領短交易依第 1 節檢查同組事件，更新為 `inquiry_sending`，用 PG 當下時間寫 `lastRetryAt`，回取實際儲存的毫秒值為 `claimedAt`。同一證明包含 `eventId、aggregateId、eventType、retryCount、claimedAt`。時間統一 UTC，取鎖後才讀取資料庫時鐘（`clock_timestamp()`），勿拿交易開始時間、排隊時間或另一台主機的時間代替。此版不續租、不把不明認領放回同一重試輪次。
2. **重新核准。** 讀完詢價才做最後一個短交易。同單鎖後重查歧義，鎖住當列並用條件查核取得唯一一列，條件為上述證明完全相同、`aggregateType=inquiry`、`status=inquiry_sending`、`lastRetryAt=claimedAt` 且 `DB 現在 < claimedAt + L`。鎖等待也要計入。回傳剩餘有效時間，以本機發起查核前的單調時點保守扣除往返耗時。若已不足投遞加回寫及餘裕，停止投遞並按下表交班。
3. **最後一道檢查。** 確認交易已提交，立即在真正呼叫傳輸前同步檢查停止旗標及剩餘時間，中間不得再排隊或等待其他 I/O。先取得可用投遞槽才做最後查核。失去認領、已被隔離、查核失敗或過期皆不得開始寄件。網路期間不持有 DB 交易或鎖。外部呼叫與資料庫仍有極短的非原子間隔，不宣稱消除程序凍結或外部服務的全部風險。
4. **條件結案。** 所有單列結果（含缺單、拒收、不明、停止交班）均沿用完整證明比對。一般結案還須持有有效認領。每次檢查影響列數，只有 1 才確認成功。過期只允許條件隔離，不能再寫成功或排隊。零列記 `CLAIM_LOST`，保留資料庫勝方。寫回拋錯、提交不明或非預期列數記 `ACK_UNCONFIRMED`，不可把回寫例外送進拒收重試分支。

| 情境 | 持久結果及錯誤碼 | 自動行為 |
| --- | --- | --- |
| 訊號前只取到批次、未認領 | 保持 `inquiry_queued` | 本程序不再領。重啟後仍須檢查同組事件 |
| 已取得認領，停止時確知未呼叫寄件端，或剩餘有效期不足 | 自己仍持有才改 `unknown / STOP_BEFORE_SEND` 或 `unknown / LEASE_TOO_SHORT`，重試數不變 | 採保守交班，寫不回維持原狀。不得批量釋回 |
| 確認詢價不存在 | `failed / MISSING_INQUIRY` | 不呼叫。查詢例外不能當不存在 |
| 在期限內有明確接單識別且無錯誤 | `processed`，設定 `processedAt`、清除錯誤 | 接受不等於送達。訊號後仍完成有效回寫，不再投遞 |
| `MailRejected` 明確未投遞或拒絕 | 沿用 `NOT_CONFIGURED` 或 `REJECTED`。無接單識別且明確拒絕的既有狀態為 400／401／403／404／422／429 | 僅此封加 1，未滿 3 次回 `inquiry_queued`，達 3 次 `failed`。每次重領都重查同組事件。停機中不開下一輪 |
| 網路中斷、寄件逾時、5xx、缺識別、接受與錯誤並存 | `unknown / UNCONFIRMED`，沿用現有呼叫失敗計數加 1 | 即使次數未滿也禁止再領。不能把外部逾時當明確拒收 |
| 已開始投遞但來不及回寫、DB 中斷或程序被終止 | 不覆蓋未知提交結果。若 DB 仍為 `inquiry_sending`，待逾期轉 `unknown / STALE_CLAIM` | 不推定成功或失敗，不增加逾期重試次數，不補寄 |

**重啟順序。** 啟動後首輪先執行 `expireClaims`，之後每輪也先掃過期。只處理詢價分封，狀態仍為 sending 且 `lastRetryAt + L ≤ DB 現在` 才改 `unknown / STALE_CLAIM`。時間為空無法證明有效時單獨隔離為 `unknown / INVALID_CLAIM`。保留原重試數。未過期者不接手。對帳失敗該輪停領。接著才可取第 1 節的合法候選。以管理待核對清單交班零事件、缺漏、舊合併、重複、未知及失敗。不得把在途一律標失敗、把過期者改回 queued，或讓人工狀態更新觸發寄件。

### 3.4　測試程序與環境界線

沿用 `B/acceptance/inquiry.pg.ts::startMailWorker` 的 IPC 就緒握手，擴充 `mail-pg-worker.ts::main` 或另建完整服務子程序。現有 worker 只跑一輪後斷線，不能代表 server 停機。測試控制點只在驗收程序注入，禁止新增公開控制路由。每案用新單，按目的分別記錄初態、最後認領開始、訊號時點、開始呼叫寄件端、接受、回寫列數及退出耗時。另一路連線讀回，再啟動兩輪核對增量。不要靠固定睡眠推測先後。

| 層級與注入點 | 通過條件 |
| --- | --- |
| 離線，時鐘可控，空閒／慢輪／重複啟停 | 每迴圈最大同時 1 輪，訊號後無重排。無 HTTP 連線也要等工作。重複訊號共用原期限，斷線一次。這只驗控制流 |
| **本機 PG 必驗**，兩獨立程序同時放行，另測不同事件編號 | 乾淨正例只呼叫寄件端一次。重複組按第 1 節零新增。健康程序不接手有效認領。跨程序同鍵提交仍符合 ID-01，另跑異內容 409 |
| **本機 PG 必驗**，A 認領後阻塞讀單，B 先隔離過期列，恢復 A。再測剛好 300 秒、時間空值、相同狀態但認領時間已換 | A 新增寄件呼叫為 0，不能覆蓋 B。另案讓 A 先呼叫寄件端再失去持有權，遲到結案影響 0 列，記 `CLAIM_LOST`，重啟無新投遞 |
| **本機 PG 必驗**，停止點放在取批後、等鎖中、認領 SQL 已發出、讀單中、第一封寄件中、已接單但回寫前 | 停止後新發起的認領與寄件呼叫均為 0。未領列不動，遲回認領按上表交班。期限內完成者只回寫一次。第二封留隊，不得因關 HTTP 提早退出 |
| **本機 PG 必驗**，兩封成功、兩側輪流拒收、皆拒、無回應、錯誤回應、已接受後回寫中斷、程序硬終止 | 分別核對呼叫次數及接受數。明拒單封最多 3 次，另一封成功不重寄。結果不明／過期兩輪均無新增呼叫。慢傳輸不累積未結束工作 |
| **本機 PG 加可送 POSIX 訊號的隔離程序必驗**，真 SIGTERM、SIGINT、重複訊號、有無長 HTTP、卡住關閉 | 父程序發訊並觀察實際退出與資料狀態。期限內排空退出 0，超時非零且不延長 G，記錄排程誤差。Windows 直接呼叫控制器或強制結束只能標對應案例，不能算真 SIGTERM |
| **另核准的可重啟本機專用 PG 實例必驗**，停在交易前後及寄件回寫期間重啟 PG，再重啟應用 | 回滾不留半單，已提交同鍵仍同回執、兩事件，未確認的寄件留待對帳。僅重建連線不算重啟 PG。一次性資料庫仍共用伺服器，**不得停止目前伺服器** |
| **正式同等環境才可裁定** | 驗證平台訊號實際轉達、終止寬限與強殺、代理摘除流量、滾動交接與副本數、連線池及慢件尾端延遲、寄件端取消語意、跨層日誌遮罩。以量測定 P、M、G、L 和資源上限。需要外部服務的驗證另行核准 |

**交接限制。** A 級先交控制器和測試，再交共用認領與回寫。停止期間允許先前明確被拒的封件依原規則落回佇列，不允許同一停止中的程序再次投遞。切換前須確認舊輪詢已退出。回退時暫停消費並保留各狀態筆數，不能啟動會略過上述檢查的舊寄件端。

<a id="drift"></a>

## 4　Migration 漂移　交工程總監選路，Schema／Migration HOLD

**建議保留已存在的 init 歷史，優先評估向前補齊。** 只在已證明結構等價且歷史相容時評估登記基準。先查清既有環境各屬哪一類，不能把本機舊庫的結果推定為正式庫現況。C3 不建立 migration、SQL 草案或修復腳本。

### 4.1　可重現差異與影響

比對 `B/prisma/migrations/20260428093949_init/migration.sql` 的 `CREATE TABLE` 與 `B/prisma/schema.prisma` 的 model、`@@map`、enum 及索引。以業務表計，init 有 7 張，現行有 11 張，**共有 5 張、僅舊版 2 張、僅現行 6 張**。不能只補 4 張。

| 差異 | 影響與審查重點 |
| --- | --- |
| 舊鏈缺 `works`、`work_images`、`categories`、`campaigns`、`members`、`favorites` | 作品、活動、會員、收藏及作品詢價缺必要結構。對齊唯一鍵、索引、收藏複合唯一鍵與外鍵刪除行為。不能把舊 Product 自動變成公開 Work |
| 只有舊版有 `snapshot_metadata`、`product_public_views`，後者外鍵引用前者 | 先查資料量、讀寫者、相依物件、留存與還原責任。既有驗收紀錄提及含 DROP 的草案，未獲核准，不能直接採用。共用的 `snapshot_sequences` 也要保留 |
| `inquiries` 從 10 欄增為 20 欄 | 缺 `lineId`、`whatsapp`、`country`、`inquiryType`、`workId`、`budgetRange`、`purpose`、`needsShipping`、`contactPreference`、`adminNote`。另核對 `InquiryType`、索引、必填與預設。舊 `products` 為非空且預設空陣列，現行可空，重播逐值比對須驗 `[]` 與 null |
| `InquiryStatus` 原為 pending、replied、closed，現行另有 new、contacted、negotiating、completed | Prisma 的 `newInquiry` 對應庫內 `new`，預設亦改變。必須先提交 enum 擴充，再於後續交易使用新值。禁止把歷史狀態重設成新單 |
| `products` 同名但欄位與 `PriceType` 改變 | 舊版要求 slug 必填，另有素材、圖片、發布及排序欄位，現行有價格區間和可供應狀態。`hidden` 與 `range` 業務含義不同。查 `B/src/modules/product/snapshot/product-snapshot.ts::ProductSnapshot`、`product.service.ts::createProductSnapshot` 的舊型別與轉型，不能靠轉型、刪欄或預設值解決資料含義 |
| 其餘共用表為 `orders`、`outbox_events` | 保留訂單與歷史事件、關聯識別、重試與處理結果。舊庫可以跑單一 outbox 探針，無法由此證明查單和寄件整條鏈可用 |

**錯誤定位。** C4-A 舊鏈成功套用 init 後，管理作品試讀與會員登入出現 `500 / P2021`（缺表），列表與對帳 `500 / P2022`（缺欄），一般 POST 連續 5 次 `503 INQUIRY_UNCONFIRMED`、0 單 0 事件。P 碼來自隔離驗收分類，不新增公開錯誤資訊。對照 `B/src/modules/inquiry/inquiry.repository.ts::create`、`admin/inquiry-reconciliation.ts::withNotifications/reviewPage`、管理作品 GET 和會員登入 POST。現行 `B/acceptance/run-pg.mjs` 由空結構對 schema 產生 DDL，成功只證明應用可在該結構運行，未驗證 migration 重建或舊資料升級。

### 4.2　可選修法與正式庫風險

| 路線與前提 | 核准後才可做的事 | 主要風險與裁定 |
| --- | --- | --- |
| A　保留 init，追加向前修正。適合已有相同 init 歷史的舊結構，亦支援空庫從頭重建 | 保持既有檔案及 checksum 不變。先獨立加入 enum 值並提交，再擴充表、欄、預設、索引與關聯。依核准對照分批補值，先驗資料再收緊限制。舊欄與快照退役拆為另一項決定 | **優先評估。** 部分已補齊的庫直接套會重複建立或鎖表。舊必填欄、`hidden`、歷史詢價分類與配送需求都須決定相容方式。新單預設不能當成舊資料事實。尚留舊物件時列出殘差，不能報完全一致 |
| B　以現行結構另立完整 baseline。適合全新環境或經證明沒有需延續之既有歷史的環境 | 從空庫產生完整基準，另以全新一次性庫重放、核對結構及資料契約。設計清楚的歷史切換點與後續唯一維護鏈 | 已執行 init 的環境可能歷史分叉。不得將完整建表基準直接排在 init 後、覆寫已執行檔、清空歷史或在有資料的庫重建 |
| C　既有庫實際已符合選定版本，但缺相應執行紀錄 | 另獲唯讀核准後比對實體結構、資料前提、非 Prisma 物件、`_prisma_migrations` 狀態與 checksum。逐版證明效果已存在，才交總監評估以 `migrate resolve --applied` 登記適用版本 | 登記會寫歷史，不會補表、補欄或執行資料轉換。不得只因有 11 表就標記。部分符合、失敗紀錄、checksum 不符或資料轉換未證明時停止，另擬該庫差異方案 |

**正式庫前置門檻。** 目前連唯讀盤點也未執行。日後須分開取得盤點及寫入核准，先確認各環境版本、歷史與額外物件。寫入前取得可還原的一致備份並在隔離處演練還原，確認舊版程式相容、鎖等待上限、維護窗口、停寫與恢復責任人。切換失敗先停止新寫入和寄件，按核准方案保全切換後新增的單與事件，核對再恢復。不得用 reset、強制同步、手改歷史、未驗的反向 SQL 或直接覆蓋備份處理。不得藉此改會員歸屬或新增通知唯一約束。

### 4.3　A 級交件與未來驗收

- **現在限離線盤點。** 依 4.1 整理物件、資料語意、相依呼叫端及風險。將 `B/acceptance/run-pg.mjs` 的結構建立步驟與 `B/acceptance/inquiry.pg.ts` 的空庫檢查、`checkAdminBrowser`、`startMailWorker` 列為日後驗收入口。禁止為了讓驗收通過而繞過既有檢查。不得碰 Prisma 目錄、建立 migration 檔、執行 DDL、標記版本或連正式庫。
- **解除 HOLD 後，本機 PG 必驗。** 把「空庫按完整歷史重建」、「init 加合成舊資料再升級」、「現行 schema 空庫對照」分成三個一次性庫。若選 B／C，另驗等價庫可登記、缺一欄或紀錄不符必須拒絕。不能用現行 DDL 先補前兩庫。舊資料涵蓋三個原狀態、`hidden`、舊快照外鍵、訂單、已接受及未知事件。將非空升級案例與原本要求空庫的 C4-A 分開，禁止清掉舊資料來滿足前置條件。
- **判定。** 檢查結構、歷史、資料及還原四項。以 Prisma `migrate diff --exit-code` 對選定版本判斷，0 為未檢出差異，2 為仍有差異，1 為執行錯誤。另核對非工具涵蓋的物件、列數、關聯、舊值及事件狀態。未授權消除的殘差列 `SCHEMA_DRIFT`，歷史不合列 `HISTORY_MISMATCH`，值對應不明列 `DATA_MAPPING_REQUIRED`。這三碼只用於驗收報告，任一未解都不放行。完成還原演練後，在由選定歷史重建的庫重跑 C4-A 及第 1 至 3 節應驗案例。禁止單憑 DDL 套用成功結案。

## 5　複核交件

四項分別提交差異與證據。A 級提交時附受測版本、案例對照、未驗項及回退方式，交非原作者複核。涉及共用驗收檔時先合併測資安排，再跑前後端 typecheck、lint、相關單元與瀏覽器回歸。C4-A 舊結果、測試替身與新實庫證據分欄保留。缺實庫或正式同等環境證據的項目標出具體限制，不能因有契約或 commit 就標 PASS。
