# 永裕工藝官網獨立程式碼審查

WO-SITE-AUTOPILOT-05 A 段 · 2026-12-17 · `hub/site-autopilot`

**建議暫緩上線。** 共 20 項，P0 3 項、P1 9 項、P2 8 項。建議 S 級處理 IR-01 至 IR-10，A 級處理 IR-11 至 IR-20。優先停用依信箱查詢會員歷史，接著防止無版本備註覆寫及透過收藏讀取非公開作品。三項都不需先改 schema。本段僅審查，以下均未修補。AP-R10／ID-01 真 PostgreSQL 仍為 **BLOCKED**。

| 優先順序 | 可觀察到的結果 | 交辦 |
| --- | --- | --- |
| 1 · IR-01 | 會員可收到同信箱訪客的完整需求，首頁只顯示數字也會下載全文。 | S 級，本輪先封住 API 與兩個入口 |
| 2 · IR-02 | 已儲存的內部紀錄可被缺版本的下一次寫入無聲覆蓋。 | S 級，正式切換前強制檢查 |
| 3 · IR-03 | 作品撤下或改回草稿，原收藏者仍可取得最新封面、品名和價格。 | S 級，統一作品可見性 |

## 證據與邊界

- 逐檔比對 `930473b6b378a3d194585443e6e9936170146e68..5550b31b5c66745ced3292c332c6a8477213153d`。40 筆提交、80 檔，新增 3,882 行、刪除 1,889 行。指定範圍的 `git diff --check` 通過。行號均以 `5550b31` 為準。`B/` 代表 `apps/backend/`，`F/` 代表 `apps/frontend/`。標「沿用」的行為在共同基準已存在，標「相依」的檔案供查核呼叫鏈，不計入 80 檔。
- 依第 4 輪裁示、[送審包](review-package.md)和第 4 輪驗收紀錄複核。P0 涉及跨權限讀取、個資或可直接覆蓋已提交的資料。P1 影響收件、通知、正式營運或品牌可信度。P2 為局部契約、操作及回饋問題。按根因計數，政策段落、驗收缺口及建議不重複計數。
- 本次獨立執行前端 `tsc --noEmit --incremental false`、`next lint --no-cache` 均通過。Next 提示該 lint 指令未來會移除。前端表單、展示、管理作品載入及分享資訊 46 項，詢價鏈、通知與對帳 18 項，後端 Vitest 12 項，共 **76 項通過**。表單測試依專案指定 `tsconfig.test.json` 使用 React JSX。另以合成資料做下列定向複驗，未修改受審檔。
- 只用本機回環、jsdom、記憶體資料與模擬收件器。未啟動正式服務、連資料庫、寄信或變更結構。未重跑瀏覽器、實機觸控、報讀器、媒體套件或代理壓測。第 4 輪截圖和先前結果只作背景。下文描述的是可重現的程式行為，沒有證據顯示真實客戶已受影響。

## P0　須優先封住的資料邊界

### IR-01 · P0 · S 級　會員查詢把相同信箱當成同一位提交者

**位置**　`B/src/modules/member/member-profile.controller.ts:151–166`、`B/src/shared/middleware/member-auth.middleware.ts:18–26`、`B/src/modules/inquiry/inquiry.controller.ts:37–56`、`F/app/member/use-inquiries.ts:18–40`、`F/app/member/page.tsx:16–29,62–70`、`F/app/member/inquiries/page.tsx:17–60`。

**理由**　沿用的查詢只篩 `email`。登入憑證證明目前的會員身分，公開提交沒有保存提交者的會員身分。訪客填寫共用信箱、誤填，或信箱之後由他人使用，皆可能把他人的詢價送到會員瀏覽器。API 回傳完整 `message`，清單截為 120 字、首頁取筆數都發生在下載之後。欄位白名單和禁快取無法補上歸屬證據。

**修正與驗收**　依下方 AP-R21 先停止後端歷史查詢，再撤除兩處資料請求和筆數／摘要。以無紀錄、同信箱訪客、有舊單、共用或轉手信箱的合成帳號比較，登入後直接呼叫得到相同中性回應，查單與計數均為零次。未登入仍拒絕，授權管理功能保留。

### IR-02 · P0 · S 級　漏帶版本可覆蓋已儲存備註

**位置**　`B/src/modules/admin/admin-inquiries.controller.ts:32–36,83–96`、`B/tests/admin-inquiries.test.ts:114–123`、`F/app/admin/inquiries/_components/InquiryDetail.tsx:28–37`、`F/app/admin/inquiries/actions.ts:52–57`。

**理由**　新版帶版本時使用原子條件更新，後端仍將版本設為選填。合成複驗中，甲帶版本寫入成功，乙未帶版本寫入也回 200，甲的備註已被取代。清空字串亦會走這條路徑。此情境需要管理權限。現行相容性測試明確要求此行為。

**修正與驗收**　依 AP-R20 以是否出現 `adminNote` 判定，新增、修改、清空皆須版本。缺值或格式不合回 400 且不寫入，過期回 409，查無單回 404。兩位管理者持相同版本只能有一人成功，失敗方不得連帶修改狀態。同步遷移測試及驗收腳本。

### IR-03 · P0 · S 級　收藏仍回傳非公開作品

**位置**　`B/src/modules/member/member-profile.controller.ts:96–139`、`F/app/member/favorites/page.tsx:25–33,62–75`、`F/app/member/page.tsx:18–29`。相依 `B/src/modules/work/work.repository.ts:18–27`、`B/src/modules/admin/admin-works.controller.ts:127–138`。

**理由**　沿用的收藏讀取有會員條件，沒有作品發布條件。新增也只核對作品是否存在。作品由公開轉封存時只改狀態，收藏關聯仍在，讀的是目前作品列。原收藏者因此可得後續未公開的品名、封面及價格，詳情頁卻只允許公開作品。前端沒有畫出價格，API 仍會交付。此項是作品權限問題，與 IR-01 的詢價個資分開。

**修正與驗收**　讀取及計數同步限定關聯作品 `status=published`，新增只接受公開作品，移除不必先公開。僅選畫面需要欄位，保留原收藏關聯供復刊政策決定。以公開→封存→改稿及原生草稿驗證，首頁筆數、收藏回應及畫面都不含非公開資料，新增與不存在作品同樣回 404，公開作品仍能加入與移除。

## P1　詢價、通知與營運

### IR-04 · P1 · S 級　並行重試遇下架，已收件仍可能回 404

**位置**　`B/src/modules/inquiry/inquiry.repository.ts:57–89`、`B/src/modules/inquiry/inquiry.controller.ts:62–66`、`F/app/inquiry/_components/InquiryForm.tsx:94–115`。

