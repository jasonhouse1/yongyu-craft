# 永裕工藝發布前安全與可靠性工程

WO-SITE-RELEASE-HARDENING-01｜2026-12-19｜`hub/site-autopilot`｜基準 `cb2dd13`｜程式及測試受驗版 `1ddc322`

**維持發布 HOLD。** WR-01 已在隔離環境驗證三層守門。WR-04 已由 Claude 在 `34db3a4` 的一次性 PostgreSQL 重現版本倒退，`1ddc322` 已接入原子更新。**待 Claude 以 candidate 模式驗證修補後 V1～V5**。WR-02／03 的啟動守門已接線，正式額度、時限與平台驗收仍缺。RH-05 非作者複驗與遠端操作均未由本輪作者執行。

依據為本機工作令 `.hub/gpt-r11-ruling.md` 及[風險盤點](release-readiness-review.md)。下列 B、F 各指 `apps/backend`、`apps/frontend`。行號指受驗版，另標基準者除外。基準至受驗版共 8 筆本機提交、60 檔、增加 1,484 行、刪除 187 行。本報告另計。未變更 Prisma schema、migration、原始 public 檔、CI、協作規範與首頁動效。

| 項目 | 交付與本機證據 | 未完成與責任 |
| --- | --- | --- |
| RH-01／02 · WR-01 · P0 | `3cfc34d`、`a34b110`、`fb36d85`、`34db3a4`。六組資料出口修補前全部失敗，修後全部通過。Next 實際 HTTP 驗過撤回與權限。 | Claude 複驗候選映像與實庫。正式舊快取、外部來源及儲存設定待另核。 |
| RH-03 · WR-04 · P0 | `87cb87c` 提供實庫驗收，`6a62bf4` 備妥 SQL。Claude 在 `34db3a4` 確認 V1 倒退且 Outbox Δ0。`1ddc322` 套用補丁後 tsc 與 Vitest 38/38 通過。 | Claude 另建一次性庫，驗證修後版本、跨程序競爭與各案 Outbox Δ0。 |
| RH-04 · WR-02／03 · P1 發布阻塞 | `67570e6`、`34db3a4`。正式入口子程序七組錯誤配置皆在監聽前退出 1。完整測資已驗分級回應及工作排空。 | 真 POSIX 訊號在 Windows **BLOCKED**。正式代理、容量、平台強殺、摘流與交班待驗。 |
| RH-06 | 本文與[逐檔清冊](release-static-inventory.md)，Git 差異與補丁適用性檢查通過。 | RH-05 交 Claude，WEB-GPT 保留風險核銷權。 |

## RH-01　重現與授權契約

1. 在 `cb2dd13` 先執行新增的 `B/tests/public-media.test.ts` 前六案。Express 使用實際路由，資料庫與會員身分為測試替身。列表、精選、搜尋、ID、slug、收藏共 6/6 未符合遮蔽契約。詳情同時核對相關作品。收到合成封面網址，完整快照還帶出巢狀 `internal` 欄位。舊路徑位於 `B/src/modules/work/work.repository.ts:89–93`、`work.controller.ts:43–99` 與 `B/src/modules/member/member-profile.controller.ts:98–116`。
2. `F/tests/media-access.test.ts:1–29` 以 Sharp 產生 WebP，透過實際本機儲存介面寫入未附掛檔案。修補前匿名及帶合成會員 Cookie 的 GET、HEAD、Range 共六次都回 200，GET 及 Range 都取得相同完整位元組，六次均標示一年 immutable。原服務在 `F/lib/server/media/service.ts:129–166`。
3. 首次 Next 隔離測試只縮小了縮圖 props，首頁 HTML 仍命中未核准素材。將投影提前到 React 元素建立前，再驗首頁、型錄及詳情。沒有把這個開發模式觀察推論為正式站存取紀錄。

