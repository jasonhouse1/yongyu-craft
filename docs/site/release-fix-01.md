# 永裕工藝｜第 16 輪發布阻塞定向修補

WO-SITE-RELEASE-FIX-01 · AUTH-SITE-RELEASE-20261219-01 · 2026-12-20 · `hub/site-autopilot`

**作者本機檢查通過，正式發布與會員放行仍暫停。** RF-04 交 Claude 在同版執行。RT-01、RT-02 的隔離實庫單數和事件增量、後台價格實庫回讀、會員兩連線消耗均須補證。作者未接觸連線檔或實庫。下表的預期值不能用來核銷。

## 版本與範圍

| 項目 | 版本 |
| --- | --- |
| 文件基準 | `2199ab48ee54d4d107f17c1dec87f8c7b26f39b3` |
| 修補前受驗程式 | `bf31548a264dc817cc2ca7ca1a0fabb5dbf8be04` |
| RF-01 詢價 | `cdd5f99ae4cc45d0510c4b85675532e28568627e` |
| RF-02 價格 | `b2eba7511b0f194f137d5a3a16bd9d6f51df046e` |
| RF-03 會員 | `831493aabeb224317dd1dad317751b7c0c7833a9` |
| **受驗程式與定向驗收器** | **`7d8afe10e762e65f455c8a0faaf1e346bec6cf53`** |

如另有純文件提交，以 `git diff --exit-code 7d8afe1 HEAD -- apps` 及 `git status --short -- apps` 核對程式版本與工作樹。兩者均應無差異。程式或驗收器若再變動，另列精確版本及受影響案例。

前次證據見[獨立審查](release-readiness-01/review.md)與[發布準備總表](release-readiness-01.md)。本次三案均依合成資料或程式路徑判定，未證實有正式顧客事故。資料庫、平台、營運三線由另一工作線交付，不在本頁代簽。D01～D04、D07 未執行，D11、D12 維持最終暫停。未代填 P01～P10、未進入路線 C。無新增依賴、真實郵件、外部服務或費用。

## RF-01｜未確認收件時沿用首次作品關聯

**原反例 RR-B01**　作品查詢暫時失敗，帶原網址送出一般詢價，建單成功但回應遺失。重整後作品恢復，舊版把首次無作品改成有作品，後端正確回 409。顧客再按另送才由 1 單 2 事件變成 2 單 4 事件。前次重現使用記憶體替身。

[表單](../../apps/frontend/app/inquiry/_components/InquiryForm.tsx)先鎖住送出，讀完[原紀錄](../../apps/frontend/app/inquiry/_components/attempt.ts)後才開放。新表單才取當頁作品。未完成紀錄沿用原識別及原作品編號或明確空值，名稱與回執只在編號吻合時顯示。沿用同分頁 30 分鐘保存期及既有四欄，不保存姓名、信箱、電話、需求或選擇的詢價類型。使用者仍需重填相同內容與類型。儲存受阻只保障同頁重試，結果不明時明示勿重整。

| 案例 | 作者實測結果 | 證據範圍 |
| --- | --- | --- |
| RT-01 | 首次無作品，收件後中斷，重整時作品恢復。仍無作品、一般詢價，原識別、回執編號和時間相同 | 瀏覽器與回環 HTTP 通過，實庫待驗 |
| RT-02 | 首次客製作品，回應遺失後下架。依提示重選客製，仍送原編號並取得原回執 | 瀏覽器與回環 HTTP 通過，實庫待驗 |
| RT-03 | 同網址由甲改指乙，送出仍為甲，畫面與回執不顯示乙 | 元件通過 |
| RT-04 | 明確空值與舊欄位缺失分流。舊紀錄僅一般範圍或明確改送一般可還原。其餘只提示未確認，須明確另填新需求 | 元件與儲存讀回通過 |
| RT-05 | 同識別改內容仍拒絕，直接觸發表單提交不會換識別 | 元件與詢價交易替身通過 |
| RT-06 | 明確點另送才換識別。已收件可另填，作品確定不可用後改送一般也可重試 | 元件與瀏覽器通過 |
| RT-07 | 首屏欄位及送出鎖定。停用分頁儲存時提示留在本頁，快速重送只發出一次，失敗後同頁沿用識別 | 伺服器標記與元件通過 |
| RT-08 | 原作品、換件、一般詢價、下架及改送一般的提示、選項、送出內容與回執相符 | 元件與瀏覽器通過 |

