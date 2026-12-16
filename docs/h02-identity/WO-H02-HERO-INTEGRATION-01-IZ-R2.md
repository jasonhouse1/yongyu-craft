# WO-H02-HERO-INTEGRATION-01 · I-Z-R2 限定修補

依 WEB-GPT 裁定（Issue #56 留言 7779647565，2026-12-17）。執行基準 `bee6a93`；單 executor、原分支普通 push、免費 CI、隔離資料庫。
授權範圍僅四項：(1) h02-l 單一時間來源覆寫層；(2) 素材讀取 O_NOFOLLOW 加固；(3) uncertain 手冊修正；(4) 保留未驗證項與上線前門檻。**完成後 STOP**。

## 1. h02-l 候選覆寫層（R1 修補）

檔案：`apps/backend/prisma/staff-identity/h02-l.sql`（候選，**未凍結**）。

- **只覆寫** `identity.passkey_registration_begin(text,text)` 與 `identity.passkey_login_begin(text,text)` 的時間來源：先 `now_utc := clock_timestamp() AT TIME ZONE 'UTC'`（變數型別 `timestamp(3)`，與欄位精度相同），再以同一值寫 `created_at = now_utc`、`expires_at = now_utc + 5 分`（與 h02-f step_up_begin、h02-i add_own_begin 寫法一致）。
- **逐字保留**：簽名、回傳型別、LANGUAGE、VOLATILE、SECURITY DEFINER、`search_path = pg_catalog, pg_temp`、`lock_timeout = '3s'`、txn_guard、challenge_sweep、鎖序、邀請／員工檢查、未消耗上限 5、容量上限 10000、稽核原因、回傳值。
- **不動**：凍結檔 h02-c.sql、h02-b 的 CHECK、其他函式、ACL。`CREATE OR REPLACE` 保留 owner 與 ACL。
- **安裝時自我檢查**（檔內 DO 區塊）：覆寫前後 owner、ACL、prosecdef、proconfig、provolatile、proretset、回傳型別、語言完全相同；新本體不含兩次取時且為 `now_utc, now_utc + interval '5 minutes'`；yy_identity_svc 仍可執行；PUBLIC／yy_app 不可執行。
- **相容性**：只依賴 h02-c 的資料表與 h02-b..c 的輔助函式；與 h02-j、r4–r7 互不依賴；可重複執行。

### 安裝契約（更新）

1. 連線 A（`SET ROLE yy_identity_owner`、`identity.deployment_env`）：h02-b → c → d → e → f → g → i → k → **l**
2. 連線 B（`SET ROLE yy_owner`）：r4 → r5 → r6
3. 連線 A：h02-j
4. 連線 B：r7-h02
5. 管理者：REVOKE CREATE ON public FROM yy_media_publisher；GRANT yy_identity_keyread TO keyread 登入；資料庫層 deployment_env；site_media_settings.environment

CI 中所有安裝點（`h02-ci-lib.mjs` INSTALL、`id-int-pg-acceptance.mjs`、`entry-e2e-pg.ts`、`r7-check.mjs`）皆已依此順序；`INSTALL_FROZEN`（不含 l）只用於新舊對照與 R1 凍結鏈觀測。

## 2. 素材讀取 O_NOFOLLOW 加固（A-R01 提報項）

`src/entry-programs/hero/media-reader.ts`：
- `open(file, O_RDONLY | O_NOFOLLOW | O_NONBLOCK)`：lstat 之後若被換成符號連結，open 回 ELOOP → `media_not_regular_file`；被換成 FIFO 也不會阻塞（O_NONBLOCK）。
- **平台不支援 O_NOFOLLOW（例如 Windows）→ 拒絕讀取**（`media_platform_unsupported`），不以內容雜湊代替檔案隔離。正式與 CI 執行環境為 Linux（支援）。
- 每條開檔後的路徑（非一般檔、過大、讀取逾時、讀取中變動、雜湊不符、成功）都在 `finally` 恰好關檔一次。
- 測試：入口單元新增 3 項（注入檔案系統、所有平台執行）：平台不支援即拒絕且不開檔；open 一律帶 O_NOFOLLOW、ELOOP→拒絕、ENOENT→null；五種失敗各恰好關檔一次。原真檔案系統 3 項改為「需 O_NOFOLLOW 平台」執行（CI Linux 執行；Windows 本機略過）。入口單元 **39**。
- OS 唯讀掛載仍為上線前門檻 **P3**（未在 CI 驗證）。

## 3. uncertain 營運處理手冊（修正版，取代 I-Z-R1 §3）

**觸發**：入口輸出 `"uncertain": true`（`entry_status_undetermined`、`entry_no_result`、`process_deadline`、狀態查詢逾時）。