**理由**　首次重播讀取在交易外。以實際 Repository 配可控制交易順序的替身，讓同鍵兩請求都先查無資料，甲建單提交，作品下架，乙才進入作品檢查。乙回 `WORK_UNAVAILABLE`，再重試則重播成功。提前返回跳過主鍵衝突處理，前端又會清掉識別。此時仍只有一單兩事件，風險在誤導後續另送。

**修正與驗收**　對帶識別的請求，在交易內依同鍵序列化後先比對原單，再決定能否新增。可評估交易級鎖或先以唯一鍵競爭、作品不符時整筆回滾的設計，避免僅於 404 前多查一次仍漏掉未提交者。隔離實庫以兩連線控制提交、下架和回滾順序，已收同內容一律取原回執，異內容 409，確認無原單又下架才可回 404。不得多寫事件。

### IR-05 · P1 · S 級　改送一般詢價後重整，重試又帶回作品

**位置**　`F/app/inquiry/_components/InquiryForm.tsx:42–58,84–115,145–148,198–201`、`F/app/inquiry/_components/attempt.ts:4–16`、`F/tests/site/inquiry.mjs:61–103`。

**理由**　改送時移除 `workId`，但仍把重試識別存於原作品範圍，重整時遺失 `detached`。以 jsdom、實際表單及本機詢價替身重現下列順序。

| 操作 | 請求是否關聯作品 | 結果 |
| --- | --- | --- |
| 作品中途下架 | 有 | 404，提示改用一般詢價 |
| 改送一般詢價 | 無 | 201 已建單，模擬回應遺失 |
| 重整原網址，重填相同內容 | 有 | 沿用第二步識別，因多出作品而 409 |
| 依提示按另送 | 無 | 換識別後 201，累計兩單四事件 |

**修正與驗收**　保存不含個資的送出模式與原分頁範圍，依實際送出的模式還原，或改用能正確回復的一般詢價網址。若以一般模式重試，標題與資料均不再暗示已關聯作品。原作品仍下架、重新上架兩種情形都要重跑，第三步即取原回執，只留一單兩事件。不得保存姓名、聯絡方式或留言。

### IR-06 · P1 · S 級　一般、登入與高成本操作共用來源額度

**位置**　`B/src/server.ts:19–47,58–65`、`B/src/shared/middleware/inquiry-limits.ts:3–31`、`B/src/modules/admin/inquiry-reconciliation.ts:66–86`、`F/app/admin/inquiries/actions.ts:8–21`、`B/tests/inquiry-limits.test.ts:6–32`。

**理由**　先套全 API 上限，管理限流只有成功的詢價路徑會退還額度。實際中介層配本機固定回應端點，同來源 10 次成功作品管理 GET 後，詢價清單回 429。另 5 次公開查單 404 後，首次 POST 也回 429。業務衝突、未知錯誤與驗證失敗混算。每次對帳都掃描歷史，沒有獨立並行限制。正式代理是否合併來源仍待確認。

**修正與驗收**　依 AP-R19 分離計數和資源。兩位管理者共用 Next 出口時，甲用盡自己的讀取或對帳額度，乙仍能正常辦理詢價。登入失敗限制、公開保護及全站容量限制各自可驗，公開 GET 不扣 POST 次數，對帳超限不得開啟掃描交易。

### IR-07 · P1 · S 級　輪詢可重疊，停機未等待認領、寄件與回寫

**位置**　`B/src/server.ts:76–89`、`B/src/modules/inquiry/inquiry.subscribers.ts:52–65`、`B/src/shared/outbox/outbox-processor.ts:30–45,71–96`、`B/src/shared/email/email.service.ts:8–17`。

**理由**　每 3 秒啟動一次非同步工作，前批可能未完成。取消計時器無法停止既有迴圈繼續領下一封。HTTP 一關閉就退出，沒有等待背景作業，也沒有停機總期限。寄件呼叫端沒有明訂期限。慢速服務下可能同時累積多批，或在接受寄件與寫回之間被中斷。沒有證據顯示普通重疊輪詢會直接重寄同一事件。

**修正與驗收**　依 AP-R22 設單次輪詢互斥、背景容量和有界排空。訊號後不得開始新認領，既有結果能寫回，超時不推定失敗。以有、無 HTTP 連線及重複訊號各驗一次，紀錄實際退出時間和重啟後每封狀態。

### IR-08 · P1 · S 級　已逾時隔離的認領仍可能開始寄件

**位置**　`B/src/modules/inquiry/inquiry.subscribers.ts:11–32,46–57`、`B/src/modules/admin/inquiry-reconciliation.ts:14–26`。

**理由**　認領後還要讀詢價。以實際處理器配阻塞讀取的替身，將認領時間推至逾期，另一輪已把它改為 `unknown`。解除阻塞後，原輪詢仍呼叫一次模擬寄件，完成更新因條件不符影響零列且沒有檢查，狀態仍為 `unknown`。此情境須有長延遲或程序暫停。

**修正與驗收**　寄件前以事件、狀態、此次認領時間和有效期限做條件確認，只有成功續持者可進入外部呼叫。設定讀取與投遞時限，檢查每次結案的影響列數，失去認領時只留遮罩警示。重演上述順序，隔離後不得開始投遞。若呼叫早已開始才失聯，留待對帳，不自動再試。

### IR-09 · P1 · S 級　對帳能標出重複事件，寄件端仍逐筆寄送

**位置**　`B/src/modules/admin/inquiry-reconciliation.ts:14–16,29–40`、`B/src/modules/inquiry/inquiry.subscribers.ts:6–15,58–65`、`B/src/modules/inquiry/inquiry.events.ts:10–16`。相依 `B/prisma/schema.prisma:248–268`。

**理由**　認領的單位是事件編號。同單同目的若已有兩個不同編號，兩者都可被認領。合成單額外放入一筆重複客戶事件後，管理詳情顯示 `duplicate`，記憶體收件器仍收到兩份客戶確認。正常建立流程未觀察到自行產生此重複資料，異常來自預置資料。

**修正與驗收**　認領前按詢價與寄件目的核對同組事件。遇同目的重複、已接受與待寄並存、舊合併與新事件混用時，隔離有歧義的待寄項目，保留原紀錄交班。正常另一封不受單側重複牽連。驗收涵蓋兩個輪詢、不同事件編號、混合歷史及已接受事件，異常目的新增投遞為零。永久唯一約束另提案。

### IR-10 · P1 · S 級　待核准素材仍可自動出現在公開頁

**位置**　`F/app/works/[category]/[id]/page.tsx:42–44,62`、`F/lib/standInImages.ts:3–18,24–35`、`F/app/page.tsx:16–17,41–43`。相依 `F/lib/heroVideos.ts:7–18`、`F/components/hero/CraftSection.tsx:54–64,78–89`、`docs/site/work-media-inventory.md:7–23`。

