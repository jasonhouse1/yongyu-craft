# 永裕工藝發布前風險盤點與主審準備

WO-SITE-AUTOPILOT-07.5｜2026-12-19｜`hub/site-autopilot`｜程式基準 `5a98a3c25a7ecea8e8612a2fd95e2a431f74cd22`

**提請主審維持發布 HOLD。** 第 7 輪階段驗收已結案。WR-01～04 延續 P1，修補與核銷取決於另案授權和複驗。WEB-GPT 獨立主審仍以 `758e4cb` 為 R0，尚待結案。本文件為從 `5a98a3c` 取證的補充材料。下列 `B/` 代表 `apps/backend/`，`F/` 代表 `apps/frontend/`，行號均以凍結版為準。核准範圍見 [12/19 14:05 裁定](../../.hub/gpt-r10-ruling.md)及 [R0 問題清單](../../.hub/gpt-r7-ruling.md)。

## Q75-01　第 7 輪凍結與交付清冊

本機 `git log` 與 `git diff --stat` 核對 `9c79418..5a98a3c` 為 14 個提交、38 檔，增加 996 行、減少 513 行，與 WEB-GPT 裁定相符。區間內的 38 檔包含前端 28 檔、後端驗收 3 檔與交付紀錄 7 檔。Prisma schema、migration SQL、後端 `src/`、CI、前端 `public/` 及圖片影音檔均無改動。

| 交付 | 提交與原始碼位置 | 風險／驗收依據 |
| --- | --- | --- |
| 首繪品牌與開場 | `ddffeeb`。`F/app/page.tsx:14–40`、`F/components/hero/RingHero.tsx`、`ring-hero.css`、`CraftSection.tsx`、`F/app/globals.css` | 低，已結案。首繪品牌與作品入口可讀，開場依原方向回歸。 |
| 型錄、卡片及詳情 | `8961b88`。`F/app/works/page.tsx:35–66`、`F/components/works/WorksGallery.tsx:8–24`、`catalogue.css`、`F/app/works/[category]/[id]/page.tsx:62–79` 與 `gallery.css`、`work-detail.css` | 低，已結案。抽查分類與作品卡，圖廊與詢價入口依回歸證據。素材權限仍見 WR-01。 |
| 導覽與必要可及性 | `ec899be`、`7034580`、`50c455a`。`F/components/ui/InnerNav.tsx`、`site-nav.css`、`Footer.tsx`、`PageTransition.tsx`、`CampaignBanner.tsx`、`FavoriteButton.tsx`，以及 `F/app/layout.tsx`、`member/layout.tsx`、`about/`、`contact/` | 低，已結案。320／390／430 手機寬度的首繪、hydrate、第 3 秒及完成態位移 0.00px，觀測 CLS 0。原生 `details/summary` 可無 JS 展開，有 JS 可 Enter 開、Esc 關與返回焦點。 |
| 詢價文案與手機版位 | `d5447ad`、`c0d64a0`、`165b6f7`。`F/app/inquiry/page.tsx`、`inquiry.css`、`_components/InquiryForm.tsx`、`F/messages/zh.json` | 低，已結案。補回以電子郵件回覆及送出不成立訂單的說明，驗證、送出結果與重試契約依結案回歸。 |
| 實庫驗收可靠性 | `18af055`、`12967ed`、`51b8147`。`B/acceptance/inquiry.pg.ts`、`run-pg.mjs`、`rebuild-migrations.mjs` | 低，已結案。長案例上限 300 秒、MG-06 外層 420 秒。非作者兩次完整套件 175.2／172.4 秒，各 24 項 PASS，平均 173.8 秒。期限屬測試執行器。 |
| 設計與非作者交付紀錄 | `3ff62fb`、`93217be`、`5a98a3c`。`F/DESIGN.md`、`docs/site/round-7-impl.md`、`docs/site/round-7-impl-score/`、`.hub/test-reliability-01/report.md` | 低，已結案。八項 8/8。前端總編 88／100、設計評論官 89／100，品牌真實性與必要可及性依本輪受驗範圍通過。 |

