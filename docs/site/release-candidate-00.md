# 永裕工藝｜第 17 輪候選版本預整合與發布關卡

WO-SITE-RELEASE-CANDIDATE-00 · AUTH-SITE-RELEASE-20261219-01 · 2026-12-20 · `hub/site-autopilot`

**C0 的文件、定向審查與來源凍結已完成。正式發布暫停。** 候選程式固定為 `7d8afe1`，文件基準為 `d23b454`。詢價重試和公開價格兩案結案。會員技術修補通過，正式開放仍待驗。R0 全量獨立主審未結案，C1 尚未啟動。工程預算 4 小時，新增費用 NT$0。

[修補核銷](#rc0-01) · [差異審查與剩餘範圍](#rc0-02) · [版本凍結](#rc0-03) · [會員契約](#rc0-04) · [發布關卡與三線移交](#rc0-05)

<a id="rc0-01"></a>

## RC0-01｜修補核銷

依第 16 輪總監 2026-12-20 02:47 裁定及非作者紀錄回填[修補報告 RF-04 與核銷總表](release-fix-01.md)。實測由 Claude 在隔離環境完成。本輪獨立核對本機版本、程式與驗收條件，未重跑已通過的套件，未接觸實庫或真實郵件。原始裁定及複驗紀錄保留在指揮中心，未收錄本機使用者路徑。

| 項目 | 裁定 | 可沿用的證據 |
| --- | --- | --- |
| RR-B01 詢價重試 | **CLOSED** | RT-01 作品恢復、RT-02 作品下架。每案 1 單 2 事件，重試均增加 0 單 0 事件，回執相同。 |
| RR-B02 公開價格 | **CLOSED** | PRC-07 共 12 份網頁回應。PRC-08 實庫切換三模式，公開欄位正確，授權後台保留三欄。 |
| M-01 會員驗證 | **技術 PASS／正式放行 CONDITIONAL HOLD** | 驗證 24 小時、重設 1 小時的固定時鐘邊界與重播通過。兩種消耗各兩條連線，均為 1 勝 1 拒。正式條件見 [RC0-04](#rc0-04)。 |

RF-04 的完整隔離實庫回歸為 **24 項通過、1 項依條件略過、179 秒**。定向驗收另計 76.8 秒。一次性庫與角色已清除，非作者回報受查紀錄的密碼掃描命中 0 次。

<a id="rc0-02"></a>

## RC0-02｜FIX-01 差異獨立審查

**結論**　逐檔審讀 `2199ab4..7d8afe1` 的 4 筆提交，14 檔新增、14 檔修改，合計 +1,188／−147。產品 15 檔（+297／−140），測試與驗收 13 檔（+891／−7）。未見需重開 RR-B01 或 RR-B02 的差異。會員放行仍有下列保留。這是對程式及測試判定式的靜態審查，實測數字沿用 RF-04，未代替總監對累計版本簽核。

下文 B 為 `apps/backend`，F 為 `apps/frontend`，行號以 `7d8afe1` 為準。另追查未改動的相依點，不計入 28 檔。

### 產品路徑與反例

| 修補範圍 | 核對結果與限制 |
| --- | --- |
| RF-01，2 檔 | F [InquiryForm.tsx](../../apps/frontend/app/inquiry/_components/InquiryForm.tsx) 38–68、95–138、164–172、224–232 與 [attempt.ts](../../apps/frontend/app/inquiry/_components/attempt.ts) 4–25。先鎖首屏再讀紀錄。`originalId` 未設定才用當頁作品，明確空值保留一般詢價，有值沿用原編號。舊紀錄缺欄位且無法推定時沒有可提交表單。衝突後一般提交不換識別，另送須明確操作。 |
| RF-02，3 檔 | B [public-price.ts](../../apps/backend/src/modules/work/public-price.ts) 17–39、`work.repository.ts` 83–85、`product.repository.ts` 44–46。兩個映射共用欄位白名單。須可售狀態嚴格為真、標準化幣別受支援、金額大於零且小於一百億、最多兩位小數。固定價只留 `price`，區間要上下限齊全且不倒置，僅留 `priceMin`、`priceMax`。洽詢、停售、未知或不合法均無金額。 |
| RF-03 後端，4 檔 | B [會員控制器](../../apps/backend/src/modules/member/member-auth.controller.ts) 35–62、118–190、[條件更新](../../apps/backend/src/modules/member/member-credentials.ts) 12–39、[寄件](../../apps/backend/src/modules/member/member-mail.ts) 5–28、`src/application.ts` 78–93。缺必要寄件設定先回 503，不查帳、不建帳、不發重設憑證。註冊只確認建帳，忘記密碼回應不依帳號有無而變。背景投遞未確定不自動重寄。解析與應用錯誤只回固定分類。 |
| RF-03 前端，6 檔 | F `app/member` 下的 `layout.tsx`、`register`、`forgot-password`、`reset-password`、`verify` 四頁與 [useMailCredential.ts](../../apps/frontend/app/member/useMailCredential.ts) 6–16。新信件走網址片段，頁面取值後清除網址參數及片段。驗證頁需按確認，驗證與重設用 POST 本文且拒絕轉址。註冊及忘記密碼不把受理當作寄達。舊重設查詢參數仍可讀取。 |

- **恢復、下架與換件**　F [詢價頁](../../apps/frontend/app/inquiry/page.tsx) 27–41 的元件識別同時含查得編號與網址參數。原網址由甲改指乙，仍送甲且不顯示乙的名稱。B [詢價交易](../../apps/backend/src/modules/inquiry/inquiry.repository.ts) 42–92 先比對原單，再在同識別交易鎖內重查，才查作品與建立兩筆通知。未放寬精確比對或改變鎖序。保障限同分頁有效紀錄 30 分鐘、相同內容與類型，儲存受阻只保障同頁重試。
- **歷史金額**　沿 [work.service.ts](../../apps/backend/src/modules/work/work.service.ts) 33–40 和 [work.controller.ts](../../apps/backend/src/modules/work/work.controller.ts) 76、111 核列表、精選及詳情。搜尋、相關作品與收藏走 [publicCard](../../apps/backend/src/modules/work/public-media.ts) 87–93，沒有金額欄。對照 F [workOffer.ts](../../apps/frontend/lib/workOffer.ts) 9–30 的顯示條件。相容商品只有映射證據，沒有掛新公開路由。實際商品定價仍由 P09 核定。
- **競爭與到期**　兩種憑證都先拒絕零列或多列，再將會員、原憑證及期限放進同一條件更新，命中一列才成功。驗證另限未驗證且建立時間不在未來。重設於耗時計算後再取時。這能阻止同一憑證重複消耗，尚未證明取時後等待資料列鎖仍會遵守期限。

### 測試與驗收器的證明範圍

| 路徑與檔數 | 審讀重點 |
| --- | --- |
| 詢價 4 檔 | F `tests/inquiry-a11y.test.ts`、`tests/site/release-retry.mjs`、`release-fix-pg.mjs`，B `acceptance/release-retry.pg.ts`。先取得 201 才阻斷回應，同頁重整後比識別、作品、類型、回執編號與時間。父程序逐步查單數、每單兩種待處理事件，排除作品瀏覽事件。未啟動實際投遞。 |
| 價格 3 檔 | B `tests/public-price.test.ts`、`acceptance/release-price.pg.ts`，F `tests/site/release-price.mjs`。四頁各取 HTML、RSC、預取，核狀態、型別及三組禁止金額。非預取另驗內容與固定價正對照。預取只檢查實際回應，沒有要求完整頁面。實庫以未授權 401、僅改模式、公開與授權回讀成對比對。 |
| 會員 3 檔 | B `tests/member-release.test.ts`、[release-member.pg.ts](../../apps/backend/acceptance/release-member.pg.ts) 10–77，F `tests/site/release-member.mjs`。實庫以兩個不同資料庫程序在更新前會合，核唯一勝方、清空及重播。瀏覽器攔截會員回應，檢查提示、網址與來源標頭，未經真寄件商或正式入口。 |
| 共用接線 3 檔 | B `acceptance/run-pg.mjs`、`inquiry.pg.ts`，F `tests/site/run.mjs`。入口限制定向選擇器且排斥其他專項，檢查回環、庫、角色與空表。專項 `ALL` 僅選 FIX-01 新案例。瀏覽器只接回環後端，另選的會員及價格檢查不可由預設套件結果推定。 |

### R0 剩餘獨立主審

**尚未完成全量主審。** 以本機主線共同祖先 `b1da62bc21237fac4c34173af9278c33efd94e1f` 計算，未更新遠端。原送審起點 `930473b6b378a3d194585443e6e9936170146e68` 到 R0 `758e4cb0725a65d902082edc86d165c3d17cd1a5` 是 73 筆、125 檔。另含此前 30 筆、25 檔，避免遺漏共同祖先到原起點的變動。

| 比對端點 | 提交 | 淨異動檔 | 用途 |
| --- | ---: | ---: | --- |
| `b1da62b..758e4cb` | 103 | 139 | 含前段的 R0 範圍 |
| `758e4cb..7d8afe1` | 39 | 195 | R0 後的工程、證據與修補。與前段重疊 52 檔 |
| `b1da62b..7d8afe1` | 142 | **282** | 凍結候選累計 +21,054／−2,948，新增 208、修改 73、刪除 1 |
| `7d8afe1..d23b454` | 3 | 5 | 僅修補報告、三線備料總表及既有三線文件，新增 2、修改 3 |
| `b1da62b..d23b454` | 145 | 284 | 含上述文件，排除本輪交付本身 |

[前次逐檔索引](release-readiness-01/inventory.md)的 257 條與 `b1da62b..bf31548` 路徑集合一致。其後 `bf31548..2199ab4` 新增 8 份文件，FIX-01 的 28 檔有 11 檔重疊、17 檔首次進入累計差異，故為 282 檔。按同一索引歸組，新增會員路徑歸 V05、價格投影歸 V06、驗收與測試歸 V11、文件歸 V13。

| 審查組 | 累計檔數 | 在本輪差異內 | 差異外 | 主審待核重點 |
| --- | ---: | ---: | ---: | --- |
| V01～04 入口、詢價、通知與後台 | 33 | 3 | 30 | 限流、停機、交易重播、逐封接手、管理權限、對帳及舊端相容。WR-04 既有核銷保留。 |
| V05～06 會員、公開資料與媒體 | 34 | 12 | 22 | 本人與可見性、帳號隱私、媒體權威、防倒退、失聯拒絕與跨副本撤回。 |
| V07～10 作品、展示、品牌與資料演進 | 40 | 0 | 40 | 管理寫入、型錄與詳情降級、真實素材、開場基準及補正路線。 |
| V11 驗收與展示工具 | 89 | 13 | 76 | 既有驗收器、合成資料、隔離與清理界線、條件略過及負對照。 |
| V12 映像與依賴 | 6 | 0 | 6 | 建置上下文、依賴與啟動入口，待與授權後產物相對。 |
| V13 規範、研究及證據 | 80 | 0 | 80 | 歷史補丁、設計稿、核准與報告的適用版本，另核後續文件。 |
| **合計** | **282** | **28** | **254** | **按異動路徑計數，非主審完成率。** |

**剩餘工作界線**　254 檔在本輪差異外，另有 14 個修改檔的既有內容、跨模組交互作用及後續文件仍須納入最終判定。部分相依點已抽查，前輪也有[分模組審查](release-readiness-01/review.md)，沒有逐檔最終簽核可據以扣除。主審可用 `git diff --name-only b1da62b 7d8afe1` 的集合減去 `git diff --name-only 2199ab4 7d8afe1` 還原 254 檔，再用 `git diff --diff-filter=M --name-only 2199ab4 7d8afe1` 取回 14 檔。

RC0-02 的審查預算為 2 小時，逐檔審讀集中在四筆修補差異。其餘範圍沿用既有索引與分組證據，未逐行重審。總監的 R0 與累計全量結論、實際整合基底及三線正式同等證據仍缺。日後送審基底不同，須增審兩基底間的差異及整合結果，保留各次原始版本與裁定。

<a id="rc0-03"></a>

## RC0-03｜候選來源凍結

| 物件 | 版本與效力 |
| --- | --- |
| 候選程式與驗收器 | **`7d8afe10e762e65f455c8a0faaf1e346bec6cf53`**，根 tree `3e8eb91a9f574440cd2866a82b0ed82de5441127`。交 B2 的建置來源。 |
| 文件基準 | **`d23b45451aa162da63f1b84186785849b55904dc`**，根 tree `8cba2bf7b0eb93d3f7f09dfa8b5e62fe6bdd6e7f`，`docs/site` tree `132afcfede81c9be08727df1a26240eea4d1ea70`。與候選的 `apps` tree 相同。 |
| C0 文件提交 | 以本頁及 `release-fix-01.md` 的本機交付提交為準，可由 `git log -1 --diff-filter=A --format=%H -- docs/site/release-candidate-00.md` 查得。此提交僅補文件，受驗程式版本不變。 |
| 前端、後端候選映像 | **均未建置，均無映像摘要。** 先取得建置授權，再由指定來源建置、留架構及來源證明、記錄實際映像摘要，最後供 PL-02 比對。不得要求建置核准前先交摘要，不沿用舊版產物。 |
| 正式設定與素材政策 | **尚未核准。** 正式拓撲、程式設定版次、代理與快取、容量、停機、寄件及權威政策皆待核。空清冊的檔案摘要不代表已發行的政策，未授權真實照片或正式售價。 |

### 目錄物件

以下均從候選提交直接解析，採 Git SHA-1 物件編號。`git rev-parse 7d8afe1:<相對路徑>` 可逐列核對，無須啟動程式。

| 路徑 | tree |
| --- | --- |
| `apps` | `470ad2e007071cd8a1135eaa7eb83147cf4be516` |
| `apps/backend` | `47cbc80eca5b664e5da663ed6f6189614448de82` |
| `apps/backend/src` | `3c0264dfdea73ebe31a7bb082dc5ad0ee868343b` |
| `apps/backend/acceptance` | `5b8e200797276fc13de06f12c36c9b6538e2625a` |
| `apps/backend/tests` | `a51291e096edd8c1542310b0b1095bc46f5571c8` |
| `apps/backend/demo` | `a0547ce91741fdd3508631fad633d0b5ee130266` |
| `apps/backend/prisma` | `10a395e6d0fe71492a1c4b61104e5b031e3fd1e7` |
| `apps/backend/prisma/migrations` | `bf3d7a83995f445e7e29950678658264b330cdce` |
| `apps/frontend` | `4736c1fe6474d4ad51d11362050839a81c273297` |
| `apps/frontend/app` | `3965e241bf69ba270e17d291f0a96540a1b316d9` |
| `apps/frontend/components` | `cd38fe9987078c5bc2c882914d0f23bf4fd0494c` |
| `apps/frontend/lib` | `d0d4391f84584b79c5e761ec4e8b2274ee954c80` |
| `apps/frontend/messages` | `13491b2c444d36dcf81080436030d733e1ca274b` |
| `apps/frontend/public` | `0c1524ee3ba23eab53f584efcc74f8e92b041702` |
| `apps/frontend/scripts` | `b556082ab6480a68d6c1ca60e8362fb105e4123f` |
| `apps/frontend/tests` | `2d68ef7aef6677d6539c6d64c1532a6e3e035e5d` |
| `.github/workflows` | `059fc6f61c4b64354b8c2588183c0fa9421d56d8` |

### 資料、素材、依賴與建置輸入

| 路徑 | blob |
| --- | --- |
| `apps/backend/prisma.config.ts` | `79769296ffdb182db734d9a151499421f3974b41` |
| `apps/backend/prisma/schema.prisma` | `102c352f6105f4dae70b14a568ee083fbe303a7a` |
| `apps/backend/prisma/migrations/migration_lock.toml` | `044d57cdb0d5b5bff3475112359a4ee70439bf78` |
| `apps/backend/prisma/migrations/20260428093949_init/migration.sql` | `d7fc1f8f2a3d757eb931350e83e7efa7bc8b8000` |
| `apps/backend/prisma/migrations/20261219000000_ap_r23_forward_fix/migration.sql` | `209352999f9576b0f7192b70f4e89e07b09fe31d` |
| `apps/backend/src/modules/work/media-approvals.json` | `4f64a2a5d8ab7cf8b1b9cea5605f6e81ecb83462` |
| `apps/frontend/public/robots.txt` | `13326bdc7d34628f952fa82e8316398882eee013` |
| `package.json` | `338d4997439a82a27d2dbb69c0da5bc84a639ea4` |
| `apps/backend/package.json` | `59657e6c7caf0f6980f771d6269ae4069fe09933` |
| `apps/frontend/package.json` | `b47ea32775004921ef52bcfeebe5bc922ff1356f` |
| `tools/visual-check/package.json` | `f9130140f97d0881f9a784f220f4fc32e5fc718a` |
| `pnpm-workspace.yaml` | `798f7e4fc2de19bbd5c247696aa482d1a41ce64f` |
| `pnpm-lock.yaml` | `6b03a3c96bc43302fc42b66b716df6521a8c132d` |
| `package-lock.json` | `78b25c08f3e689f5b9675f15b4f82cde8034aa1b` |
| `.dockerignore` | `06a2c64d8d9573a4ada453ba04668257948ce683` |
| `apps/backend/Dockerfile` | `501353bb920cd8ae56833b17e3bd193d71d2245e` |
| `apps/frontend/Dockerfile` | `38ee6b5a8c1a9b270c147e992c0279d81736294e` |
| `apps/frontend/next.config.ts` | `3bbffa7440ca76caae7a0c761eef80b4d6ed5fff` |

另以 `git cat-file blob` 取得候選原始位元組，未經工作樹換行轉換，重算下列檔案 SHA-256。資料庫兩項與 [B1 的 Q5](release-readiness-01/database.md) 中 LF 參照一致，靜態兩項與 [B2 的 PL-02](release-readiness-01/platform.md) 一致。

| 項目 | 位元組 | 檔案 SHA-256 |
| --- | ---: | --- |
| 初始遷移 | 5,330 | `9e225b36fdfa163e8b97b22fc0668a3242850721053d410ffc802910951f0c44` |
| AP-R23 補正候選 | 8,875 | `a872412b65a474bad0d2536740100360c7e135f28be6fd28fb740a1fc7207942` |
| `schema.prisma` | 6,691 | `a832858943c77b35c90ac7654f6244e0048b865588592f86d4df483c19ef7ab3` |
| `media-approvals.json` | 59 | `a620080a0d727404429a5dc5010d7011fb9e773d82c5062006b3b3d135edd42d` |
| `robots.txt` | 86 | `992aaa6526abda59b93de67f6a9c955618852c7825cce18abf559eef2c4e11bc` |
| `pnpm-lock.yaml` | 247,904 | `8df6e335df0fd0f63e812812f631560c6242c1e661d3ed47028e49c9c415be65` |
| `package-lock.json` | 314,615 | `c4120a4ef5b6bf8f7aa078aad4a8a2fb2f6848875cdb70050f5ec7dfc78ebb40` |

`bf31548..7d8afe1` 的 Prisma、依賴與鎖檔、建置輸入、清冊及公開目錄無變更。清冊格式版 1，核准與撤回各 0 筆。`public` 仍是[原 21 檔來源清單](release-static-inventory.md)，實際映像各層及執行時可見內容待驗。若來源、原件、設定或映像有變，先記前後版本、授權、影響與定向複驗，重鎖候選後再匯入 C1。

<a id="rc0-04"></a>

## RC0-04｜會員正式放行契約與保留事項

**正式會員功能維持 CONDITIONAL HOLD。** 以下僅登錄條件，未修改程式、設定或資料，未停用現有入口。P10 需具名負責人與代理人，逐項確認證據、處置及剩餘風險後再決定是否開放。

| 編號 | 本版事實與風險 | 放行前判定或退場條件 |
| --- | --- | --- |
| MEM-R01 · P1 帳號隱私 | 會員控制器 46–51 註冊對既有信箱回 409 `EMAIL_EXISTS`。登入 76–94 在比對密碼前先對未驗證帳號回 403 `NOT_VERIFIED`，可與其他 401 結果區分。此分支的 `invalid` 仍為假，112–114 結算時[失敗計數](../../apps/backend/src/shared/middleware/inquiry-limits.ts) 74–77 不增加。入口仍有一般及會員限流。 | 以不存在、已驗證、未驗證的合成帳號同時評估註冊與登入的狀態、訊息、耗時與限流計數。主審和營運須記錄風險處置或另案修補與驗收。忘記密碼的中性回應只涵蓋該入口。 |
| MEM-R02 · 舊信相容 | 控制器 118–135 保留舊 GET 驗證，成功會改變狀態並轉址，HEAD 拒絕。郵件掃描器可能先開啟舊連結。舊重設頁亦接受查詢參數，頁面清除前請求已可能通過代理。 | 禁止再簽發舊格式。盤點所有寄件者、排隊郵件、舊副本及最後可能簽發時間。確認最後有效期已過（驗證 24 小時、重設 1 小時）、核准觀察窗內無合法舊流量、例外與未收信均有處置，才可另核退場。退場後應驗舊入口不再消耗，新流程及過期提示正常。未知期間不得自訂退場日。 |
| MEM-R03 · 簽發時間 | [Member 模型](../../apps/backend/prisma/schema.prisma) 210–225 的 `createdAt` 由資料庫產生。倉內產品程式僅在註冊建帳時簽發驗證憑證。驗證期限借用建立時間，重設另有明確到期欄位。 | B1／B3 確認正式歷史、匯入、重發、人工寫入及還原均未破壞同筆簽發語意。若來源不明或有重發，暫停放行，另審獨立簽發時間方案。 |
| DX-R01 · P2 測試工具 | F [package.json](../../apps/frontend/package.json) 第 12 行的 `test:a11y` 採 POSIX 行內環境變數語法，Windows 預設命令環境無法直接執行。 | 非作者直接執行底層測試 12/12。保留跨平台腳本待辦，日後由兩平台以同一套件指令驗證。此項不影響既有測試結論。 |

### 跨鎖等待期限驗收（未驗）

[條件更新](../../apps/backend/src/modules/member/member-credentials.ts) 16–24、32–39 在送出更新前取得應用時間。若資料列鎖阻塞到期後才釋放，原時間可能仍落在有效期內。既有實庫案例固定時鐘，兩條連線在更新前會合，只證明單次消耗與固定邊界。下列條件未經實測，不先判定通過或已發生事故。

1. **分開驗兩種期限。** 在另行核准的隔離環境，以合成帳號分別驗證信箱和重設。記錄應用程序、資料庫時鐘的一致性與精度。驗證截止點為建立時間加 24 小時，重設採簽發時所定的 1 小時到期點。恰好到期即失效。
2. **證明真的跨過期限。** 連線甲只鎖住目標列，不更動狀態。連線乙在有效期內開始，必須證明其條件更新在到期前已進入資料庫等鎖。確認時間已達或超過截止點才釋放甲。時間自然推進，保留去識別的開始、阻塞、截止、解鎖及結果時間軸。未等到鎖、只在雜湊中過期或單純逾時都不足以核銷。
3. **核對結果與對照。** 兩種逾期更新都須拒絕、零列變更，驗證狀態與重設前的登入資料不變，憑證不得被當作成功消耗，逾期重播仍拒絕。另以足夠餘裕於到期前解鎖，應僅一次成功，重播失敗。若逾期仍成功、時間前提不明或證據不足，會員繼續暫停，交主審另裁。

### 平台與營運共同放行

- **B2** 核各程序與資料庫時鐘、正式前後端網址、寄件服務與寄件人。以遮罩證據核對入口代理、快取、應用、錯誤追蹤與投遞明細，包含舊查詢參數、請求本文、授權標頭、來源網址及轉址，均不得留下憑證與個資。應用層固定錯誤分類不能代簽外層。
- **B3／P10** 核未收信、拒收、結果不明、過期及帳號已建但未驗證時的查核、身分確認、恢復、補寄權限、交班與升級。現版不自動重寄。若決定暫停會員，另須證明前後端、舊連結、收藏、登入及既有工作階段都無可用入口，無讀寫、寄件或快取殘留，且公開詢價可用。

<a id="rc0-05"></a>

## RC0-05｜最新發布關卡與三線移交

| 關卡 | 狀態 | 尚缺或移交結果 |
| --- | --- | --- |
| HARDENING-01～03、READINESS-01、FIX-01 | 已結案 | 保留 [WR-04 核對](release-hardening-01-verify.md)與 [RH3-05 隔離證據](release-hardening-03-verify.md)。WR-04、RR-B01、RR-B02 均 CLOSED。 |
| C0／R0／C1 | C0 預整合交付，R0 未結案，C1 HOLD | 最終候選須合併三線證據、精確版本及影響審查，逐案核銷後由總監完成獨立主審。 |
| D01／D02 · 資料庫 | **只準備，未執行** | AP-R23 的 M2／M3 隔離通過。M4 等 P01 正式唯讀授權與分類。M5 等 M4 完成、P02 及還原條件成立。 |
| D03／D04／D07 · 平台與來源 | **只準備，未執行** | MR-04 映像、MR-06 快取及來源、正式 MR-05／09、正式 WR-01～03 均待環境。正式唯讀、隔離操作、外部探測與清除須分開授權。 |
| D05／D06 · 撤回與容量 | 參數及正式證據待核 | [FINAL-01～03](release-readiness-01/contracts.md) 的權威發行、防倒退、全站撤回、連線及流量預算待核。含跨副本、停機、強制中斷與接手。 |
| D08 · AP-R20 | 切換暫停 | 倉外呼叫端待確認，純狀態無版本相容仍在。完成責任人、觀察窗及遷移證據後另核全面切換。 |
| D09 · 品牌與旗艦 | **CONTENT_HOLD** | 待核真實聯絡、品牌事實、作品與可售定價、實拍授權及開場基準差異。本輪不動首頁開場與 H02。 |
| D10 · 營運與會員 | 人員與演練待核，M-01 正式開放 **CONDITIONAL HOLD** | 詢價值班、逐封對帳、補寄、撤權、事故處理及[會員契約](#rc0-04)待簽認。 |
| D11 · M6 正式資料變更 | **FINAL HOLD** | 須另核精確版本、M4／M5 證據、停寫、保留、回退、操作者及窗口。 |
| D12 · 合併申請、主線與部署 | **FINAL HOLD** | 待最終主審、C1、實際映像及設定、自動檢查、發布與回退窗口，逐步另核。 |

### 三線均已備料，等待董事長參數

沿用[既有三線備料表](release-fix-01/b-lines.md)及下列操作包。各線收到所需參數與具體生效授權後，依前置條件分別辦理，無須等十項同時填完。未代填、未重製操作包，未對外送件。

| 線別 | 狀態 | 待核參數與本輪交接 |
| --- | --- | --- |
| [B1 資料庫](release-readiness-01/database.md) | `WAITING_CHAIRMAN_PARAMETER` | P01、P02。Prisma tree 及兩版遷移摘要已核對，沿用既有參照，不代表已查正式庫或已還原。 |
| [B2 平台](release-readiness-01/platform.md) | `WAITING_CHAIRMAN_PARAMETER` | P03、P04、P06、P07。新來源固定為 `7d8afe1`，取代操作包範例的 `bf31548`。建置授權先於映像摘要，PL-02 驗收再核實際產物。 |
| [B3 營運](release-readiness-01/operations.md) | `WAITING_CHAIRMAN_PARAMETER` | P05、P08、P09、P10。接收 RF-02 的可售狀態與公開價格規則、RF-03 的技術結果及正式會員放行條件。 |

**需要決定**　沿用[董事長集中確認單 P01～P10](release-readiness-01.md#需要決定一次集中確認)。優先 P01 正式庫唯讀範圍、P03 隔離資源、P04 平台唯讀範圍。P08 外部端、P09 真實品牌與作品、P10 營運責任可同步確認。P02 備份還原、P05 撤回、P06 容量、P07 外部來源依證據核定。參數到齊也不解除 D11／D12。

**STOP／WAITING**　沒有新的董事長具體授權即停止自主接續，不自動開第 18 輪。H02 沿用獨立授權，三維研發及外部生成服務未啟動。