**理由**　已排除四個已知概念圖檔名。另有九張圖片與一支影片待核對，首頁仍固定載入其中一張，作品沒有後台影片時也可能只靠圖片路徑自動配到這支影片。改名、重新上傳或替換遠端內容不會被檔名規則辨識。這是授權與對應款號證據缺口，無法由程式判定素材侵權或認定實際在售。

**修正與驗收**　先移除未核准的固定背景與路徑推配，未查核作品維持草稿或文字缺圖狀態。逐件核對原檔、款號、權利人、用途、期限與核准紀錄，替換後重審。合成驗收確保首頁、型錄、詳情、收藏及分享不會請求待查素材，核准後才透過後台來源呈現。永久的媒體核准欄位另案。

### IR-11 · P1 · A 級　品牌頁已撤下未證實說法，首頁和型錄仍可見

**位置**　`F/app/page.tsx:16–17`、`F/app/works/page.tsx:9–13`、`F/tests/site/brand-member.mjs:5–13`。相依 `F/components/hero/CraftSection.tsx:9–12,67–107`。

**理由**　首頁工藝區沿用「十八克拉」「三週鍛造」，型錄描述對全部作品承諾由師傅手工打造。已核定的品牌定位不足以證實每件的成色、工期及實際工序。[確認單](brand-confirmation.md)仍待逐件確認。現有文案測試只檢查關於頁正文。

**修正與驗收**　未核准前撤下具體數字及全品項保證，改用已確認定位，連同首頁工藝區及型錄 metadata 做回歸。不得動戒指開場、`reducedMotion="never"` 或 YY。日後具體說法須可對回核准品項。

### IR-12 · P1 · A 級　作品 API 暫時失敗會顯示找不到作品

**位置**　`F/lib/api.ts:60–67`、`F/app/works/[category]/[id]/page.tsx:24–28,36–48`。相依 `B/src/modules/work/work.controller.ts:31–43,61–76`。

**理由**　沿用的詳情頁與 metadata 將例外一律轉為空值，429、5xx、斷線都進入找不到作品的分支，詢價入口也消失。另有 `featured`、`search` 等固定路由回清單信封，不能當單件快照使用，否則存取材質等欄位會失敗。

**修正與驗收**　明確 404 才呼叫 `notFound()`。其他失敗提供可重試的暫時錯誤與一般詢價入口，未知資料不代填作品。驗證快照結構，固定路由名稱另處理。測 404、429、503、無效 JSON、清單信封及有效作品，頁面與 metadata 判定須一致。

## P2　契約、操作與錯誤回饋

| 編號／分級 | 檔案與判定理由 | 修正範圍與驗收標準 |
| --- | --- | --- |
| IR-13 · P2 · A 級 | `B/src/server.ts:34,67–74`、`F/lib/api.ts:106–113`、`F/app/inquiry/_components/InquiryForm.tsx:16–24,184–192`。表單沒有大小提示，JSON 解析器拒絕過大內容的 413 會落入「保留原內容重試」，原樣重送仍會失敗。 | 對 413 提示縮短內容並保留草稿，按實際 JSON 位元組協調前後端限制。用多位元中文測邊界，超限不建單，縮短可送。503 或回應遺失仍沿用原識別。 |
| IR-14 · P2 · A 級 | `B/src/modules/inquiry/inquiry.controller.ts:27–34`、`B/src/modules/inquiry/inquiry.repository.ts:60–63,76–78`、`B/src/modules/admin/admin-inquiries.controller.ts:64–79`、`F/app/admin/inquiries/_components/InquiryDetail.tsx:54–66`。新契約比對並保存 `products`，合成複驗存入一項，管理詳情卻沒有該欄。若外部呼叫端只在此處指定品項，工作室無從核對。本站表單目前未送。 | 若保留契約，僅於受權限保護的詳情選取及呈現經驗證的品項，標示為來客填寫，勿冒充後台品名或價格。測零項、多項、舊空值、順序與異內容衝突。公開、會員、管理摘要均不增加此欄。 |
| IR-15 · P2 · A 級 | `B/src/modules/inquiry/inquiry.controller.ts:25`、`B/src/modules/inquiry/inquiry.repository.ts:54`、`F/app/admin/inquiries/_components/InquiryDetail.tsx:22–26`。沿用的布林強制轉型將非空字串 `"false"` 轉為真。實測回 201 且儲存為需要配送。官方型別要求布林，現行表單未傳。 | 採嚴格布林或明列可接受的舊字串再轉換。測 `true`、`false`、省略、字串及物件，不能把否定值存成已勾選。正規化結果亦用於重播比對。 |
| IR-16 · P2 · A 級 | `F/components/ui/WorkGallery.tsx:75–83,91–99,109–120`、`F/components/ui/WorkHeroImage.tsx:60–86,112–120`。鍵盤放大固定置中，平移只接受指標，方向鍵仍換圖，單張圖則無反應。聚焦縮圖後用方向鍵換圖，焦點仍在舊鈕，按 Enter 會選回舊圖。 | 焦點在已放大的照片時，以方向鍵在同一張圖內平移，保留獨立前後張按鈕。縮圖導覽同步焦點與選取。以單張、多張、直橫幅純鍵盤走到邊緣、切圖、縮回及 Esc，確認焦點復原，觸控拖曳不換圖。 |
| IR-17 · P2 · A 級 | `F/components/works/WorkThumbnail.tsx:3–14`、`F/lib/standInImages.ts:24–35`、`F/components/works/WorksGallery.tsx:41–46`、`F/tests/site/regression.mjs:20–25`。共用縮圖只選第一個非空網址，404 或解碼失敗就留下破圖，與詳情的逐張排除不同。現有回歸只測空網址和有效圖。 | 共用縮圖失敗後依序嘗試可用次圖，全壞才顯示文字。涵蓋接管前就失敗、封面壞次圖好、無次圖、全部失效與更換作品。首頁、型錄、收藏都不可循環載入或拿概念圖補位。 |
| IR-18 · P2 · A 級 | `F/app/works/page.tsx:23–29,59–86,103–113`、`F/lib/api.ts:43–57`。沿用首 100 筆後在前端建分類及篩選的做法，忽略 `total`。只有第 101 筆的分類可能被新版空態誤報「目前沒有作品」。未查正式存量。 | 分類由完整公開索引提供，按分類向 API 分頁取件，或有界地逐頁讀全並識別不完整結果。用 101 筆以上、同排序時間及末頁獨有分類測試，所有公開項目可達，中途失敗不報空。 |
| IR-19 · P2 · A 級 | `F/app/member/favorites/page.tsx:25–42,52–59`、`F/app/member/page.tsx:18–29`。相依 `F/components/ui/FavoriteButton.tsx:20–46`。沿用的收藏讀取把失敗當零，新增與刪除未檢查 HTTP 成功就翻轉畫面。限流時畫面和實際資料不一致。 | 查詢區分載入、空、失效與失敗。寫入須確認成功，結果不明時重讀。分別模擬 401、429、503、斷線、正常空清單和成功移除，失敗不能顯示已完成或假零筆。 |
| IR-20 · P2 · A 級 | `B/src/server.ts:43–45`、`B/src/shared/middleware/inquiry-limits.ts:21–30`。相依 `F/app/admin/login/page.tsx:20–31`、`F/middleware.ts:8–14`。管理登入以作品清單試讀，只攔 401、503，429 或 500 仍走成功導頁。實際詢價 API 會再驗權，沒有據此判定能越權讀單。 | 僅接受成功且符合契約的驗證結果。429 顯示稍後重試，服務失敗留在原頁，均不建立登入狀態。測 200、401、403、429、5xx、錯誤格式及中斷，並驗後台首頁與實際查單權限。 |