### 單數與通知事件

[共用瀏覽器步驟](../../apps/frontend/tests/site/release-retry.mjs)先取得真實 HTTP 201，再阻斷送回網頁的回應。同分頁重整，重試必須再次 201 且回執相同。作者使用應用程式的詢價路由與記憶體交易替身。[隔離驗收](../../apps/backend/acceptance/release-retry.pg.ts)改接實際作品與詢價路由，每步查資料庫，確認原關聯、詢價類型、每單工作室與顧客事件各一，兩筆均待處理。只計入詢價事件，排除作品瀏覽事件。不啟動投遞程序。

| 案例及步驟 | 作者替身增量（單／事件） | 替身累計 | 實庫預期增量 | 實庫實測增量 | 實庫實測累計 |
| --- | --- | --- | --- | --- | --- |
| RT-01 首送 | +1／+2 | 1／2 | +1／+2 | | |
| RT-01 恢復後核對 | 0／0 | 1／2 | 0／0 | | |
| RT-02 首送，另一筆合成需求 | +1／+2 | 2／4 | +1／+2 | | |
| RT-02 下架後核對 | 0／0 | 2／4 | 0／0 | | |

兩案各自預期 1 單 2 事件。表中第二案累計包含前一案。實庫欄空白表示未取得證據。

## RF-02｜公開價格欄位

**原反例 RR-B02**　後台只切換模式時舊值仍在，原公開映射在詢價制及停售時送出舊固定價，改區間後仍同時送出三欄。[共用投影](../../apps/backend/src/modules/work/public-price.ts)只建立允許的欄位，作品與相容商品共用。原價仍留在後台。相容商品只驗映射，未新增公開路由。

| 案例 | 輸入 | 公開金額欄位實測 | 結果 |
| --- | --- | --- | --- |
| PRC-01 | 固定轉詢價，舊價仍在 | 無 | 通過 |
| PRC-02 | 固定轉有效區間 | 僅 `priceMin`、`priceMax` | 通過 |
| PRC-03 | 區間轉有效固定 | 僅 `price` | 通過 |
| PRC-04 | 暫不販售或供應狀態不明 | 無 | 通過 |
| PRC-05 | 無效幣別、非正數、非有限數、超出精度或範圍、缺上下限或倒置 | 無 | 通過 |
| PRC-06 | 列表、精選、識別碼及網址別名詳情、相容商品列表與兩種詳情 | 依上表。搜尋、相關作品及收藏均無三欄 | 路由與映射通過 |
| PRC-07 | 首頁、型錄、詢價制詳情、有效固定價詳情，各取 HTML、RSC、預取 | 12 份回應均無三組未核准金額。正對照顯示有效固定價，詳情含分享標記 | 本機 Next 與後端 HTTP 通過 |
| PRC-08 | 未授權讀取、授權切換三種模式及後台回讀 | 未授權 401。僅寫模式，原三欄可讀 | 路由替身通過，實庫回讀待驗 |

與 [workOffer](../../apps/frontend/lib/workOffer.ts) 核對，供應須明確為真，幣別去首尾空白、轉大寫後須受支援。有效金額大於零、小於一百億，至多兩位小數，區間上限可等於下限。後端另在十進位數轉換前檢查精度。測試採 [公開價格案例](../../apps/backend/tests/public-price.test.ts)、[網頁輸出](../../apps/frontend/tests/site/release-price.mjs)及[定向實庫回讀](../../apps/backend/acceptance/release-price.pg.ts)。網頁檢查使用隔離開發伺服器，未驗正式映像、快取或平台。

## RF-03｜會員期限、一次消耗與寄件提示

**原缺口 M-01**　驗證信標示 24 小時，舊驗證路由沒有期限檢查。驗證、重設皆先查再依會員編號無條件更新，寄件設定空缺時前後端仍可能宣稱已寄。前次為靜態發現。