**暫行核准紀錄只有一份。** `B/src/modules/work/media-approvals.json:1–5` 目前零筆。版本 1 的 approvals 逐件記錄 workId、站內原始 url、sha256、kind、scope、approvedBy、approvedAt 和選填 revokedAt。kind 限 image／video，scope 限 public-work。withdrawals 記 url、sha256、withdrawnAt 與 reason。清冊缺項、格式錯誤、未到核准時間、重複關聯、版本衝突或媒體類型不合均拒絕相應交付。未知版本或整份結構不合時全拒。不得把測試資料複製成正式授權。

授權依作品 ID、不可覆寫的 UUID 檔名與內容版本綁定。單件撤銷填 revokedAt，其他已核准且仍發布的關聯可繼續使用。全域撤回封鎖原網址及相同雜湊的其他檔名。替換須用新檔名重新核准。每次送檔前再次查作品發布狀態及實際附掛，檔案內容須符合 SHA-256。重新掛回原檔會沿用仍有效的紀錄，永久解除須同時撤銷該關聯。版控清冊隨後端程序載入，撤回須讓所有服務副本載入新版本。測試以替換記憶體清冊模擬這個切換，尚無正式同步時限保證。

永久方案建議由既有後台管理一份權威資料，分開保存不可變素材版本、作品與版本的核准關聯、全域撤回／稽核歷程。讀取時以全域撤回優先，再核對關聯及作品。核准與替換需有同一交易的一致性，撤回後待各副本與 CDN 確認清除才結案。本輪沒有建立第二套素材庫或變更資料表。

## RH-02　資料、檔案、管理預覽及發布映像

| 位置 | 修改與驗收 |
| --- | --- |
| `B/src/modules/work/public-media.ts:5–92`、`work.repository.ts:63–101`、`work.controller.ts:43–72,99–109`、`B/src/modules/product/product.repository.ts:47` | 完整快照、搜尋／相關作品卡及舊商品映射共用公開投影。只允許核准的版本網址。巢狀圖只重建序號、網址與排序，替代文字預設用作品名稱。待審為空封面、空圖組、省略影片。移除公開快照中的內部詢價備註與 AI 欄位。檔案決策只回有效版本的雜湊，未通過則 404。 |
| `B/src/modules/member/member-profile.controller.ts:98–114`、`B/src/modules/admin/admin-works.controller.ts:10–14` | 會員仍限本人已發布收藏並套用同一張卡的投影，管理作品讀寫維持驗權，回應加 private, no-store。 |
| `F/app/page.tsx:35`、`F/app/works/page.tsx:61`、`F/app/member/favorites/page.tsx:57`、`F/components/works/WorksGallery.tsx:9–22`、`WorkThumbnail.tsx:4–15` | 先建立卡片所需資料。縮圖 client 只接收標題和篩選後的圖片，沒有作品快照或影片。 |
| `F/lib/approvedWorkMedia.ts:1–6`、`media-path.ts:1–13`、`standInImages.ts:25–42` | 移除第二份前端授權名單。前端辨識受控版本網址與媒體種類，持續排除概念圖、外部網址及舊路徑。權限決策由伺服器負責。 |
| `F/lib/server/media/access.ts:1–32`、`service.ts:139–205`、`storage.ts:27–30,115–165` | GET、HEAD、單段 Range 每次帶 no-store 向後端查核，不轉送訪客憑證、不跟隨轉址。拒絕錯誤版本。只交付核過雜湊的同一份有界內容。多段、無效或越界 Range 回 416。儲存根目錄拒絕置於 public 或 .next 下。原始 WebP 上傳流程不開放影片上傳。MP4 讀取沿用既有單檔 20 MiB 上限。 |
| `F/app/api/admin/media/[filename]/route.ts:1–11`、`service.ts:12–33,150–159,182–200`、`F/components/admin/WorkImagesManager.tsx:84–91,110–124`、`F/app/admin/works/_components/WorksArchive.tsx:115–120` | 管理預覽獨立驗證管理 Cookie 和請求來源訊號，成功及錯誤均 private, no-store。上傳及儲存仍使用原始站內路徑。未核准檔案僅管理者可預覽，外部網址不自動載入。 |
| `.dockerignore:12–15`、`F/Dockerfile:27,38–39`、`F/next.config.ts:5–6`、`docs/site/release-static-inventory.md:7–29` | public 逐檔盤點 21 檔，僅保留 robots.txt。建置內容排除與執行層逐檔複製雙重限制，關閉 Next 影像最佳化代理。原始檔未刪，直接以原始碼目錄啟動開發站仍含舊 public 檔，禁止作為發布包。 |