## 四項政策的落地方案

### AP-R21　會員歸屬，須在本輪先限制

**現有 schema 無法可靠證明歸屬。** `B/prisma/schema.prisma:127–152,172–184,210–238,248–269` 顯示 Inquiry 沒有會員外鍵、提交時驗證紀錄或可回溯授權。Member 的唯一信箱和目前驗證狀態、Favorite 的會員與作品關聯、Order 的詢價編號及 Outbox 的關聯識別，都無法證明當初是誰送出。`B/src/modules/member/member-auth.controller.ts:73–102` 會在登入檢查驗證狀態，這也無法補證過往訪客行為。正規化、大小寫、詢價編號和重試識別均不得當作所有權。

1. **先限制後端。** 保留 `memberProfileRouter` 的驗證與 `private, no-store`。將 `GET /api/member/inquiries` 已登入分支改為固定 `403` 與 `{"code":"INQUIRY_HISTORY_UNAVAILABLE"}`，未登入或無效憑證仍為 401。這是建議的暫停契約。不要執行任何詢價查詢或計數，不回傳 `items`、`total`、識別、狀態、時間、摘要或任何能推知筆數的欄位。直接呼叫及舊前端同樣受限。公開查單仍不查庫，授權管理 API 獨立保留。
2. **兩個入口同時停查。** `F/app/member/page.tsx:7,16,27–30,62–70` 移除 hook、筆數、單位、載入及錯誤推斷，保留中性入口。`F/app/member/inquiries/page.tsx:3–5,17–64` 移除請求、清單、摘要、空態和重試。兩頁可共用「目前暫不提供線上查閱詢價紀錄。如需確認進度，請透過站內詢價與我們聯繫。」連至 `/inquiry`，不暗示有單、沒單或已寄信。兩處皆停用後移除 `use-inquiries.ts`，清掉頁面持有的舊資料，回退不得復活查詢。
3. **改驗收。** `B/tests/member-inquiries.test.ts:12–36` 目前明確要求依信箱查詢，改成檢查固定拒絕回應和零資料存取。`F/tests/site/brand-member.mjs:20–44` 改成進入兩頁、切帳號、重整、返回頁面均無歷史請求，DOM 與頁面資料均無筆數或內容。測試有單／無單、訪客同信箱、大小寫變體、共用及轉手信箱、錯誤身分、舊端直連及管理者正常讀取。同步修訂 `docs/ARCHITECTURE.md:55`、`docs/site/review-package.md:38–41`、`inquiry-data-contract.md:11`、`inquiry-compatibility.md:13`、`inquiry-operations.md:37` 的切換與回退條件。
4. **永久方案只提案。** 核准後才評估可空 `Inquiry.memberId` 外鍵、提交驗證時間及來源、依會員和建立時間的索引。提交當下由後端驗證有效會員並在建單交易內寫入，禁止信任表單自報身分。相同識別重播不得重新綁定或跨會員轉移。將來查詢只按已驗證會員 ID 與可靠關聯、最小欄位、分頁。訪客和既有無證據資料一律留空。認領或歷史轉移另需原始證據、二次確認、授權稽核及撤銷流程，禁止信箱批次回填。本次無 schema 或 migration。

### AP-R20　備註版本，正式切換前完成遷移

| 呼叫端 | 現況及遷移工作 |
| --- | --- |
| 正式介面 | `F/app/admin/inquiries/_components/InquiryDetail.tsx:15–34,91–99` → `actions.ts:52–57` → `PUT /api/admin/inquiries/:id/status`。本機追蹤程式中唯一正式備註寫入鏈。詳情提供版本，未變更時省略備註，清空傳空字串。保留 409 提示、草稿與重新讀取。 |
| 基準舊頁及其他介接 | `930473b` 的 `InquiriesTable.tsx` 只送狀態，沒有寫備註。不能推論舊頁已無使用者或外部整合不存在。須逐一盤點外部腳本、排程、舊頁與營運工具，收集分版本合計和缺版本次數，不記內容、身分或完整路徑。 |
| 後端及實庫測試 | `B/tests/admin-inquiries.test.ts:88–123` 保留有效版本、過期與清空，改掉「省略仍成功」。`B/acceptance/inquiry.pg.ts:126–130` 改為先讀詳情版本再更新，另測缺版本拒絕。 |
| 前端測試與替身 | `F/tests/site/inquiry-chain.test.mjs:22,75` 兩處補讀版本，第二處加上更新成功斷言。`inquiry-fixture.mjs:51–55` 模擬版本遞增。`admin.mjs:65–98` 已走新版 UI，再加同版競爭及空字串。`inquiry.mjs:114–119` 是狀態操作，仍驗不覆寫備註。 |

**切換順序**　先公布契約與截止時間，遷移呼叫端，核對不含內容的計數，再於正式版本切換前強制。後端在驗證階段對欄位存在而缺版本者回既有 `400 VALIDATION_ERROR`，非法日期同樣拒絕。只改狀態且省略備註者可暫留相容，若有帶版本仍須比對。此例外不准寫備註。若外部端尚未確認，標為未完成，不能放寬正式檢查。

**原子性**　保留 `id + updatedAt` 條件更新，成功版本必須嚴格前進。可在有版本的更新中明確寫入不早於舊版加 1 毫秒的新時間，實庫驗證欄位精度、同毫秒連寫及兩連線同時清空／修改。零列且存在回 409，不存在回 404。禁止先讀後無條件寫、衝突後自動套新版本重送或回退到無版本備註契約。
### AP-R19　分級限流與來源

**拓樸與頻率**　以下依程式呼叫點與本機案例計算。正式代理跳數、入口是否可被繞過、平台清洗規則、副本數、真實尖峰及每位管理者流量均未實測。`server.ts` 未設定可信代理，現況依 Express 所見來源計數，程序重啟會遺失記憶體計數。`docs/site/inquiry-compatibility.md:22` 寫會員登入與註冊「各有」額度，但 `B/src/server.ts:36–47` 將同一實例掛兩條路徑，應按共用計數複驗。