評分對應 `c0d64a0`，最後的詢價回歸與可靠性紀錄取自 `51b8147`，`5a98a3c` 彙整交付。日後複驗先重啟展示服務，再核對程式版本及畫面配置後取證，四個量測時點使用同一配置。凍結後的其他修補另立變更，附新 SHA 與回歸範圍交主審。[非作者複驗](round-7-impl-score/claude-verify.md)、[前端總編](round-7-impl-score/editor-r1.md)、[設計評論官](round-7-impl-score/critic-r1.md)、[可靠性紀錄](../../.hub/test-reliability-01/report.md)

## Q75-02　WR-01 素材公開邊界

**P1｜已確認程式路徑。** 作品 `published`、素材核准、素材是否可匿名下載是三個獨立條件。前端作品圖片及影片核准清單目前為空，限制前端顯示。API 仍帶入原始欄位，已知網址的檔案讀取也有獨立路徑。實際對外資產、既有 CDN 與第三方快取需在獲准環境核對。

| 路徑 | 原始碼位置 | 目前邊界與風險 |
| --- | --- | --- |
| 公開列表、精選、詳情 | `B/src/application.ts:65`、`B/src/modules/work/work.controller.ts:23–40,67–99`、`work.repository.ts:18–59,89–93` | 查詢已發布作品，快照直接投影 `coverImage`、`images`、`videoUrl`。詳情以 ID／slug 查找。作品發布即可能使未核准來源出現在 JSON。 |
| 搜尋及相關作品 | `B/src/modules/work/work.controller.ts:43–64,87–99` | 兩支查詢各自選取原始 `coverImage`，須同時納入公開輸出規則。 |
| 首頁、型錄及分享 | `F/lib/api.ts:55–92`、`F/app/page.tsx:19–35`、`F/app/works/page.tsx:61`、`F/components/works/WorksGallery.tsx:8–13`、`WorkThumbnail.tsx:1–19`、`F/lib/standInImages.ts:4–42`、`approvedWorkMedia.ts:1–5`、`workMetadata.ts:33–50` | 列表把整個作品傳給 client 縮圖元件，原始素材欄位可進入 HTML 內嵌資料或 RSC 回應。顯示時依作品核准清單去重、過濾概念圖。詳情分享 metadata 目前保留文字。 |
| 會員收藏 | `B/src/modules/member/member-profile.controller.ts:9–12,98–116,121–148`、`F/lib/member-favorites.ts:29–40`、`F/app/member/favorites/page.tsx:56` | 登入後只讀本人已發布收藏，回傳封面與圖組，未選影片。畫面使用相同縮圖規則。下架後收藏紀錄可留存，收藏讀取隱藏該作品，素材 URL 仍須由檔案層撤銷。 |
| 專案靜態檔 | `F/public/images/works/`、`F/public/videos/lumiere-hero.mp4`、`F/Dockerfile:33–48`、`F/tests/media.browser.ts:49` | Next `public/` 隨執行映像提供直接下載。四種概念圖及 Lumière 目錄內各角度、去背及處理中間檔，均須逐檔查授權及發布必要性。現有瀏覽器測試直接取用其中一張靜態圖。 |
| 上傳後直讀 | `F/app/api/upload/route.ts:1–8`、`F/lib/server/media/service.ts:103–121,129–166`、`F/app/media/[filename]/route.ts:3–12`、`F/lib/server/media/storage.ts:109–128` | 上傳有管理權限檢查並回傳 `/media/<filename>`。GET／HEAD 依名稱與儲存檔案查找，未查作品狀態、檔案核准或會員權限。UUID 只做識別。草稿、尚未附掛、撤回後的檔案若仍可由儲存讀取，持有網址即可取得。 |
| 影片與外部網址 | `B/src/modules/work/work.repository.ts:89–93`、`F/lib/standInImages.ts:40–42`、`F/app/works/[category]/[id]/page.tsx:62–79`、`F/components/ui/WorkGallery.tsx:88–104`、`WorkHeroVideo.tsx:30` | 詳情只有核准影片且有可用照片時提供播放器。原始影片網址仍進 API。`public/` 影片可直接讀。外部來源若已公開，本站停止回傳網址後仍由來源方控制可讀性。 |
| 快取、預取與撤回 | `B/src/modules/work/work.controller.ts:9–13`、`B/src/modules/member/member-profile.controller.ts:9–12`、`F/lib/api.ts:55–92`、`F/app/media/[filename]/route.ts:4`、`F/lib/server/media/service.ts:162–165`、`F/next.config.ts:4–8` | API `no-store`，收藏另加 `private`，前端查詢也請求 `no-store`。素材成功回應仍為 `public, max-age=31536000, immutable`。需核對瀏覽器、Next 路由預取／RSC、影像代理與外層 CDN 的快取，並處理既有副本。 |