**修補後證據**

- `B/tests/public-media.test.ts:1–85`、`media-policy.test.ts:1–65`、`member-inquiries.test.ts:66–80` 覆蓋六組出口、空白清冊、草稿、未附掛、待審、有效核准、替換、下架、單件撤銷、共用、全域撤回與同內容別名。收藏新增、下架隱藏及取消回歸通過。
- `F/tests/media-access.test.ts:1–91`、`media.test.ts:14–16,58–75,194–200,311–312,353–357` 共 43 項通過。未附掛檔六次均 404 且 no-store。合成 WebP 與 MP4 位元組驗範圍、檔案替換、雜湊不合與撤回。MP4 案只驗檔案傳輸，未驗解碼播放。縮圖、作品顯示、分享預覽另 22 項通過，縮圖回歸在 `F/tests/work-thumbnail.test.ts:7–55`。
- `F/package.json:14–15`、`F/tests/site/run.mjs:11,37–48,65–117`、`media-rsc.mjs:1–24`、`media-http.mjs:1–63`。隔離 Next 只走回環，未執行瀏覽器 JS。三頁各驗 HTML、RSC、預取，共 9 組未命中未核准網址或分享圖。舊圖片、舊影片和影像代理均 404。真實 Next 路由搭配合成關聯及後端授權函式，草稿 404、預覽 401／200、核准 200、Range 206。改為全域撤回後，原始與版本網址各三種請求全部 404。
- 已更新 `F/scripts/sec001-container.mjs:50,82–87,129–138`、`sec001-gallery.mjs:22`、`F/tests/fixture-api.mjs:1–17`、`gallery.browser.ts:3–19`、`media.browser.ts:4–50` 的私有預覽及舊檔排除期望。**尚未執行** Docker 候選映像或該組桌機／手機測試。Next 隔離站只複製清冊允許的靜態檔。

**剩餘風險**　伺服器改 no-store 無法追回已下載檔案與既有一年有效的瀏覽器快取。正式代理、CDN、外部來源、舊網址、瀏覽器預熱後撤回、跨副本切換與已開始的傳輸仍待驗。儲存必須只供服務帳號存取，不可另掛公開來源。核對每次送檔的授權查詢對共用代理來源桶的負載，以及完整驗雜湊的記憶體與延遲。沒有核准真實照片或影片。

## RH-03　實庫重現、原子更新與非作者交接

**基準已重現。** Claude 於 2026-12-19 在未接線的 `34db3a4` 使用 `YY_VERSION_CHECK=baseline` 與核准的 `YY_APPROVED_LOCAL_PG` 一次性庫流程，結束碼 0。已從本機 `.hub/hardening-01/claude-baseline.log` 核對以下序列、V1 成功訊息及清理確認。Claude 回報日誌密碼命中 0 次。這是合成資料在隔離庫的缺陷證據，未推論正式庫曾發生資料損失。

| V1 觀測點 | 實際 UTC 版本 |
| --- | --- |
| 預置 | `2097-01-01T12:34:56.123Z` |
| 帶版本寫備註甲 | `2097-01-01T12:34:56.124Z` |
| 帶版本寫備註乙 | `2097-01-01T12:34:56.125Z` |
| 舊式無版本純狀態 | `2026-12-19T07:08:19.915Z`，版本倒退，備註乙保留，Outbox Δ0 |