**建立時間依據**　核對倉內產品程式、種子及遷移。唯一簽發點為 [register](../../apps/backend/src/modules/member/member-auth.controller.ts) 的建帳寫入，先完成密碼雜湊才產生驗證憑證，同筆新增會員且未指定建立時間。[Member 模型](../../apps/backend/prisma/schema.prisma)第 210～225 行定義 `createdAt @default(now())`，補正候選的 members 建表亦使用資料庫時間。驗證只清空，忘記密碼只簽發重設憑證，個人資料更新不寫建立時間。倉內展示資料直接建已驗證會員，未帶驗證憑證。未發現正式匯入或重發路徑。本判定限本版程式。若另有倉外匯入、重發或時鐘不一致，維持暫停並另審獨立期限，不可沿用本判定。

[消耗邏輯](../../apps/backend/src/modules/member/member-credentials.ts)對不唯一的憑證欄位最多查兩列，零列或多列拒絕。成功須由同一條條件更新匹配會員、原憑證與有效期，驗證另核未驗證狀態。命中一列才成功。重設在密碼雜湊後再次判期，清空憑證及期限。時間比較以應用時鐘為準，驗證另排除未來建立時間。

| 案例 | 作者實測結果 | 尚待查核 |
| --- | --- | --- |
| MEM-01 | 24 小時前 1 毫秒可用，恰好到期、逾期 1 毫秒及未來建立時間拒絕 | 前三個時間點待實庫 |
| MEM-02 | 同一驗證憑證並行，替身 1 勝 1 敗，再用失敗 | 兩條實庫連線待驗 |
| MEM-03 | 空、格式錯誤、未知、已消耗及多列歧義均拒絕。舊驗證信仍可處理 | 消耗後重播待實庫 |
| MEM-04 | 簽發後 1 小時到期，恰好到期即拒絕。雜湊途中到期失敗，替身並行 1 勝 1 敗 | 兩條實庫連線與勝方結果待驗 |
| MEM-05 | 缺寄件授權、寄件人或前端連結設定時兩入口均 503，不查會員、不建帳、不發重設憑證 | 未驗真實服務設定 |
| MEM-06 | 明確拒收、呼叫拋錯、結果不明及未落定時不宣稱寄出。每次僅呼叫一次，停機仍追蹤未完成工作 | 未對外寄信 |
| MEM-07 | 忘記密碼先回中性訊息。帳號存在、不存在及背景查詢失敗的狀態與本文一致 | 未測正式平台 |
| MEM-08 | 會員歷史無權限 401、已登入 403，收藏限本人與已發布。解析失敗、資料庫及寄件例外僅固定分類。新連結不帶憑證進入請求網址或來源網址 | 外層日誌遮罩仍待平台證據 |

新驗證信與重設信把憑證放在網址片段，網頁讀取後清除，經 POST 本文送出。驗證要由收件者確認。舊驗證與重設連結仍相容，舊查詢參數可能已到達外層代理。正式放行前須證明查詢字串、請求本文、授權標頭、例外及投遞明細均不記錄個資與憑證。前後端須配套驗收。缺設定不建帳，設定齊備後若投遞失敗，帳號可能停在未驗證；不自動重寄，不假定已有恢復機制。由營運核定未收信處置。

[並行驗收](../../apps/backend/acceptance/release-member.pg.ts)固定應用時鐘以重現毫秒邊界，兩筆互動交易核對不同資料庫程序，兩者均通過預查、抵達條件更新才放行。核對重播失敗、憑證清空及只有勝方密碼可用。不得回傳任何憑證或雜湊值。

| 項目 | 作者替身成功／拒絕 | 實庫預期成功／拒絕 | 實庫連線數 | 實庫成功／拒絕 | 讀回及重播 |
| --- | --- | --- | --- | --- | --- |
| MEM-02 驗證 | 1／1 | 1／1 | | | |
| MEM-04 重設 | 1／1 | 1／1 | | | |

**會員放行仍暫停。** 若建立時間前提不成立、並行複驗失敗或無法證明外層遮罩，另案審核暫停會員。可驗證的替代方案須同時封鎖前端所有會員頁面與登入、收藏入口，後端所有會員方法、舊信件、重設入口及已登入工作階段。匿名及既有登入身分直連均須被拒，無讀寫、寄件及快取殘留，公開詢價仍可用。本輪未執行停用。

## RF-05｜受影響回歸與作者檢查