**修補提案。** 由後台素材上傳流程保存檔案識別與核准紀錄，記錄作品、媒體類型、實際版本或內容雜湊、核准人、授權範圍及撤回時間。公開條件為已發布作品、已核准版本、核准關聯仍有效。資料模型與跨前後端查核方式先審。所有公開與會員作品出口共用明確的公開 DTO，巢狀影像也只選核准欄位。對現有前端必填 `coverImage: string` 的讀取器，可先保留空字串、`images: []` 及省略 `videoUrl`，保留作品卡與文字分享的無圖體驗。需同時縮減傳往 client 的縮圖資料。管理預覽走已驗權且 `private, no-store` 的獨立入口。

草稿、未關聯及待審素材保存在非公開儲存區。公開 GET／HEAD 依有效核准查驗後供檔，圖片預覽及影片 poster、Range、轉址與衍生檔均套用同一規則。逐檔清理發布映像中的未核准舊素材，外部來源需證明授權與撤回控制後才納管。可撤回素材預設 `no-store`，若確有 CDN 快取需求，另核最長可接受殘留時間及清除方式。已設一年快取的舊 URL 要先停原站交付並清代理與 CDN，對已下載或仍在瀏覽器有效期內的副本列殘留風險。替換時以新識別重新核准，保留舊 URL 撤回紀錄，共用素材按所有有效關聯決定是否仍允許原檔下載。

**驗收條件。** 逐件使用合成圖片和影片測試「未附掛、草稿、已發布但素材待審、已核准、替換、下架、撤回、同檔兩個核准關聯」。直接核對列表、精選、搜尋、ID／slug、相關作品及登入後收藏的 JSON，並查 HTML、RSC、無 JS 文件、分享標籤與預取回應，未核准 URL 與巢狀欄位出現次數為 0。從匿名與會員測 GET、HEAD、影片 Range、靜態舊 URL、衍生網址及來源直連，無授權檔不得取得內容或有效轉址。預熱瀏覽器與代理快取後撤回，驗證核准的殘留期限與清除結果。核准素材仍可展示，管理預覽可用，收藏新增、下架隱藏與取消維持契約。新發布包須有逐檔清冊與核准證據。

## Q75-03　WR-02 正式限流接線

**P1｜已確認。** `B/Dockerfile:47` 與 `B/package.json:9` 進入 `B/src/server.ts:10–15`。`createApplication` 接受可選 `policy`，啟動入口目前只傳環境模式、前端 URL 與停止旗標。`B/src/application.ts:39–54` 在 CORS 與 JSON 解析後，依 `!isDev` 啟用限流。正式 `NODE_ENV=production` 且缺 policy 時，仍有來源一般 API 每 15 分鐘 100 次、會員入口及驗證失敗來源每 15 分鐘 10 次、詢價來源每小時 5 次。管理讀寫與對帳計數集合為空，對帳／提交並行上限、跨來源提交總量、各類別驗證失敗總量、登入帳號額度未生效。直接連線 IP 有正規化，未配置可信代理。非 production 模式傳 `enabled=false`，可略過現有計數與並行拒絕。見 `B/src/shared/middleware/inquiry-limits.ts:27–41,43–83,90–121`。