| 步驟 | 規則 | 期限 |
|---|---|---|
| 0 | **不得重送、不得重新申請權杖重做、不得改用另一入口**。記錄 jti、原操作（publish／rollback／takedown）、輸出原因碼、時間；不記錄權杖本體 | 立即 |
| 1 | **依原操作受眾查狀態**：publish／rollback → 以 `yy_media_entry_publish` 登入；takedown → 以 `yy_media_entry_takedown` 登入；執行 `SELECT * FROM site_media_entry_status('<jti>')`（status 是兩個入口登入各自矩陣內的唯讀函式；不得用 owner、他方入口或其他登入查，以免跨受眾） | 輸出後 1 分鐘內 |
| 2a | `executed` → 已成功；以回傳 auditId 對稽核表確認後結案 | — |
| 2b | `not_consumed` 且權杖仍在有效期內（exp−iat ≤ 60 秒）→ 只可用**同一張權杖、同一入口、同一參數**重送一次；之後仍 uncertain → 回步驟 1，不再重送 | 權杖到期前 |
| 2c | `expired` → 確定未執行；回正常流程重新申請（新 step-up、新權杖） | — |
| 2d | `in_progress` → **未確認，不得重新執行**；每 5 秒再查，至多 3 次 | 15 秒 |
| 2e | `unknown`、查詢失敗、查詢逾時、或 2d 三次後仍 in_progress → **未確認，不得重新執行**；升級 | 見升級 |
| 升級 1 | DBA：查 `pg_stat_activity`／`pg_locks`（jti 處理中 advisory 7342、槽位鎖）、確認交易是否仍在或已回滾；結果回填步驟 1 | 15 分鐘內回應 |
| 升級 2 | `unknown`（系統查無此 jti 的簽發紀錄）→ 資安事件：保留輸出、通報 PO／資安負責人；暫停該員工的發布權杖簽發直到釐清 | 1 小時內 |
| 結案 | 只有 2a、2c、或升級後取得 executed／expired 確定狀態才可結案；結案紀錄含最終狀態與處理者 | — |

## 4. 保留事項（不列 PASS）

- **C-R01**：時間容差的真 PG 邊界（例如事件與消耗相差恰 1 秒、核定 issued 超前恰 5 分）**未在真 PG 驗證**；目前只有入口單元與 PGlite 預檢。
- **P1–P7 上線前門檻**（I-Z-R1 §4）全數保留：角色矩陣、秘密注入、素材唯讀掛載、Android 實機、壓力測試、uncertain 演練、雙 hostname 重跑。
- **F Android**：BLOCKED — DEFERRED（方案三），不列 PASS。
- R1 的觀測率（CI 0.005–0.011%）**不是正式環境失敗率估計**。

## 5. 候選 SQL（送獨立主審；正式凍結 HOLD）

雜湊以 `git show 9ed8843:<path> | sha256sum` 計算（h02-j／h02-k／r7-h02 與 I-Z-R1 登錄值相同、未變動；h02-l 為新增）：

| 檔案 | SHA-256 | 位元組 |
|---|---|---|
| `apps/backend/prisma/staff-identity/h02-j.sql` | `77505540e7a9c1b8893f8e357d1a4ca31096becad03ed6d0478b3e073a87adf0` | 13182 |
| `apps/backend/prisma/staff-identity/h02-k.sql` | `51add243d34fcb7ac47db31f0468ee058858711ae9345ac9530aa23fd80f5da0` | 27223 |
| `apps/backend/prisma/staff-identity/h02-l.sql` | `d88e8fcbb8cb3c9fa04f016b7b92f163805cbed25e77580347c82dc5006650fa` | 7655 |
| `apps/backend/prisma/site-media/r7-h02.sql` | `f1cd07a6cb5ad901fc2c90350a026899497dde1befb172fb8fdfcac306a38ba0` | 31396 |

凍結 7 檔（h02-b..g、h02-i）與 r4／r5／r6：CI「H02 SQL 基線：凍結 7 檔、變動 0」。

## 6. CI 證據與 diff

程式修補 commit `9ed8843`（基準 `bee6a93`）；CI Run **49860653388**：六個 job 首跑全綠（identity PG18／PG16、same-cluster I-D PG18／PG16、r4 PG18／PG16）。

| 項目 | 結果 |
|---|---|
| H02-L 新舊對照（L00 甲乙安裝、L01–L06） | 8/8（甲乙各裝一次） |
| H02-B..I 全套（安裝含 h02-l） | B 103、C 53、D 41、E 39、F 46、G 31、I 30 全通過 |
| IA-R01 瀏覽器 | 9/9 |
| R1 診斷（凍結鏈觀測，非 gate） | 5/5；D2 兩次取時 11／17 per 200000、單一變數 0；D3 凍結函式 3／4 per 9000 |
| 入口單元（含 O_NOFOLLOW 3 項、Linux 真檔案系統 3 項） | 39/39 |
| I-D 跨行程 E2E／同庫 | 18/18、24/24 |
| r5／r6／r7 預檢 | 74、85、43 |
| 匯入圖守門 | 違規 0 |

diff（bee6a93..9ed8843）：10 檔、+362／−19——新增 h02-l.sql、h02-l-acceptance.mjs；修改 media-reader.ts、entry.test.ts、r1-challenge-diag.mjs、h02-ci-lib.mjs、三個安裝清單、CI workflow。本文件與 IZ-R1 §3 取代註記為後續文件 commit。

## 7. 授權邊界

只推指定分支；無 PR／Draft PR；未合併 main、未部署、未遷移、未連正式 DB；除本工作令四項外未改任何正式程式；凍結檔 0 變動。HOLD：Hero D、Draft PR、候選 SQL 正式凍結、正式 migration、main 合併、部署、身分 cutover、新增服務費用、G2 Release。

**修補完成 → STOP，送下一輪正式主審。**