| 路徑 | 目前可核對的頻率與成本 | 建議分級與實作 |
| --- | --- | --- |
| 瀏覽器 → 公開 API | 表單一次送出一個 POST，手動重試另一次。現為同來源每小時 5 次，且先受每 15 分鐘 100 次限制。公開 GET 也耗詢價額度。 | 限定 POST，依可信來源計數，另設全站提交速率及短時並行上限。先保留 5 次作測試基線，重試亦受保護，429 回等待資訊並保留原識別。 |
| 瀏覽器 → 登入／會員驗證 | 管理登入每次試讀作品 1 次。會員登入、註冊目前共用每 15 分鐘 10 次。會員首頁各取一次收藏與詢價，清單再取一次詢價，R21 落地後詢價請求皆為零。 | 先做來源及全站准入，再按帳號、可信來源、全體分開累計驗證失敗。帳號用伺服器去識別值，避免洩漏是否註冊。業務 400、404、409、5xx 不作登入失敗。 |
| 瀏覽器 → Next Server Action → 管理 API | `InquiriesTable.tsx:32–49` 初載、篩選、翻頁、重整、詳情各 1 次。105 筆每頁 20 筆需 6 次。一般列表→詳情→儲存→回列表共 3 GET、1 PUT。頁數縮減可能再查一次。 | 通過驗證後分配每位管理者的讀取和獨立寫入額度。成功管理操作不再先消耗 Next 出口的共用 IP 桶。保留真正的全站過載保護。 |
| 作品與活動管理 | 相依 `F/app/admin/works/page.tsx:14–16` 由 Next 初讀，`work-mapping.ts:44,67–73` 每頁 100 筆。`WorksArchive.tsx:10,317–329,358–369,390–395` 在瀏覽器逐件寫，N 件 N 次、最多 4 並行，失敗可能重讀全表。活動頁亦直連。 | 同一可信管理身分跨代轉與直連生效，批次按實際筆數計入寫入額度，失敗重讀不扣驗證次數。登入驗證與普通作品清單要能辨別。 |
| 對帳 `review=1` | 每翻一頁重新掃描符合條件的全部詢價，每批 250 筆再查事件，交易期限 10 秒，Next 請求期限 12 秒。6 頁可觸發 6 次全掃。 | 獨立低頻額度與並行閘門，先以每人 1 件、單一受控入口同時 1 件測量。進交易前拒絕超額，不占一般讀寫槽。記錄批數、時間及連線等待，不記個資。 |
| 通知工作程序 → 資料庫／寄件端 | 每 3 秒一次、每批至多 10 件，單一程序每分鐘約 20 輪，無法由此推論實際寄件量。通用處理器另跑。 | 依 AP-R22 限工作數、寄件並行、資料庫連線與逾時。保留互動請求容量，不借用 HTTP 使用者額度。 |

**可信身分是前置條件。** 現有 `B/src/shared/middleware/admin-auth.middleware.ts:8–17` 僅證明共用管理權限，無法識別個別管理者。不得用相同憑證的雜湊、Next 出口、瀏覽器自填識別或任意轉送標頭充當個人。先確認現有受控入口是否可核驗具名管理身分，若有則限制後端只接受可信來源的可驗證身分，驗證效期與受眾。若無則提出具名登入方案，僅能暫留共用保護，不宣稱達標。

**執行與驗收**　畫出實際入口至 Next／Express 的每一跳，確認受控代理剝除外來轉送欄位、重建來源且後端不可繞過。只信任已確認的代理位址與鏈路。無法確認時用直連來源作保守暫護並標未驗。多副本優先利用既有可共用的受控入口，沒有該能力則先維持單一計數入口或阻擋正式切換。不得新增 Redis、付費服務或擅改 schema。用合成流量核對兩個帳號共用出口、不同來源、重啟及跨副本，觀察 429、等待時間、對帳排隊、一般請求延遲與拒絕率，再定正式額度。現有 100／10／5 只代表實作基線。

### AP-R22　有界優雅停機與重啟對帳

1. 讓程序持有停止旗標、正在執行的輪詢與每筆認領／寄件／回寫的 Promise。改為前輪結束再排下一輪，或使用有上限的工作池。通用 Outbox 同步受停止旗標控制，保留其獨立事件契約。
2. 首次收到 SIGTERM 或 SIGINT 即切為停止接單，停止 HTTP 新連線與兩個計時器。每批開始、取下一件及認領前再檢查。訊號前已送出的認領查詢也列入等待，若稍後才取得認領且能證明從未呼叫寄件，條件式安全釋回或交班。不得整批修改狀態。重複訊號不重設期限。
3. 已開始的寄件要等待結果與條件回寫。明確接受才記 `processed`，明確拒收依既有上限處理。網路、逾時及不一致回應保留 `unknown`。寫不回則保留 `inquiry_sending`，由重啟後逾時對帳接手。沒有可靠取消證據時，即使本機中斷等待，也不能當成未投遞。
4. 總期限取平台終止期限扣掉安全餘裕。寄件上限加回寫及關閉預算須小於總期限，認領失效時間應涵蓋有效在途作業。先確認 SDK 可用的實際逾時與取消能力，量測慢件、資料庫尾端延遲和平台期限後定值。現行 5 分鐘是認領過期值，不能拿來假設平台會等 5 分鐘。HTTP、背景工作及收尾都要受總期限約束，排空後再斷開資料庫。
5. 重啟時核對在途與過期認領，只領合法排隊且未超限的分封事件。過期、未知、缺漏、重複或舊合併事件須保留證據交班，不得一律標失敗或重新排隊。日誌只留時間、階段、筆數和分類。

**驗收腳本設計，尚未演練。** 核准隔離 PG 後以兩個子程序、本機收件器和可控制的等待點逐案執行。每案先記初始狀態與模擬收件數，注入訊號，記最後認領、退出時間及回寫結果，再重啟兩輪對帳，核對每封新增呼叫數。不得連真實寄件端。

| 注入點 | 應觀察到的結果 |
| --- | --- |
| 取完批次、認領前及第一封寄件中 | 訊號後無新認領。未領件留在佇列，已呼叫的只有原本那封。 |
| 服務商接受後、結果寫回前 | 期限內可寫回則完成，重啟後不再投遞。 |
| 明確單側拒收、另一封成功 | 只讓被拒者依上限重試，成功者不受影響。 |
| 連線無回應、回寫失敗、已過期工作恢復 | 有界退出，狀態為未知或待逾時對帳，重啟後不得盲寄。另依 IR-08 確認過期者不開始新投遞。 |
| 重複訊號、HTTP 長連線、兩程序競爭、程序被強制終止 | 原期限不延長，正常停機等待已知任務。強制終止後仍可按持久狀態核對，健康程序不接管另一路仍有效的認領。 |