測試自行掛 Express 路由／計數實例，注入 `createInquiryLimits(policy)` 或測試時鐘。`B/tests/inquiry-limits.test.ts:12–25,66–114` 與 `B/acceptance/inquiry.pg.ts:465–515,521–565` 證明指定的測試配置可拒絕，包含對帳並行及管理操作分級。正式入口解析、傳遞和代理行為仍待驗。`B/src/modules/admin/admin-inquiries.controller.ts:42–70,74,94` 區分對帳與一般管理讀寫，`B/src/modules/inquiry/inquiry.controller.ts:34–67` 持有提交槽直到完成。`F/app/admin/inquiries/actions.ts:13–18` 已區分 429。

**修補提案。** 在共用正式啟動配置中核對明確的執行模式。正式入口在 listen／輪詢前解析一份完整、版控可追溯的限流政策，逐一驗證 `ADMIN_READ`、`ADMIN_WRITE`、`REVIEW_RATE`、`submitTotal`、`authTotal`、`loginAccount` 的 `max`／`windowMs` 與 `reviewParallel`／`submitParallel` 為合理範圍內正整數。缺項、錯型、溢位或生產執行模式不符時固定碼 `LIMIT_POLICY_INVALID` 並非零退出。以同一份物件傳給 `createApplication`，保留基線阻擋及驗權順序。沿用回應 429、`Retry-After`、`no-store`。先定受控入口、來源識別與容量，才核定正式值。測試的讀 12、寫 4、對帳 2、對帳並行 1 可當邊界測資。正式值依員工正常翻頁、作品批次、共用出口與尖峰收件量，以及 PG 連線池、每種查詢維持的資源預算核定。[IR-06 契約](s-level-contracts.md)

正式同等環境先核實瀏覽器、入口代理、Next 轉送與 Express 的完整拓撲。單一 Next 出口可能將多位管理者合併進外層來源桶。須確認直連受阻、入口清洗轉送來源且逐跳可驗證，具名管理身分可驗證有效期及受眾，避免互相封鎖。維持按來源與按操作保護，禁止全面信任轉送標頭。現有計數、槽和 Map 4096 項上限均為程序內狀態。先以單副本假設做容量驗收，多副本另核入口共享總量或可證明的每副本配額分割及失衡上限。拉高額度須有量測、變更紀錄與可回到前一份已驗配置的方式。

**驗收條件。** 由隔離子程序呼叫正式入口，驗缺、部分、無效設定都在接流量前失敗，完整設定可啟動且命中各自配額。逐案核對邊界前仍可用、超額 429 且資料操作增量為 0、回應提示及時間窗恢復。測管理 GET／HEAD、寫入含 409、無效對帳、OPTIONS、12 次正常翻頁、登入成功／失敗、跨來源與同帳號、同出口雙管理者、提交限額與原重試識別。占住對帳和提交交易分別驗同類第二件即時被拒，正常流量在核准負載內仍可用。成功、例外、逾時及用戶端提前斷線後，槽須等底層作業落定才釋放。量測 Map 飽和、代理識別和重啟／多副本效應。公開提交在 429 後用原識別重試只留下 1 單與 2 封通知事件。

## Q75-03　WR-03 有界停機與通知交班

**P1｜已確認啟動缺口，正式時限待量測。** `B/src/server.ts:16–35,54–76` 在任一期限設定出現時執行四項檢查，部分設定及不合理關係會在 listen 前被拒。全缺時仍啟動，停機只能等待 HTTP、背景工作與資料庫關閉，缺硬期限。有限版 `B/src/shared/shutdown.ts:22–82` 有單調時鐘、原始截止點、關閉資源預留、超時強制關閉及非零退出。`B/src/application.ts:28–36,48–62` 在停止後拒絕新工作，`B/src/server.ts:37–52` 停止兩個輪詢器並排空已追蹤工作。另須盤點未等待的工作，例如 `B/src/modules/work/work.controller.ts:83–85` 背景更新瀏覽數，現有 `trackHttp` 只追蹤 handler 回傳的 Promise。查詢、取連線、等待鎖、關閉與業務回寫也需各自有界。