基準的兩次過期備註請求皆應為 409，V1 斷言通過。一次性庫與角色已清理。基準成立後，依指示正式套用 `docs/site/rh03-activate.patch:1–72`，提交為 `1ddc322`。僅變更 `B/src/modules/admin/admin-inquiries.controller.ts:8,39,95–111`、`B/tests/admin-inquiries.test.ts:14–15,97,113`、`F/tests/site/inquiry-fixture.mjs:81,145–146`。路由拒絕超過毫秒精度的輸入，避免截斷後誤中版本。既有 400／404／409、備註清空與舊式純狀態相容契約保留。補丁僅留作核對，**不得再次套用**。

**RH-05 交 Claude。** 於本報告所在 HEAD 使用原核准代管入口執行 `B/acceptance/run-pg.mjs`，選 `YY_VERSION_CHECK=candidate`。限定 127.0.0.1、54329、PG 18.7，保留一次性庫守門與遮罩。沿用現行 schema 產生隔離 DDL，不套 migration。選擇器在 `run-pg.mjs:13–16,124–128`、`pg.config.ts:6`。驗證 V1～V5 和各案通知增量 0，記錄退出碼、等鎖與資源清理證據。清除選擇器後再跑原完整 PG 套件，另核後台過期表單與重新載入。不得在已修正的 HEAD 重新斷言 baseline 應倒退。

| 案例與位置 | 修補後驗收門檻，全部待 Claude 執行 |
| --- | --- |
| `B/acceptance/version-worker.ts:1–65`、`versions.pg.ts:1–111` | 每個寫入程序各自建立單連線真 Prisma 與回環 Express，僅以 IPC 傳遞當次連線資訊。獨立 Prisma 讀回，另用 pg 持鎖，透過 pg_stat_activity、pg_blocking_pids 確認等待。 |
| V1 · `versions.pg.ts:113–131` | 重用基準未來毫秒資料，驗純狀態推進至 T+3。兩份舊表單均 409。 |
| V2 · `versions.pg.ts:133–147` | 固定應用程序 Date.now，資料庫時間保持真實。驗舊版清空被拒、同一應用毫秒連續狀態成功且版號不同。未主張能控制 Prisma 舊引擎自動時間或已重現 ABA。 |
| V3 · `versions.pg.ts:149–159` | 備註先、狀態先、同版本雙備註依序要求 200／200、200／409、200／409，鎖等待未觀測即失敗。 |
| V4 · `versions.pg.ts:161–174` | 必要版本缺漏／格式錯誤 400、缺列 404、過期 409、清空與重新讀取、newInquiry 映射。 |
| V5 · `versions.pg.ts:176–193` | 兩程序時鐘相差約 48 小時，不同連線時區、跨程序競爭、UTC 與毫秒往返。首筆更新值須位於 DB 時間取樣之間。 |

`B/src/modules/admin/inquiry-status.ts:1–28` 採單一參數化 UPDATE。以 UTC 的資料庫時鐘截到毫秒，和當列版本加 1ms 取較大值。版本條件與修改同句，未帶備註就沒有備註 SET。舊式純狀態仍是最後提交生效，全面強制版本須另作 AP-R20 呼叫端清冊。接線後後端管理路由 11 項與 `B/tests/inquiry-status.test.ts:1–38` SQL 組裝 1 項均通過，屬 38 項 Vitest 之內。另跑前端 `tests/site/inquiry-chain.test.mjs` 12/12 通過，使用本機測試替身。這些結果尚未證明修後 PostgreSQL 的條件更新與資料庫競爭。

## RH-04　限流與有界停機

基準 `B/src/server.ts:10–35,54–76` 未傳限流政策，四個時限全缺仍啟動。基準 `B/src/modules/work/work.controller.ts:83–85` 更新瀏覽數後直接返回，停機追蹤只等原 HTTP 工作。這兩項修補前證據來自原始碼盤點。