## 80 檔逐模組覆核索引

序號取自 `git diff --name-only 930473b..5550b31`，每檔歸入一組。表內名稱省略共同目錄及副檔名。上列缺陷以外，以下項目未發現其他可確認的問題。

| 序號／檔數 | 逐檔範圍 | 核對結果與限制 |
| --- | --- | --- |
| 01–03、18–21／7 | `acceptance/{inquiry.pg,pg.config,tsconfig}`、`tests/{admin-inquiries,inquiry-limits,member-inquiries}`、`vitest.config` | 實庫套件獨立選取，含核准旗標、回環端點、角色與空庫檢查、第二連線讀回及郵件替身。一般測試不載入它。未執行實庫，現有會員和備註預期需改。 |
| 04–05、12、15／4 | `admin-inquiries.controller`、`inquiry-reconciliation`、`server`、`inquiry-limits` | 管理路由先驗權、摘要與詳情分開，人工狀態不寫回覆時間。一般頁與對帳頁均在單次可重複讀快照取總數及資料，時間同值以 ID 排序。對帳從詢價找零事件，跨頁不凍結。見 IR-02、06、07、09、14、20。 |
| 06–09／4 | `inquiry.controller`、`inquiry.events`、`inquiry.repository`、`inquiry.service` | 公開 GET 不查資料。新單與兩事件同交易，數量不合拋錯回滾。先前建單成功時同鍵同值回原識別，異值 409，狀態及備註不影響比對。未帶識別的舊請求無防重。見 IR-04、15。 |
| 10、13–14、17／4 | `inquiry.subscribers`、`db/prisma`、`email.service`、`outbox-processor` | 通用輪詢排除詢價，新事件 payload 只有版本。依事件、狀態與重試次數認領，明確拒收最多三次，不明結果不自動重送。信件文字跳脫、應用錯誤分類與撤除回覆時限已核對。舊已處理只代表合併結果。見 IR-07–09。 |
| 11、16、38–42／7 | `member-profile.controller`、`member-auth.middleware`、會員 `favorites/page`、`inquiries/page`、`layout`、`page`、`use-inquiries` | 驗證憑證欄位、拒絕未登入、不快取、換帳號取消請求、新舊新單狀態及錯誤與零筆分流。詢價沒有選管理備註、通知或獨立聯絡欄位，文字仍可能有個資。見 IR-01、03、19。 |
| 22–23、31–33、43、48、57／8 | `about` 與 `contact` 各頁及 CSS、`globals.css`、首頁、`InnerNav`、`zh.json` | 關於與聯絡頁本身未發現新增虛構聯絡、年資、獎項或照片。核對站內連結、共用按鈕層次與窄版樣式。YY 與開場保留。首頁工藝及素材另見 IR-10、11。 |
| 24–30／7 | `InquiriesTable`、`InquiryDetail`、`actions`、`inquiries.css`、`model`、管理詢價頁、管理 layout | 清單舊請求不覆蓋新頁、空態和錯誤分開、頁碼收斂、停用重複儲存、回應欄位檢查及失權撤下詳情。新舊 API 須協調切換，不能假設任意版本相容。見 IR-02、06、14。 |
| 34–37、54／5 | `InquiryForm`、`attempt`、`inquiry.css`、詢價頁、`lib/api` | 必填、文字去空白、後端信箱提示、送出鎖、15 秒逾時、429、503、成功焦點、單分頁 30 分鐘重試識別。未保存表單個資，儲存不可用時僅本頁保護。見 IR-04、05、13。 |
| 44–47、49–53、55–56／11 | `gallery.css`、詳情頁、`work-detail.css`、型錄頁、`WorkGallery`、`WorkHeroImage`、`WorkHeroVideo`、`WorkThumbnail`、`WorksGallery`、`standInImages`、`workOffer` | 交叉核對後端 Decimal 轉數字、幣別及供應狀態、客製預選、滿版對話框、2.5 倍放大、平移邊界、橫滑與直捲、Esc、畫面解鎖、切圖重置、影片主動載入及失敗回照片。見 IR-10–12、16–18。 |
| 58–63、66–67、70–72／11 | `gallery.browser`、`inquiry-a11y.test`、`site/{README,admin,brand-member,gallery,inquiry,next-local,regression,run}`、`work-presentation.test` | 核對操作定位、鍵盤、觸控、斷線、窄版、品牌、失權與清理範圍。隔離副本略過正式登入中介層，會員由攔截回應模擬。圖廊測缺影片回退，不證明成功播放、實拍授權或真機效能。 |
| 64–65、68–69／4 | `inquiry-chain.test`、`inquiry-fixture`、`notification.test`、`reconciliation.test` | 核對主鍵衝突、事件回滾、分封、結果不明、回寫失敗及 260 筆跨批對帳。替身序列化交易、事件依插入順序取出，無法證明 PG 鎖、實際排序或跨程序一致性。 |
| 73–80／8 | `ARCHITECTURE`、`brand-confirmation`、`inquiry-compatibility`、`inquiry-data-contract`、`inquiry-operations`、`inquiry-pg-acceptance`、`review-package`、`work-media-inventory` | 核對相容與回退、人工交班、素材清單及未驗項。舊信箱歸屬及選填版本描述只可作現況紀錄。新方案切換及回退均不得恢復不安全查詢與無版本備註。 |

**資源及回歸觀察。** 圖廊縮圖有延遲載入，影片只有使用者選擇後才掛載，播放失敗計時器會清除。縮圖與主圖共用原始網址，`WorkThumbnail.tsx:4–7` 亦未指定延遲載入。實際請求量受瀏覽器快取、視窗與上傳尺寸影響，沒有量測證據可判定已超標。後續以核准素材測冷快取位元組、解碼記憶體、連續換圖、旋轉裝置、慢網及長型錄，確認同一資源未不必要重取。新管理摘要不再提供舊整列，公開查單維持關閉，舊合併通知不可當兩封都送達。

## 遠端送審前的資料檢查

**在本次差異未發現應撤回的實際秘密、可識別真實客戶的個資或客戶紀錄。** 本機檢查 80 個最終異動檔的增刪行，另對 40 筆提交涉及的 87 個歷史路徑檢查新增行，包含後來改副檔名的 7 份測試腳本。只記錄命中位置與類別，未開啟環境設定檔、取用實際憑證或複製敏感值。