**啟動與期限契約提案。** 正式入口一律驗四項設定，缺任一、全缺、非十進位正整數、溢位或關係失效以 `SHUTDOWN_POLICY_INVALID` 非零退出。在 HTTP、就緒訊號及兩組輪詢前完成守門。以正式同等平台量出從送訊到強制終止 `P`，扣掉停止傳遞與排程安全餘裕 `M`。`G` 為 `SHUTDOWN_GRACE_MS`，`C` 為 `SHUTDOWN_CLOSE_BUDGET_MS`，`D` 為 `INQUIRY_DELIVERY_MS`，`A` 為 `INQUIRY_ACK_AND_MARGIN_MS`，`L` 為寄件認領有效期，現為 300,000 ms（`B/src/modules/inquiry/inquiry.events.ts:9`）。要求 `G ≤ P − M`、`D + A + C < G`、`D + A < L`，實際到手的租約剩餘量還要覆蓋 `D + A`。`A` 包含取連線、等鎖、條件回寫與安全餘裕。`G` 還須落在系統計時器可用範圍。先用測試值確認控制流，正式值由平台與 PG 尾端延遲及寄件量測決定。300 秒租約和 300／420 秒測試期限分屬不同用途。

第一次停止訊號立即建立單調絕對期限、標為未就緒、停止排程、拒絕新接單與關閉監聽，處理中的 HTTP、兩個輪詢器、認領和寄件底層工作均納入追蹤。截止時間扣除 `C` 前完成排空，資源關閉最多用剩餘時間，Prisma 斷線一次。程序內工作仍依業務階段上限與程序剩餘期限的較小值等待。關閉失敗或超過期限記固定分類與階段，強制關閉連線並非零退出。重複訊號沿用原期限。平台就緒檢查須驗證代理摘流與連線重用，事件迴圈遭阻塞的情況由平台強制終止與重啟對帳承接。[IR-07／08 契約](s-level-contracts.md)

| 通知情境 | 凍結版行為與位置 | 提議交班條件 |
| --- | --- | --- |
| 停止前未認領，或認領 SQL 已在途 | `B/src/modules/inquiry/inquiry-mail-claim.ts:58–71` 再查停止旗標。`inquiry.subscribers.ts:11–35` 追查晚回認領並把停止前未呼叫寄件的認領交班為 `STOP_BEFORE_SEND` | 停止後新認領與新寄件呼叫皆為 0。尚未認領留隊，在途認領回來後依持有權條件交班，無法回寫時由重啟依租約處置。 |
| 明確接受或明確拒絕 | `B/src/modules/inquiry/inquiry.subscribers.ts:37–48` 依查核結果結案。`inquiry-mail-claim.ts:13–15,94–110` 保留認領條件與租約判斷 | 有明確接受結果且條件回寫成功才記 `processed`，其語意為供應商接受。明確未投遞或拒絕才按既有三次上限排回隊或 `failed`。停機中禁止開新一輪。 |
| 等待逾時、程序被終止、回寫不確定 | `B/src/shared/email/email.service.ts:131–148` 以 race 限等待且另追蹤底層，`inquiry.subscribers.ts:38–48,64–66` 分類 `unknown` 並等 transport。`inquiry-mail-claim.ts:115–127` 把過期／無效認領隔離 | 以 `UNCONFIRMED` 等固定原因標 `unknown`，回寫未能完成時保留 `sending` 到過期後隔離。SDK 若仍在途，投遞槽保持占用到真正落定或程序退出，遲到結果不另啟回寫或再寄。重啟先掃過期／無效認領，未過期不接手，`unknown` 不自動重送。按工作室／客戶兩封各自對帳，由指定責任人核對是否接受及授權補寄。 |