| 範圍 | 結果 |
| --- | --- |
| 前端型別與整站規則 | `tsc --noEmit`、`eslint .` 均結束碼 0 |
| 表單與詢價交易 | 12 項表單、12 項交易鏈通過。含同識別、衝突、等鎖後重查、事件回滾與兩封通知 |
| 公開展示及媒體 | 19 項作品顯示與分享、3 項媒體存取通過 |
| 本機瀏覽器 | `release-retry`、`inquiry-detached`、`release-member` 通過。會員頁使用攔截的本機回應 |
| 後端 | 離線 Prisma 產生、產品與驗收器兩份型別檢查通過。Vitest 共 8 檔 38 項通過，含 4 項價格、9 項公開媒體、7 項會員修補、2 項會員隱私收藏、11 項管理詢價、2 項分流、2 項媒體權威、1 項版本寫入 |
| WR-04 及不變範圍 | 管理路由與版本 SQL 契約通過。管理寫入、詢價後端、通知交易、Prisma 結構與遷移、正式素材清冊、首頁開場未改。沿用[前次非作者等鎖證據](release-hardening-01-verify.md)，未重跑無關的舊實庫全套 |

### 作者重現指令

在 `apps/frontend`，使用既有本機相依。測試的暫存目錄指向工作樹內的 `.hub`。

```powershell
$env:TEMP=$env:TMP=$env:TMPDIR=(Resolve-Path ../../.hub).Path
$env:NEXT_TELEMETRY_DISABLED='1'
node node_modules/typescript/bin/tsc --noEmit
node node_modules/eslint/bin/eslint.js .
$env:TSX_TSCONFIG_PATH='./tsconfig.test.json'
node --import tsx --test tests/inquiry-a11y.test.ts tests/site/inquiry-chain.test.mjs
Remove-Item Env:TSX_TSCONFIG_PATH
node --import tsx --test tests/work-presentation.test.ts tests/work-metadata.test.ts
node --conditions=react-server --import tsx --test tests/media-access.test.ts
node tests/site/run.mjs release-retry inquiry-detached
node tests/site/run.mjs release-member
```

在 `apps/backend`，產生客戶端僅用驗收設定的無效本機端點，測試設定指向空白設定目錄。

```powershell
$env:TEMP=$env:TMP=$env:TMPDIR=(Resolve-Path ../../.hub).Path
$env:CHECKPOINT_DISABLE='1'
$env:PRISMA_HIDE_UPDATE_MESSAGE='1'
node node_modules/prisma/build/index.js generate --config acceptance/prisma.pg.config.ts
node node_modules/typescript/bin/tsc --noEmit
node node_modules/typescript/bin/tsc --noEmit -p acceptance/tsconfig.json
$env:YY_PRICE_PAGES='1'
node node_modules/vitest/vitest.mjs run tests/public-price.test.ts tests/public-media.test.ts
node node_modules/vitest/vitest.mjs run tests/member-release.test.ts tests/member-inquiries.test.ts tests/admin-inquiries.test.ts tests/inquiry-status.test.ts tests/inquiry-limits.test.ts tests/media-authority.test.ts
```

## RF-04／06｜非作者同版複驗及回填

交 Claude 在 `apps/backend` 執行，僅由核准人員在本機指定 `$approvedFile`。該變數為核准檔案路徑，禁止貼入內容或回報路徑。確認無其他驗收選擇器，入口會拒絕混用。只允許既有 AP-R10 回環隔離實例，在一次性角色與空庫套用當前結構並清理，不執行正式遷移。單項重試可選 `RF01`、`RF02` 或 `RF03`。

```powershell
$env:YY_APPROVED_LOCAL_PG='AP-R10-disposable-only'
$env:YY_FIX_CHECK='ALL'
node acceptance/run-pg.mjs $approvedFile
```

僅回填遮罩後的數字、狀態與證據索引。不得交付原始請求、連線資訊、會員資料或郵件。實庫計數與競爭結果填上方空欄，以下由非作者簽認。

| 版本與程式一致性 | 執行人／時間 | RT-01、02 回執與增量 | PRC-08 原值回讀 | MEM-01～04 期限與競爭 | 庫及角色清理 | 證據索引、差異及判定 |
| --- | --- | --- | --- | --- | --- | --- |
| | | | | | | |