- 核對私密材料格式、常見憑證特徵、內嵌連線資訊、長字串、信箱、電話、識別及聯絡資料。未見資料匯出、真實訂單附件、環境檔或新二進位素材。程式中的設定名稱、動態驗證欄位、測試時生成的合成身分、提交雜湊及素材檔名，不等於實際憑證。
- 新增聯絡字串集中在示例及測試。`F/tests/inquiry-a11y.test.ts:40,76,84,157` 另有同一個非保留網域的短測試地址，僅用於攔截請求與斷言，沒有證據屬真實客戶。建議例行換成保留測試網域。刪除側存在舊聯絡資料與寄件預設值，未核准真實性，分享原始補丁時仍須注意刪除行可見，勿把它們當作官方聯絡資訊。
- 此為限定範圍的靜態檢查，不能證明整個倉庫歷史、外層日誌或正式資料均無敏感內容。沒有把本機截圖、收件清單或測試快取放入提交。IR-01、03 是執行期資料可見性問題，與差異中是否附帶真實資料分開判定。

**尚未結案**　先完成三項 P0 並獨立複查。AP-R19 缺正式代理及具名身分證據，AP-R20 缺外部端遷移確認，AP-R22 缺實測期限與停機演練。AP-R10 仍待董事長核准隔離 PG，須補並行、回滾、重啟、對帳容量與版本衝突證據。另待品牌及媒體授權、收件責任、外層遮罩和回退演練。倉庫可見性、CI 觸發及自動部署風險尚未對外核實。本段不授權遠端送審、PR、合併或部署。

## 結案狀態（第 6 輪 C5）

WO-SITE-AUTOPILOT-06 任務一 · 2026-12-18 · 受測 HEAD `90ee2f1`（本輪只新增三個測試 commit，未改正式程式）· 非原作者複核

上文為第 5 輪 A 段審查原文，保留不改。本段只依**現有可重跑的證據**判定，沒有證據的 commit 不判 PASS。正式上線仍 **HOLD**。

**判定用語。** PASS（實庫）＝本機隔離 PostgreSQL 18.7 一次性庫實測。PASS（替身）＝實際路由或頁面配 Prisma 替身、jsdom、隔離 Next＋Edge、本機收件器。BLOCKED＝已實作，但驗收條件需要的環境或裁定尚未具備。DEFERRED＝不屬程式修補，等董事長或另案。

**證據檔**（本機 `.hub/round-6-checks/`，已排除於版控）：

| 代號 | 檔案 | 內容 |
| --- | --- | --- |
| PG6 | `ir09-pg.log` | `run-pg.mjs` 實庫驗收（受測 `7ec5d8a`，之後僅測試檔變更），23 行 PASS，一次性庫與角色清除已核對，EXIT 0 |
| BE6 | `backend-vitest.log` | 後端 Vitest 18／18（Prisma generate 用不連線的假位址設定，未載入 dotenv） |
| FE6 | `frontend-unit.log` | 前端 Node 測試 132／132（含修補後縮圖 3／3）；typecheck、lint 通過 |
| BR6 | `browser-ir11-19.log`、`browser-p0.log`、`browser-rest.log` | 隔離 Next＋Edge 11 組套件全通過 |
| L13 | `ir13-backend-limit.log` | 同設定 `express.json` 邊界：102,400 位元組 200、102,403 位元組 413 |
| M1 | `m1-schema-ddl.sql` | 由現行 `schema.prisma` 以空庫 diff 產生的 DDL，供漂移比對 |

### 逐項狀態

| IR | 狀態 | commit | 證據 | 實庫／替身與殘留限制 |
| --- | --- | --- | --- | --- |
| IR-01 | **PASS（實庫＋替身）** | `fcb9cea` | PG6「會員歷史 403」；BE6 `member-inquiries`；BR6 `brand-member` 會員首頁與清單 0 次歷史請求 | 永久歸屬方案（`Inquiry.memberId`）依 AP-R21 另案，需 schema 核准 |
| IR-02 | **PASS（實庫＋替身）** | `eabb054`、`8734230`、`a29a096` | PG6「同版備註更新 200／409」；BE6 `admin-inquiries`；BR6 `admin` | 外部呼叫端盤點（AP-R20）仍待營運確認 |
| IR-03 | **PASS（替身）** | `af12ec4`、`0bb3c7e` | BE6 收藏限定 `published`；BR6 `work-visibility` 下架後收藏數 3→2、型錄與詳情排除 | 收藏的 published 過濾未在實庫單獨重演 |
| IR-04 | **PASS（實庫）** | `b77cb64` | PG6「實際 advisory 與 transactionid 等鎖；下架後同鍵 201、異內容 409、新單 404」 | 跨程序並行建單未測 |
| IR-05 | **PASS（替身）** | `2f461a2` | BR6 `inquiry-detached` | 前端行為，無實庫需求 |
| IR-06 | **BLOCKED** | `9b1edc1` | BE6 單程序分級計數；PG6 第 6 次詢價 429、管理第 11 次驗證 429、對帳槽占用時拒絕第二筆 | 正式定額、可信代理、具名管理者、多程序未裁定或未驗 |
| IR-07 | **BLOCKED** | `4e87359` | BE6 `shutdown.test.ts` 3 項（可控時鐘） | 真 POSIX 訊號、HTTP 長連線、平台強殺與總期限未定值、未演練 |
| IR-08 | **BLOCKED** | `77a64a1` | PG6「認領後讀單暫停並逾期：恢復後 0 次投遞，STALE_CLAIM」「第三程序將過期認領轉 unknown」 | 300 秒臨界、呼叫後持有權移轉、硬終止、PG 重啟未驗 |
| IR-09 | **PASS（實庫）** | `6c9ff8d`、`77a64a1`、`7ec5d8a` | PG6 9 行：已接受加原錯 topic／同 topic 重複 0 次；乾淨正例 1 次；跨批次 11 筆隔離、合法側 1 次；unknown／failed／inquiry_sending 加排隊異常側 0、合法側 1；legacy 混合兩側 0；讀單暫停再插重複 0 次 | 寄件端為子程序內替身；永久唯一約束另案（需 schema） |
| IR-10 | **PASS（頁面，替身）**；素材授權 **DEFERRED** | `d210e0a` | BR6 `media-approval` 首頁、型錄、收藏、詳情、分享不請求待查素材 | 逐件授權、款號與實拍等董事長提供；直接網址撤回依清冊 |
| IR-11 | **PASS（替身）** | `fccbaed` | BR6 `brand-member` 首頁工藝區為「台灣金工／手工珠寶／客製詢價」、型錄 description 已改 | 具體說法須等[確認單](brand-confirmation.md)逐件核准 |
| IR-12 | **PASS（替身）** | `f47d197` | BR6 `work-detail` 429、503、清單信封、無效 JSON、featured、search 顯示暫時錯誤且標題一致；真 404 走 not found；有效作品正常 | 無 |
| IR-13 | **PASS（替身）** | `20fe650` | FE6 `inquiry-a11y` 多位元邊界、413 保留草稿、縮短可送；L13 後端同上限；`application.ts` 的 `inquiryError` 原樣保留 413 | 503／回應遺失沿用原識別由既有測試覆蓋 |
| IR-14 | **PASS（替身）** | `bcb8d51`、`41b6b07` | FE6 `inquiry-chain` 零項、多項、舊空值、順序與異內容 409；管理摘要不含品項 | `bcb8d51` 單獨無法編譯（缺 `inquiry-products.ts`，於 fixup 補上），送審前須 autosquash |
| IR-15 | **PASS（替身）** | `ae43ed1` | FE6 `inquiry-chain` true／false／省略可重播，字串、物件、數字、null 皆 400 | 無 |
| IR-16 | **PASS（替身）** | `708c1f2` | BR6 `gallery` 4 寬度：縮圖方向鍵同步焦點、放大後方向鍵平移不換圖、單張邊界不再移動、Esc 焦點復原 | 直幅圖邊界及多張圖平移到邊緣未個別驗；實機觸控與報讀器未驗 |
| IR-17 | **PASS（修補後，替身）** | `52255ec`、`76acf4e` | FE6 縮圖 3／3：概念圖排除、封面壞換次圖、全壞缺圖、換作品重置、接管前失敗；BR6 `regression` | 複核發現 IR-10 後此測試 2／2 失敗（合成網址未登錄核准），本輪只修測試，正式程式未改 |
| IR-18 | **PASS（替身）** | `2c74d3e` | FE6 `catalogue` 101 筆同時間、末頁獨有分類、中途失敗與重複拒收；型錄頁失敗顯示「作品暫時無法載入」而非空態 | 上限 20 頁×100 筆，超過即顯示暫時錯誤；正式存量未查 |
| IR-19 | **PASS（替身）** | `661cd02` | BR6 `favorites` 401、429、503、斷線不顯示假零筆；刪除 429 保留並重讀，200 後才顯示空 | 無 |
| IR-20 | **PASS（實庫後端＋替身）** | `40bca75`、`b146038` | BR6 `admin-login`；PG6「Edge 實測後台未登入、錯誤憑證、登入查單與登出」 | 無 |