**驗收條件。** 正式同入口以合成資料與本機收件器執行。完整、全缺、部分、邊界值與超過平台預算的配置逐一驗啟動行為。在可傳 POSIX 訊號的隔離程序測真 SIGTERM／SIGINT、重複訊號、無 HTTP、長 HTTP、晚回認領、讀單阻塞、第一封在途、已接受但回寫卡住、斷線卡住。以 IPC 屏障控制先後，記停止接單時點、開始認領／投遞的次數、條件回寫列數、退出碼、耗時及斷線次數。完成排空退出 0，卡住於核准期限和容許排程誤差內非零退出。另一路連線讀回，再重啟兩輪，確認在途未重送、過期隔離、遲到回寫未覆蓋新持有者。現有 `B/tests/shutdown.test.ts:3,33` 驗控制器。平台訊號、強制終止、代理摘流、滾動交班與寄件端取消語意另須正式同等環境取證。

## Q75-04　WR-04 備註版本單調性

**P1｜可由原始碼推導，實庫交錯待複驗。** `B/src/modules/admin/admin-inquiries.controller.ts:74–90,94–112` 以 `updatedAt` 作版本。帶備註（含空字串）須帶版本。帶版本的 `updateMany` 同時比對 `{id, updatedAt}`，明寫 `max(Date.now(), 舊版本 + 1ms)`。過期則 409，缺列則 404。省略版本的純狀態更新只比對 `id`，依 `B/prisma/schema.prisma:144–147` 的 Prisma `@updatedAt` 自動填時間，本路徑未以資料列既有版本作下限。現有前端通常帶版本，見 `F/app/admin/inquiries/_components/InquiryDetail.tsx:16–34`、`F/app/admin/inquiries/actions.ts:54–57`。舊呼叫契約仍容許純狀態省略版本。此分支保留備註欄位，但可能重用版本或把版本寫回較舊值。

例：原版本 `T`，兩次帶版本更新在同一時鐘毫秒可能推進到 `T+2ms`。其後純狀態更新若產生 `T+1ms` 的自動時間，版本倒退。之前持有 `T+1ms` 的表單再次符合比對，可能用舊備註覆寫較新內容。使用較慢的程序時鐘，或等行鎖的較早寫入等待較晚版本提交後才落地，也可能出現相同風險。若自動時間剛等於最新版，純狀態變更便與前一版本共用值，舊表單可能誤覆寫狀態。風險取決於真 Prisma／PG 產生與應用寫入時間的時序，不能用一輪碰巧單調的結果排除。現有 `B/tests/admin-inquiries.test.ts:89–106,121–135` 和 `B/acceptance/inquiry.pg.ts:164–176` 涵蓋兩個帶版本的更新競爭及舊式呼叫保留備註，尚需混合交錯。

**修補提案。** 保留舊式純狀態請求。所有成功更新在同一次資料庫原子寫入，以當列上次版本和資料庫當前毫秒時間的較大界線生成嚴格遞增版本，即 `max(資料庫現在的毫秒值, 當列版本 + 1ms)`。附版本時仍在同一原子條件中做比較，只改有提供的欄位。選用單一帶條件 `UPDATE`，或交易中鎖列後讀舊值再寫。使用時間精度與型別須先核對資料庫定義及 JSON 回傳的毫秒往返，避免取整或時區將比對改變。缺列 404、版本衝突 409、備註缺版本 400、空備註清空及省略備註保留均維持。純狀態舊呼叫仍是狀態欄最後提交者生效，需向主審確認此兼容取捨。改成全部強制帶版本須另核呼叫端相容性。狀態更新維持人工標記語意，通知事件零增量。

### 隔離驗收設計

以下案例待修補另案核准後執行。用同版 Prisma 客戶端、獨立 PostgreSQL 一次性庫、測試後台路由及兩條獨立連線。每案預置新合成詢價，記錄每次提交前後的版本、狀態、備註、HTTP 結果及 Outbox 增量。用回報的 SQL 等鎖狀態或測試注入屏障控制先後，時鐘使用固定注入或將合成列預置在測試程序牆鐘未來。若無法證明已進入預期交錯，該案重做取證。

