# AP-R23　保留歷史、向前補正

2026-12-19 核准範圍為 M2 候選與 M3 隔離驗收。**正式庫結構未知，M4～M6 均未核准。** 在完成基線核對與正式裁定前，不得讓部署流程自動套用本候選。展示庫的暫存 DDL 不能作為 migration 完整的證據。

## M2　補正範圍

起點為 `758e4cb` 的 [M1 漂移清單](independent-review.md#ap-r23m1-漂移清單)與 [S 級契約第 4 節](s-level-contracts.md#drift)。保留 [原始 init](../../apps/backend/prisma/migrations/20260428093949_init/migration.sql)、migration lock 和 [現行模型](../../apps/backend/prisma/schema.prisma)，只追加 [20261219000000_ap_r23_forward_fix](../../apps/backend/prisma/migrations/20261219000000_ap_r23_forward_fix/migration.sql)。原有 7 張表與現行 11 張表共有 5 張，另有舊版專屬 2 張、現行專屬 6 張。Prisma 自管的 `_prisma_migrations` 另計。

| 項目 | 本候選的處理 |
| --- | --- |
| 舊庫保護 | 單一交易，限定目前 schema 為 `public`，核對 7 張 init 表的名稱集合，排除 Prisma 歷史表。已有新表、混合結構、缺表時中止。這項檢查未涵蓋完整欄位或相依物件，不能取代 M4。 |
| 鎖與空庫路徑 | 鎖住商品、兩張快照表及詢價至交易結束，鎖等待上限 5 秒。若 RLS 會過濾資料，`row_security = off` 會令查核失敗。三張舊表全空才依相依順序移除並退役舊 `PriceType`，不產生封存區，不使用 `DROP … CASCADE`。 |
| 帶資料路徑 | 商品或快照任一有列時，將原 `products`、`snapshot_metadata`、`product_public_views` 及舊 `PriceType` 移入 `ap_r23_legacy`，撤銷 PUBLIC 對該 schema 的權限。保留原欄位、原值、索引、主鍵及快照外鍵。已有同名封存區即中止。 |
| 新商品表 | 兩路均按模型建立空的 `public.products`，退役 7 個舊欄位和 3 個舊索引，加入 `priceMin`、`priceMax`、`imageUrl`、`isAvailable`。舊商品都留在封存區，不轉成作品、不自動上架。 |
| 列舉與詢價 | 在交易內建立新的 `PriceType`、`InquiryStatus` 型別，避開 `ALTER TYPE ADD VALUE` 未提交即使用的限制。舊狀態按文字原值轉型，保留 JSON。新狀態依模型排序，`newInquiry` 對應資料庫的 `new`。新增 10 欄及類型索引，`products` 可空且沒有預設值。舊詢價新增的 `inquiryType`、`needsShipping` 會套用 `artwork`、`false`，正式資料的業務含義須另核。 |
| 新增物件 | 加入 `WorkPriceType`、`WorkStatus`、`InquiryType`，建立 `works`、`work_images`、`categories`、`campaigns`、`members`、`favorites` 及模型指定的主鍵、索引與兩條收藏外鍵。 |
| 保持原狀 | 保留訂單、序號、outbox 及 `OrderStatus`。不增設圖庫、詢價、訂單的關聯外鍵，也不變更 outbox 唯一性政策。 |

**資料保留與應用可見性要分開驗收。** 空庫重建不留舊物件。升級庫的 `public` 須等同模型，封存區則是有意保留的額外資料。應用原先讀取 `public.products` 的查詢不會再看到舊列。封存不等於已完成商品轉換或權限隔離，既有授權、檢視表、跨 schema 相依、備份與取回機制須另核。正式庫只要有舊資料，先列 `DATA_MAPPING_REQUIRED`，不能靠空 diff 放行。

## MG-08　選路與正式庫風險

優先採用可重現的向前遷移，在任何既有環境先嚴格核對起點。補正只有「三表全空」及「連同舊值封存」兩條明確路徑。下表比較已存在目標物件時的處理。

| 路線 | 可用條件 | 主要風險與取捨 |
| --- | --- | --- |
| 依存在性分支執行 DDL | M4 已證明每種起點，逐物件檢查型別、預設值、索引、約束及資料，逐分支演練 | `IF NOT EXISTS` 只依名稱跳過，不能保證同名表、列舉順序、唯一索引或外鍵正確。混合狀態易漏修，且仍需排他鎖與資料轉換。本候選只接受指定的表名集合，執行前仍須嚴格核對各項定義。 |
| 核實後用 `migrate resolve --applied` 登記基線 | 僅限已證明每筆缺少的遷移效果均已存在、最終差異為空、歷史與額外物件已查核，且 M5 已在副本驗證 | 只登記歷史，不會建立或修改業務物件。可避免重建既有表和重寫資料。錯誤登記會讓後續部署誤信缺漏已補正。 |

**建議依 M4 證據分流。** 下列為 M6 決策規格，不授權現在連線、寫入歷史或套用 SQL。

1. **已符合最終模型。** 若兩筆都已成功登記且校驗相符，無須操作。若只有 init 已成功登記，只登記缺少的補正。若完全沒有歷史，先核實這是同一條演進路徑，再依序以 `prisma migrate resolve --applied 20260428093949_init` 和 `prisma migrate resolve --applied 20261219000000_ap_r23_forward_fix` 建立整段基線。中間禁止自動部署。每步查歷史，最後核對 `migrate status`、實庫 diff 與應用讀寫。
2. **嚴格等於 init。** 先核實 init 的歷史，有缺漏只可為經證實的 init 建基線。確認三張高風險表為空，或另核封存、取回與舊商品可見性方案。舊詢價分類、鎖表時間和復原演練均通過，才考慮套用補正。不可先把補正登記為完成。
3. **部分符合、歷史衝突或保護條件不成立。** 停止。不得直接跳過、覆寫 checksum 或改歷史檔。先在副本釐清額外欄位、資料轉存、舊圖陣列、`hidden`、上下架語意及快照保存方式，提出獨立補救方案。不可把 `hidden` 自動轉成可詢價或把未發布商品設為可售。

## M3　Claude 非作者驗收

由 Claude 在本機隔離 PostgreSQL 18.7 執行 [rebuild-migrations.mjs](../../apps/backend/acceptance/rebuild-migrations.mjs)。需專案相依套件、本機 Prisma engine、已產生的 Prisma Client 與 Edge。管理角色需有建立及回收角色、資料庫的權限。沿用 `run-pg.mjs` 的隔離端點 `127.0.0.1:54329`，同時檢查伺服器回報的 IP、連接埠及版本 `180007`。不符就停止，不能為通過驗收而改指其他庫。

在專案根目錄使用 PowerShell，`$adminFile` 由執行者事先設為獲准的本機管理連線檔路徑。檔案格式與 `run-pg.mjs` 相同，命令列只放檔案路徑。不要貼出檔案內容、將它加入版控或傳入完整連線字串。

```powershell
$env:YY_APPROVED_LOCAL_PG = 'AP-R23-disposable-only'
try {
  node apps/backend/acceptance/rebuild-migrations.mjs "$adminFile"
  if ($LASTEXITCODE -ne 0) { throw "M3 未通過，結束碼 $LASTEXITCODE" }
} finally {
  Remove-Item Env:YY_APPROVED_LOCAL_PG -ErrorAction SilentlyContinue
}
```

為沿用 C4-A 的角色、端點、空庫與子程序防誤連檢查，fresh 固定用 `yongyu_r5_acceptance` 與低權限角色 `yy_r5_test`，不可與 `run-pg.mjs` 同時執行。upgrade、shadow、control 使用本次隨機前綴。任何同名資源已存在都拒絕啟動。四庫由 `template0` 建立，先核對空庫與身分，再由一次性角色執行。管理憑證不進子程序，原始日誌不輸出。[專屬 Prisma 設定](../../apps/backend/acceptance/prisma.rebuild.config.ts)限定回環位址和庫名，不載入開發設定。全程不用 `db push` 或 seed。

| 編號 | 腳本與驗收證據 |
| --- | --- |
| MG-01 | [verifyInit](../../apps/backend/acceptance/migration-baseline.mjs) 在連線前及驗收結束時核原文 SHA-256。M1 的 Windows CRLF 為 `cb689ee8a15cfec3be97527519ecf600f9d2aa32299c6b5fdb68fdb6b8429c23`，同版 Git LF 為 `9e225b36fdfa163e8b97b22fc0668a3242850721053d410ffc802910951f0c44`。其他位元組變化均失敗。 |
| MG-02 | A 路 fresh 空庫只用 `migrate deploy` 套完整目錄。核對所有 migration 的名稱、checksum、完成且未回滾狀態。 |
| MG-03 | 獨立 shadow 庫重播 `migrate diff --from-migrations prisma/migrations --to-schema prisma/schema.prisma --exit-code`。另對 fresh、upgrade 各跑 `migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code`。三次均須為 0。Prisma 7.10.1 的 `--to-schema` 對應舊版 `--to-schema-datamodel`。 |
| MG-04 | B 路 upgrade 由 init 與 lock 的逐位元副本先跑 `migrate deploy`。在 7 表加入 [10 筆合成資料](../../apps/backend/acceptance/migration-fixtures.mjs)，涵蓋 `hidden` 商品、成對快照、三種詢價狀態、空與非空 JSON 陣列、訂單、序號、`processed` 及 `unknown` 事件。切回完整目錄再跑 `migrate deploy`，逐值比對所有舊欄位、驗證舊快照外鍵及無自動上架，另驗新單狀態為 `new`、未填的 `products` 為 SQL NULL。 |
| MG-05 | control 是唯一套用 `--from-empty --to-schema … --script` 的庫。以同版 PostgreSQL 的唯讀目錄逐項核對 fresh、upgrade 的表、欄、型別、可空性、enum 值與次序、預設值、約束、索引。比對整份有序結果，再留各類數量與指紋。control 的 DDL 不進 A、B 兩庫。 |
| MG-06 | 在仍為空白業務資料的 fresh 執行 [C4-A Vitest](../../apps/backend/acceptance/inquiry.pg.ts)，覆蓋詢價交易及重試、作品下架、會員登入、收藏重複新增／隱藏／取消、通知與跨程序認領、Edge 後台登入。郵件僅用本機收件器或測試替身。再由另一連線確認實際在 fresh 留下詢價、會員、下架作品及已處理事件。 |
| MG-07 | B 路先建立同名測試檢視表，要求在封存與欄位變更後因撞名失敗（`42P07`）。回滾後原表、10 筆資料、init 歷史與封存區狀態必須完整復原。移除測試檢視表後才正式驗升級。升級後重送候選須被拒。部分套用或失敗紀錄依下節處置。 |
| MG-08 | 見上方兩方案比較。只在 control 刻意移除 `adminNote`，另以記憶體內錯誤 checksum 做反例，分別必須拒絕為 `SCHEMA_DRIFT`、`HISTORY_MISMATCH`。腳本沒有自動基線登記。 |
| MG-09 | 成功或失敗均逐項收回本次建立的四庫、角色及 init 暫存副本，再查目錄確認無殘留。清理失敗不得判通過。 |
| MG-10 | 由非作者 Claude 在核准的本機實跑，留存分支與 commit、執行人、時間、PG 與 Prisma 版本、各階段結果、三次 diff 結束碼、結構指紋及清理核對。腳本成功訊息無法替代非作者紀錄。 |

diff 回傳 2 表示有差異，1 表示執行錯誤或其他驗收失敗。清理失敗優先判為 1。若遇硬終止、管理連線中斷或仍有連線占用，由環境負責人用本次前綴與固定名稱確認實際所有權，禁止廣泛清庫。

### MG-06 在 Windows 啟動 Edge 的目錄設定

Claude 複驗 `0de5f20` 時，MG-06 的 Vitest 子程序以結束碼 1 退出。C4-A 會透過 `apps/frontend/tests/site/run.mjs` 啟動真實 Edge，將 Windows 使用者目錄全部改指 `.hub` 會使這一步失敗。Claude 用暫存副本只還原三個目錄變數後，MG-01～09 全部通過。

只有 MG-06 的 Vitest 呼叫啟用 `keepUserDirs`，沿用父程序的 `USERPROFILE`、`APPDATA` 與 `LOCALAPPDATA`。Prisma 子程序仍將這三個目錄指向 `.hub`。所有子程序的 `HOME`、`TEMP`、`TMP`、`TMPDIR` 也維持在 `.hub`。正式修補版本須由 Claude 重跑 MG-10。

### 既有環境的唯讀核對入口

M3 只在一次性庫跑下列 SQL。**M4 另核後**才可在已確認目標的唯讀工作階段執行，避開同期 DDL 或歷史寫入。兩支均以唯讀交易、鎖等待上限與查詢逾時執行，不連外、不改表、不跑 shadow。

1. 執行 [inspect-migration-baseline.sql](../../apps/backend/acceptance/inspect-migration-baseline.sql)。比對 `public` 每一項定義與 `fingerprint`，記錄版本、歷史表及封存區是否存在。使用同 PostgreSQL 版本、同候選的隔離 init 與 control 結果為對照。跨版本的目錄表示法可能不同，差異須逐項解釋。
2. 僅當 `has_history` 為真才執行 [inspect-migration-history.sql](../../apps/backend/acceptance/inspect-migration-history.sql)。逐筆核對同版原始 SQL 雜湊、缺漏、重複及完成狀態。歷史表缺失要記為待核，禁止自動補登。
3. 限定回報差異物件及分類，不轉貼原始結果。另核資料量、舊狀態對應、相依與權限。欄位次序不納入 Prisma 語意比對，封存區另驗。相符的指紋無法證明業務資料正確，也不代表正式遷移已核准。

## M4～M6　另案核准與回滾

| 階段 | 待核事項與停止條件 |
| --- | --- |
| M4 唯讀盤點 | 另核唯讀範圍及操作者。查版本、schema、搜尋路徑、歷史表有無、名稱、checksum、失敗及回滾狀態。將結構與 init、完整鏈及模型比對，另查檢視表、觸發器、函式、擴充、權限、RLS、外部讀取者及 Prisma 未涵蓋物件。只回報彙總數量，核對商品舊欄位、快照、狀態分布與資料保留要求。不可在正式庫執行 shadow 重播。 |
| M5 備份復原演練 | 另核備份與副本範圍，驗證可還原業務資料、歷史、權限及相依物件，記錄備份時間點、可接受資料損失與復原時間。於隔離副本走選定路線，量測詢價改型別的重寫、索引重建、排他鎖、磁碟與停寫時間，演練切回並核對資料及應用流程。 |
| M6 正式裁定 | 董事長另核精確版本、路線、操作人、維護窗口、寫入凍結、可回復備份與中止門檻。執行後驗歷史、空 diff、舊資料、作品、詢價、會員收藏及通知流程，留存遮罩紀錄。缺核准、證據或可行復原路徑就停止。 |

**回滾界線**

- 候選尚未執行時可暫緩納入發布。M3 只回收本次一次性資源，不更動其他庫。
- SQL 失敗時，交易在回滾或斷線後撤銷 DDL。Prisma 可能另留失敗紀錄，先驗證實際結構和歷史。只有確認已回復且經核准，才評估對該筆失敗紀錄使用 `migrate resolve --rolled-back` 後重試。
- 若 SQL 已提交或誤登記基線，立即停止後續部署及寫入。成功紀錄不能靠 `--rolled-back` 撤銷。依演練結果還原到新隔離庫、核對切換點後的寫入與通知去重，再經核准切回，或採另審的向前修補。不得直接刪歷史、重置正式庫或用反向刪表救援。