- `B/package.json:7`、`B/src/bootstrap-policy.ts:1–5`、`B/src/shared/startup-policy.ts:1–44`、`B/src/server.ts:1–22,42–49`。先解析政策再初始化服務。正式命令要求 production，只有明確開發命令可省略設定。限流採 `INQUIRY_LIMIT_POLICY` 第 1 版 JSON。operations 內的 ADMIN_READ、ADMIN_WRITE、REVIEW_RATE 和頂層 submitTotal、authTotal、loginAccount 均需正整數 max 與 windowMs，另需 reviewParallel、submitParallel。缺漏、未知欄位、錯型或越界回 LIMIT_POLICY_INVALID。
- 期限 G、C、D、A、P、M 分別取自 SHUTDOWN_GRACE_MS、SHUTDOWN_CLOSE_BUDGET_MS、INQUIRY_DELIVERY_MS、INQUIRY_ACK_AND_MARGIN_MS、PLATFORM_TERMINATION_MS、SHUTDOWN_SAFETY_MARGIN_MS。全為十進位正整數毫秒。G ≤ P − M，D + A + C < G，D + A < L。L 沿用 300,000 ms。缺項或關係失效回 SHUTDOWN_POLICY_INVALID。未填入任何正式值。
- `B/src/shared/shutdown.ts:5–38`、`B/src/modules/work/work.controller.ts:92–95`、`B/src/modules/member/member-auth.controller.ts:62–68,192–198`。排空會等候後續派生工作，包含作品瀏覽數及會員驗證／重設通知。平行讀取一條失敗也等另一條完成，見 `work/work.repository.ts:51`、`product/product.repository.ts:93`、`admin/admin-works.controller.ts:75`。
- `B/tests/startup-policy.test.ts:1–89`、`startup-probe.mjs:1–43`。實際入口子程序七組無效配置均退出 1，沒有進入 listen。有效測資僅綁回環，依序得到 400、429、400、429、401、429，超額含 Retry-After 及 no-store。探針刻意不啟動正式輪詢。這驗證了啟動接線，尚未量測所有流量情境。
- `B/tests/shutdown.test.ts:49–78`、`public-media.test.ts:71–85`、`notification-shutdown.test.ts:1–59` 驗派生工作、平行失敗、HTTP 完成後瀏覽數仍在途，以及寄件逾時和停止時晚回認領。以隔離替身驗 unknown 不自動重送、遲到接受不覆寫及 STOP_BEFORE_SEND，未將 sending 一律改 failed。Windows 真 SIGTERM／SIGINT、平台強殺、斷線、重啟與實庫認領交班仍 **BLOCKED／待驗**。

**需要決定**　由營運與平台負責人確認可信代理、具名管理者、單副本或多副本容量、正常操作量、PG 連線池與 P／M／D／A／C 實測。現有計數器只限單一程序。未新增 Redis、付費服務或更改代理信任。正式素材、對帳主責、R0 獨立主審、M4～M6、PR、合併與部署皆沿用原裁定。

## 最終本機檢查

| 項目 | 結果 |
| --- | --- |
| 前端 tsc、Next lint --no-cache | 退出 0，無 ESLint 警告或錯誤，Next CLI 有棄用提示。檢查隔離環境檔。 |
| 前端媒體、縮圖／作品顯示／分享、Next 回環測試 | 43/43、22/22、9 組文件與 3 個舊路徑／代理檢查，加實際 HTTP 預覽與撤回流程通過。 |
| Prisma generate、後端 tsc、實庫測試程式另行 tsc | 使用 dummy 與 `acceptance/prisma.pg.config.ts` 產生 Client，未連資料庫。三項退出 0。 |
| 後端 Vitest | 9 檔 38/38。一般套件不載入 PG 驗收，沒有將它列為 V1～V5 證據。 |
| Git | `git diff --check cb2dd13 HEAD`、套用前 `git apply --check`、套用後 `git apply --reverse --check docs/site/rh03-activate.patch` 通過。作者 jasonhouse1，無推送、PR、合併或部署。 |