| 案例 | 操作順序 | 修補後通過條件 |
| --- | --- | --- |
| V1 版本倒退與重用 | 合成列預置未來毫秒 `T`。依序用 `T` 寫備註甲、用讀回版本 `T+1` 寫備註乙。在牆鐘仍落後 `T` 時做無版本純狀態更新，再提交持有 `T` 或 `T+1` 的舊表單 | 成功寫入版本嚴格遞增，純狀態後仍是備註乙，兩份舊表單皆 409。現版靜態預期為純狀態版本可能落到 `T` 以下。 |
| V2 同毫秒與 ABA | 固定測試程序時鐘到舊版自動更新可產生的 `T+1`。用版本 `T`、`T+1` 依序成功寫兩次，再送無版本純狀態，最後提交仍持 `T+1` 的備註清空請求。另從初始 `T+1` 直接送兩筆同毫秒純狀態 | 前案舊表單 409，備註保留。後案兩次成功取得不同且遞增的版本。現版若自動時間回到 `T+1`，前案可觀測舊表單誤通過。需確認固定時鐘真的作用於 Prisma 自動欄位，或以整合測試的引擎時間控制重現。 |
| V3 兩連線競爭正反序 | 以兩連線分別讓帶版本備註先提交、舊式狀態等待後提交，再反過來讓狀態先提交、舊版本備註等待。兩組均由第三讀取點核對提交結果。另重跑同版本雙備註 | 備註先成時兩筆成功、版本連續遞增且備註保留。狀態先成時備註 409。同版本雙備註恰一筆成功、一筆 409。版本比對在鎖等待及跨程序時仍成立。 |
| V4 契約與副作用 | 帶當前版本清空備註、帶無效值、缺版本且帶備註、合法版本但不存在的 ID、純狀態重送，另從後台畫面驗過期表單與重新讀取 | 清空成功，無效／缺版本 400，缺列 404。純狀態每次成功版本均增加且不改備註。衝突可重新讀取，表單不誤報成功，各案通知事件增量為 0。 |

## Q75-05　發布阻塞矩陣與 AP-R23

本表的解除條件是送審建議。實作者交差異與版本證據，由非作者複驗，WEB-GPT 裁定 WR 與獨立主審，董事長決定上線及正式環境操作。

| 阻塞項｜風險 | 本輪判定與依賴 | 送審解除條件 |
| --- | --- | --- |
| WR-01｜P1 | HOLD。API、RSC、收藏、靜態及直接檔案需共同收斂。素材核准規則與撤回時限制約資料及存放設計。 | 主審核定素材政策，七類路徑驗收、正式候選映像清冊、快取清除及舊 URL 殘留評估通過。 |
| WR-02｜P1 | HOLD。正式入口未接全套政策。依賴代理拓撲、具名管理身分與部署副本數。 | 正式入口啟動守門、分級與並行驗收通過，正式值與多副本配額有容量證據。 |
| WR-03｜P1 | HOLD。四設定全缺會走無界路徑。依賴實測平台時限與寄件對帳主責。 | 啟動守門、真停止訊號、強殺後對帳及未知通知演練通過，核准期限、警報與交班責任。 |
| WR-04｜P1 | HOLD。原始碼分析已推導倒退與重用，實際交錯待驗。 | 核定相容策略，以 V1–V4 證明成功版本嚴格前進及過期資料不可寫回，無通知副作用。 |
| AP-R23 M4～M6｜高 | HOLD。M2 候選與 M3 隔離驗收已凍結，正式結構與遷移歷史待查。 | 各階段逐一取得授權及完成下列證據，最後才決定維護窗口與正式操作。 |
| 真實素材與品牌內容｜高 | CONTENT_HOLD。工坊、創辦人、工藝、品牌理念、售後與旗艦作品資料待確認。 | 董事長核准品牌內容與至少一件旗艦作品，含正面、側面、鑲座微距、佩戴比例、材質工法與公開授權。見 [品牌確認表](brand-confirmation.md)。 |
| 詢價營運責任｜高 | 待決。收件、回覆和異常通知對帳需指定人員。 | 確認主責、代理、查收頻率、回覆承諾、異常升級和補寄核准人，在隔離演練驗證交班與回覆。見 [營運手冊](inquiry-operations.md)。 |
| R0 主審與上線裁定｜高 | `758e4cb` 獨立主審未結案，第 8 輪與正式上線維持 HOLD。 | 主審用精確候選 SHA 核對 R0、凍結基準及後續修補，彙整驗收與剩餘風險，再送董事長發布裁定。 |