**三項 P0 回歸確認。** 第 5 輪後對 `member-profile.controller.ts`、`admin-inquiries.controller.ts`、會員頁的異動只有 IR-06／07 的 `trackHttp`、限流包裝。現行程式仍為：會員歷史固定 403 不查庫、前端無 `/api/member/inquiries` 請求；備註缺版本 400、條件更新 409／404；收藏讀取與新增限定 `status: "published"`。BE6、BR6、PG6 均通過，未見回歸。

## AP-R23　M1 漂移清單

比對 `apps/backend/prisma/migrations/20260428093949_init/migration.sql`（SHA-256 `cb689ee8…9c23`，唯一的 migration）與現行 `apps/backend/prisma/schema.prisma`（SHA-256 `cdeb6154…2dc0`）以空庫 diff 產生的 DDL（M1 檔）。**只盤點文件，未建立或修改 migration、未改 schema、未連任何非一次性庫。** 正式庫實際結構未知，可能由 `db push` 或手動 DDL 建成，須 M4 唯讀基線核對後才能定補正方案。

### 表

| 表 | init migration | schema | 差異 |
| --- | --- | --- | --- |
| `works`、`work_images`、`categories`、`campaigns`、`members`、`favorites` | 無 | 有 | **缺 6 表**。作品、圖庫、分類、活動、會員、收藏全部無法從 migration 重建 |
| `snapshot_metadata`、`product_public_views` | 有 | 無 | **多 2 表**，schema 已無對應 model，含 1 外鍵、2 索引 |
| `products` | 有 | 有 | 欄位大幅不同，見下 |
| `inquiries` | 有 | 有 | 缺 10 欄、1 欄定義不同、狀態列舉不同，見下 |
| `orders`、`snapshot_sequences`、`outbox_events` | 有 | 有 | 欄位、預設值、索引一致 |

### 欄位

| 表 | migration 有、schema 無 | schema 有、migration 無 | 兩邊都有但定義不同 |
| --- | --- | --- | --- |
| `products` | `slug`、`material`、`technique`、`dimensions`、`images`、`isPublished`、`sortOrder` | `priceMin`、`priceMax`、`imageUrl`、`isAvailable` | `priceType` 列舉值不同（見列舉） |
| `inquiries` | — | `lineId`、`whatsapp`、`country`、`inquiryType`、`workId`、`budgetRange`、`purpose`、`needsShipping`、`contactPreference`、`adminNote` | `products`：migration `JSONB NOT NULL DEFAULT '[]'`，schema 可空無預設；`status` 預設 `pending`→`new` |

### 列舉

| 型別 | init migration | schema |
| --- | --- | --- |
| `PriceType` | `fixed`、`inquiry`、`hidden` | `fixed`、`range`、`inquiry`（多 `range`，少 `hidden`；PG 移除列舉值須重建型別） |
| `InquiryStatus` | `pending`、`replied`、`closed` | `new`、`pending`、`replied`、`contacted`、`negotiating`、`completed`、`closed` |
| `WorkPriceType`、`WorkStatus`、`InquiryType` | 無 | 有 |
| `OrderStatus` | 一致 | 一致 |

### 索引與約束

| 類別 | migration 有、schema 無 | schema 有、migration 無 |
| --- | --- | --- |
| 唯一索引 | `products_slug_key` | `works_slug_key`、`categories_slugZh_key`、`categories_slugEn_key`、`members_email_key`、`favorites_memberId_workId_key` |
| 一般索引 | `products_category_idx`、`products_isPublished_sortOrder_idx`、`snapshot_metadata_aggregateType_market_generatedAt_idx`、`product_public_views_productId_market_snapshotSeq_idx` | `works_categoryId_idx`、`works_status_sortOrder_idx`、`works_isFeatured_idx`、`work_images_workId_sortOrder_idx`、`inquiries_inquiryType_idx` |
| 外鍵 | `product_public_views_snapshotSeq_fkey`（RESTRICT／CASCADE） | `favorites_memberId_fkey`、`favorites_workId_fkey`（皆 ON DELETE CASCADE） |
| 主鍵 | 兩邊共有表的主鍵一致 | 新表主鍵隨表缺漏 |

**兩邊都沒有、不算漂移但 M2 須知。** `work_images.workId`、`inquiries.workId`、`orders.inquiryId` 在 schema 與 migration 都沒有外鍵。`outbox_events` 沒有「同詢價同目的」唯一約束，IR-09 以程式隔離補位，永久約束另案。

**對 M2 的意義。** 向前補正不只是「補建 6 表」：`products` 欄位互斥、`PriceType` 需移除列舉值、`inquiries.products` 由非空改可空、兩張舊表要決定保留或停用，皆可能對既有資料造成破壞性變更，須以原 migration 實際重建結果為起點，在隔離環境做 M3 雙路驗收，再經董事長核准。展示庫沿用現行 schema 的暫存 DDL 屬「測試建庫方式」，不代表漂移已修。