### AP-R23 待核准事項

M2 的候選來源為 `B/prisma/migrations/20261219000000_ap_r23_forward_fix/migration.sql:1–54,92–95`，保留 init。候選以交易及表集合檢查收斂舊庫起點，依情況處理舊三表與型別，並變更詢價型別及預設。M3 的編排與證據見 `B/acceptance/rebuild-migrations.mjs`、[候選策略](migration-forward-fix.md)及 [MG-10 非作者紀錄](../../.hub/round-7-checks/MG-10.md)。非作者在 `c308ad1` 報 MG-01～09 全通過並清理一次性資源，WEB-GPT 裁定 M2／M3 PASS。此次區間只調整相關驗收執行器時限與取證。

| 階段｜風險 | 需要決定 | 驗收或停止條件 |
| --- | --- | --- |
| M4 唯讀基線｜高 | 核准環境、低權限唯讀操作者、窗口與可收集範圍。核對歷史與 checksum、表欄、型別、預設、索引、約束、封存區與非 Prisma 的觸發器、檢視、函式、權限、RLS、外部讀寫者。原始碼／核對入口見 `B/acceptance/inspect-migration-baseline.sql`、`inspect-migration-history.sql` 及候選 SQL。 | 用有界唯讀交易交遮罩報告，分類為嚴格 init、已等價、混合／未知，核對舊資料保留與狀態分布。歷史失敗、checksum 不符、資料保留無主或不明殘差即停並重新提案。 |
| M5 隔離還原與演練｜高 | 核准備份、副本、最長停寫、可接受資料損失及復原時間，指定操作與驗證人。依 M4 選定向前補正，或對已證明等價的庫只評估登記相應歷史。 | 從一致備份還原並在隔離副本演練核准路線及切回。量測改型別重寫、索引、排他鎖、磁碟與停寫，核對資料、歷史、非 Prisma 物件、作品、詢價、收藏與通知。驗轉換後新增資料及事件的保全。缺可回復備份或任一門檻超限即停。 |
| M6 正式操作與放行｜高 | 董事長另核精確版本、路線、維護窗口、操作者、寫入及寄件凍結、備份還原點、中止與切回門檻。 | 依已演練路徑逐步查歷史、差異、舊資料、可見性及通知。嚴格等於 init 才評估向前補正，已等價且逐筆效果與歷史已證實才評估補登基線，混合／未知停下另擬方案。失敗時先停新寫入及寄件、保全切換後資料，依核准方案復原。 |

建議先送 WR-01 素材政策與 WR-04 版本相容決策，同步收集 WR-02 代理拓撲與 WR-03 平台時限，再核准修補工作令及隔離驗收。M4、M5、M6 各有授權點，正式部署、PR 與 main 合併服從另外裁定。[AP-R23 授權門檻](migration-forward-fix.md)

本輪證據為本機 Git 與原始碼唯讀檢查、引用的前輪獨立取證，以及 `pnpm --filter frontend typecheck --incremental false`、`pnpm --filter frontend lint --no-cache` 均結束碼 0。Lint 只有 Next CLI 棄用提示。WR 驗收為待執行的案例，正式環境與資料庫狀態待後續另案核准查證。
