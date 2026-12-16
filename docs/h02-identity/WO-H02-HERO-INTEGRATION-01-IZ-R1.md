# WO-H02-HERO-INTEGRATION-01 · I-Z-R1 限定補件

依 WEB-GPT 裁定（Issue #56 留言 7778246155，2026-12-17）：I-Z 條件結案，核准一次限定補件。
執行基準 `b892864`；本補件只新增文件、隔離診斷測試與既有免費 CI 步驟；**未修改任何正式程式、凍結檔或候選 SQL**。補件完成後 STOP。

A-R／B-R／C-R 各三項的主題取自裁定第六節補件表（A：素材讀取資源生命週期、依賴信任邊界、OS 唯讀權限；B：交易生命週期、uncertain 營運處理、部署權限；C：時間容差契約、歷史證據一致性、候選雜湊及安裝順序）。下列逐項給「結論／證據位置／殘餘」。

## 1. 逐項結案映射

### A 段

| 項目 | 結論 | 證據（檔案：行／測試） | 殘餘 |
|---|---|---|---|
| **A-R01 素材讀取資源生命週期** | 結案（有一項提報） | `src/entry-programs/hero/media-reader.ts:28-49`：鍵格式 `^[0-9a-f]{64}\.webp$`（無路徑分隔）→ `lstat` 拒非一般檔（含符號連結）→ `open(…, "r")` 唯讀 → 以**已開啟的檔案代號** `fstat` 檢大小（≤20 MiB）→ `readFile` 帶 `AbortSignal.timeout(10 s)` → 長度與 fstat 一致 → SHA-256 回推等於鍵 → **`finally` 必 `fh.close()`**（逾時、過大、竄改任一路徑都關檔）。測試：入口單元「media reader」3 項（過大／符號連結／竄改）、E2E-05／E2E-15（私有庫竄改 → 交易前拒絕、權杖未消耗） | **提報（不自行修改正式程式）**：`lstat` 與 `open` 之間存在檢查—使用間隙；若攻擊者能在私有目錄內把檔案換成符號連結，`open` 會跟隨連結。後續 `fstat` 只確認目標是一般檔、雜湊仍必須等於鍵（內容無法偽造），故影響限於「讀到目錄外、內容雜湊恰為該鍵的檔案」＝實務上不可利用。建議修法：`open` 加 `O_NOFOLLOW`（`fs.constants.O_RDONLY \| O_NOFOLLOW`），需另案核准 |
| **A-R02 依賴信任邊界** | 結案 | `prisma/staff-identity/h02-import-guard.mjs`：TypeScript 實際模組解析（`ts.resolveModuleName`＋後端 tsconfig）＋**傳遞閉包**允許清單。入口程式本地允許：`token-verify.ts`、`site-media/hero-approval.ts`、`hero-slot.contract.ts`；套件允許：`node:crypto`、`node:fs/promises`、`node:path`、`pg`、`zod`（測試另加 `vitest`、`node:os`）。政策負例 13/13、正例 1/1、解析變體 4/4；最終 CI：76 檔、297 匯入、閉包 12 檔、違規 0。`token-verify.ts` 只匯入 `node:crypto`（`token-verify.test.ts` 斷言）；簽發、passkey、step-up、sharp 不在入口閉包內 | 套件本身（pg、zod）的供應鏈信任依 frozen lockfile；未做套件內容審查 |
| **A-R03 OS 唯讀權限** | 程式面結案；**部署面列為預備環境驗收條件** | 程式只以 `"r"` 開檔、無任何寫入 API（`media-reader.ts` 只匯入 `lstat`、`open`）；發布入口不持有 PrivateMediaStore（寫入／sharp）。撤下入口**不得**有素材目錄（`run-process.ts` environmentViolations：撤下帶 `HERO_MEDIA_DIR` → 拒絕啟動；E2E-12） | CI 未以 OS 權限驗證唯讀掛載（拋棄式 runner 無對應帳號隔離）。預備環境驗收：素材目錄以唯讀方式掛給發布入口（容器 `:ro` 或 OS 帳號無寫入權）、撤下入口不掛；以「嘗試寫入必失敗」實測留證（§4-P3） |

### B 段

| 項目 | 結論 | 證據 | 殘餘 |
|---|---|---|---|
| **B-R01 交易生命週期** | 結案 | `entry-common.ts:214-263` runEntryTransaction：`BEGIN ISOLATION LEVEL READ COMMITTED` → `SET LOCAL statement_timeout`（≤5 s）→ 單一 v7 入口句 → `COMMIT` → `release()`。確定性錯誤：`ROLLBACK`＋release；**不確定錯誤**（無 SQLSTATE 的 Node／驅動錯誤、08xxx）：**不送 ROLLBACK、`release(true)` 丟棄連線** → 查 `site_media_entry_status(jti)`。連線池 `run-process.ts:66-68`：max 2、連線 5 s、查詢 8 s、`idle_in_transaction_session_timeout` 10 s；keyread 用獨立 Client、`finally` 必 `end()`（`run-process.ts:80-90`）；行程 90 s 期限、`finally` 必 `pool.end()`（`:116-134`）。測試：入口單元 B 段 7 項（ECONNRESET→executed、ETIMEDOUT＋查不到→uncertain、EPIPE＋not_consumed→同權杖重試、42501 不外洩…）、E2E-08（55P03 鎖逾時有界重試）、E2E-04（4 行程同權杖恰 1 成功） | 行程期限觸發時，`pool.end()` 會等待借出中的連線直到查詢逾時（≤8 s）才結束——有界，但總時間可能到 98 s |
| **B-R02 uncertain 營運處理** | 結案（營運手冊） | 輸出 `{"ok":false,"uncertain":true,"reason":…}` 的情形：`entry_status_undetermined`、`entry_no_result`、`process_deadline`、狀態查詢逾時。見 §3 營運處理手冊 | 需營運人員依手冊執行；未自動化對帳 |
| **B-R03 部署權限** | 結案（部署條件） | 啟動權限矩陣（`entry-common.ts:140` 起 assertEntryLogin／assertKeyreadLogin，E2E-10／E2E-11）：入口登入 LOGIN NOINHERIT、READ COMMITTED、無 SUPERUSER／CREATEROLE／CREATEDB／BYPASSRLS／REPLICATION、不屬任何角色；函式權限恰為矩陣（發布：v7 publish／rollback／status＋r7 歷史讀取；撤下：v7 takedown／status）。keyread 登入：NOINHERIT、恰只屬 yy_identity_keyread、自身無入口權限。環境變數白名單（E2E-12） | 部署平台的秘密注入方式與帳號建立需 DBA／平台執行（§4-P1、P2） |

### C 段

| 項目 | 結論 | 證據 | 殘餘 |
|---|---|---|---|
| **C-R01 時間容差契約** | 結案 | 見 §2 時間契約表（每個容差的值、時鐘來源、出處） | ±1 s 事件／消耗容差為推論值（同交易 CURRENT_TIMESTAMP 實際相等），未在真 PG 測「差 1 s」邊界 |
| **C-R02 歷史證據一致性** | 結案 | 入口 `history-policy.ts` H1–H7 與 DB `v7_rollback` 鎖後重驗**同一鑰匙條件**（從未撤銷；啟用 ≤ 簽發且 ≤ 消耗；退役晚於簽發與消耗）；時間窗與 r4 `site_media_approvals` 約束相同。r7 預檢 IC-56／57／58（IC-58：舊政策會放行的情境）、入口單元 H1–H7 各負例、E2E-06／15 | 歷史讀取層為候選（r7-h02） |
| **C-R03 候選雜湊及安裝順序** | 結案（登錄，未凍結） | §5 雜湊（於 `b892864` 以 `git show … \| sha256sum` 重算，與 I-Z 登錄一致）及安裝順序 | 正式凍結 HOLD，待獨立主審 |

## 2. 時間容差契約（C-R01）

| 項目 | 值 | 時鐘來源 | 出處 |
|---|---|---|---|
| 服務權杖壽命 | exp − iat ≤ 60 s，exp 無寬限 | H02 程序簽發；入口與 DB 各自驗 | `token-verify.ts:12,128`；r7 `clock_timestamp() >= p_expires_at` |
| 權杖 iat 超前容差 | 5 s | 入口程序時鐘 | `token-verify.ts:68,131` |
| 核定章效期 | expires − issued ≤ 7 天；now < expires | 入口：程序時鐘；DB：鎖後 `clock_timestamp()` | r4 約束、`hero-approval.ts:193`、r7 `:154,206` |
| 核定簽發超前容差 | 5 分 | 同上 | `hero-approval.ts:24`（APPROVAL_CLOCK_SKEW_MS）、r4/r5 `now + 5 min >= issued` |
| 歷史證據消耗窗 | consumed < expires；consumed + 5 分 ≥ issued | DB（消耗當時寫入） | `history-policy.ts` H4、r4 約束 |
| 歷史事件 vs 消耗時間 | ±1 s | DB 同交易 CURRENT_TIMESTAMP | `history-policy.ts` EVENT_SKEW_MS |
| 鑰匙有效（歷史） | 啟用 ≤ 簽發且 ≤ 消耗；退役 > 兩者；從未撤銷 | DB | r7 `v7_rollback`、`history-policy.ts` H5 |
| step-up 授權單 | ≤ 5 分 | DB | h02-e 約束 |
| WebAuthn 挑戰 | ≤ 5 分 | DB | h02-b 約束（**見 R1：寫入端兩次取時的毫秒進位缺陷**） |
| 入口交易 statement_timeout | ≤ 5 s | DB | `entry-common.ts:225`、r7 守門 |
| 狀態查詢 | 3 s | 入口 | `entry-common.ts:41` |

原則：**授權判斷一律以 DB 鎖後 `clock_timestamp()` 為準**；入口的時間檢查只是「先擋」。

## 3. uncertain 營運處理手冊（B-R02／R4）

> **已由 I-Z-R2 修正版取代**（`WO-H02-HERO-INTEGRATION-01-IZ-R2.md` §3：依原操作受眾查狀態、未確認狀態不得重新執行、明確期限與升級流程）。以下為原版，僅供追溯。

1. **不要重送同一請求、不要重新申請權杖重做**（可能已提交）。
2. 以發布入口登入（唯讀）查 `SELECT * FROM site_media_entry_status('<jti>')`：
   - `executed` → 已成功；以回傳 auditId 對稽核表確認，結束。
   - `not_consumed` 且未過期 → 可用**同一權杖**重送一次；`expired` → 未執行，走正常流程重新申請。
   - `in_progress` → 等候 ≥ statement_timeout（5 s）後再查；連續 3 次仍 in_progress → 通報 DBA 查 `pg_stat_activity`／鎖。
   - `unknown` → 權杖未被系統簽發或 jti 錯誤：保留輸出，通報資安。
3. 記錄：jti、輸出原因碼、查詢結果、處理者（不記錄權杖本體）。

## 4. 預備環境與營運驗收需求（上線前門檻）

| # | 項目 | 驗收方式 |
|---|---|---|
| P1 | 角色與登入（B-R03） | DBA 依 §5 安裝序建立；以 E2E-10 同款查詢實測矩陣 |
| P2 | 秘密注入 | H02 簽章私鑰只在 H02 程序；入口密碼各自獨立；環境變數白名單實測（E2E-12 同款） |
| P3 | 素材唯讀掛載（A-R03） | 發布入口對素材目錄寫入必失敗；撤下入口無目錄 |
| P4 | **Android 實機**（R2／R6） | 預備環境具可信 HTTPS 後，以團隊自願手機（合成員工、不改手機安全設定）完成 passkey 註冊／登入／確認頁／授權單；同時補真實硬體驗證器證據 |
| P5 | **壓力測試**（R5） | 預備環境：(a) 發布／撤下入口並行（各 ≥20 行程、同／異權杖混合）持續 10 分鐘，零死結（40P01）、零重複執行、uncertain 全可依 §3 對帳；(b) step-up／登入 begin 每秒 ≥50 次 10 分鐘，記錄 23514 次數（R1 修補前後對照）；(c) 鎖等待跨 TTL 邊界的拒絕率 |
| P6 | uncertain 演練 | 人為中斷 COMMIT 後的連線，依 §3 手冊完成對帳 |
| P7 | 雙 hostname | H02 與後台正式 hostname 不同；IA-R01 R01-01..08 在預備環境重跑 |

## 5. 候選 SQL 雜湊與安裝順序（C-R03）

於 `b892864` 重算（`git show b892864:<path> | sha256sum`，LF 原文）：

| 檔案 | SHA-256 | 位元組 |
|---|---|---|
| `apps/backend/prisma/staff-identity/h02-j.sql` | `77505540e7a9c1b8893f8e357d1a4ca31096becad03ed6d0478b3e073a87adf0` | 13182 |
| `apps/backend/prisma/staff-identity/h02-k.sql` | `51add243d34fcb7ac47db31f0468ee058858711ae9345ac9530aa23fd80f5da0` | 27223 |
| `apps/backend/prisma/site-media/r7-h02.sql` | `f1cd07a6cb5ad901fc2c90350a026899497dde1befb172fb8fdfcac306a38ba0` | 31396 |

與 I-Z 登錄一致。**未凍結**。

安裝順序（`prisma/site-media/entry-e2e-pg.ts` 與 `id-int-pg-acceptance.mjs` 實際執行、CI 驗證）：
1. 連線 A（`SET ROLE yy_identity_owner`、`identity.deployment_env`）：h02-b → c → d → e → f → g → i → **k**
2. 連線 B（`SET ROLE yy_owner`）：r4 → r5 → r6
3. 連線 A：**h02-j**（r7 依賴 `identity.entry_token_check_v1`／`entry_token_expiry_v1`）
4. 連線 B：**r7-h02**
5. 管理者：`REVOKE CREATE ON SCHEMA public FROM yy_media_publisher`；`GRANT yy_identity_keyread TO <keyread 登入>`；資料庫層 `identity.deployment_env`；`site_media_settings.environment`
兩鏈必須用不同連線（同連線會殘留 identity 的 search_path，導致 Hero 物件建入錯誤 schema）。

## 6. R1 限定診斷（H02-C 偶發 `webauthn_challenge_check`）

**結論：根因已確認為正式程式缺陷（非測試時序），位於凍結檔 `h02-c.sql`；依裁定不自行修改，另行提報。**

- **機制**：`identity.passkey_registration_begin`（h02-c.sql:147 定義，寫入於 176-178）與 `identity.passkey_login_begin`（:264-265）以**兩次獨立的 `clock_timestamp()`** 分別寫入 `created_at` 與 `expires_at`（= 第二次 + 5 分）；兩欄為 `TIMESTAMP(3)`（四捨五入到毫秒）。兩次呼叫若跨過 0.5 ms 進位邊界，存入值相差 5 分 + 1 ms，違反凍結 CHECK `expires_at <= created_at + interval '5 minutes'` → 23514。h02-f（step_up_begin）與 h02-i（add_own_begin）先取進變數，不受影響。全部 SQL 掃描：只有這兩處（另兩處兩次取時的 UPDATE 不受此類 CHECK 約束）。
- **影響**：正式環境中，passkey 登入或註冊的 begin 會以極低機率回 500（使用者重試即可），不會產生錯誤授權或安全弱化（CHECK 正確地拒絕了不一致資料）。
- **證據**（新檔 `prisma/staff-identity/r1-challenge-diag.mjs`，CI identity job PG18／PG16）：
  - R1-D1 決定性邊界：以資料庫讀出的凍結 CHECK 原文＋timestamp(3)：`.0004`／`.0006+5分` → 23514；單一時間值 → 通過。
  - R1-D2 統計重現：與凍結函式逐字相同的兩次取時寫法 10–15/200000 次 23514；單一變數 0（§7）。
  - R1-D3 直接呼叫凍結 `passkey_login_begin`（yy_identity_svc、合成挑戰）：PG18、PG16 各 9000 次中 1 次 23514 webauthn_challenge_check——**凍結正式函式本身重現**。
  - R1-D4 從資料庫讀凍結函式原文，確認兩處寫法。
  - 本機 PGlite 預試：兩次取時 12/20000 違規、單一變數 0/20000。
- **建議修補（需另案核准，涉凍結契約）**：新增檔以 `CREATE OR REPLACE` 改兩個 begin 函式為「先取 `now_utc := clock_timestamp() AT TIME ZONE 'UTC'` 再寫兩欄」（與 h02-f／h02-i 一致）；凍結檔 h02-c 本體不動，凍結基線需登錄此覆寫檔。
- **未做**：未修改 h02-c.sql、h02-c-acceptance.ts、h02-b 約束；未以重跑宣告修復。

## 7. 補件 CI 證據

**最終 run 49858044882（HEAD 8d144fa）六 job 首跑全綠**（未重跑）。R1 診斷 5/5（PG18／PG16）：

| 觀測 | PG18 | PG16 |
|---|---|---|
| D2 兩次取時寫法（隔離暫存表，200000 次） | 11 次 23514（0.0055%） | 10 次（0.0050%） |
| D2 單一變數寫法（200000 次） | 0 | 0 |
| D3 直接呼叫凍結 `passkey_login_begin`（9000 次） | **1 次 webauthn_challenge_check** | **1 次** |
| D4 凍結原文兩處兩次取時 | 確認 | 確認 |

前一 run 49857207910（HEAD fe08c9d）：D2 15/200000；D3 1/9000；**同 run 的凍結測試 H02-C 也自然發生一次 `webauthn_challenge_check`**（累計第 3 次自然發生：PG16 12/15、PG18 12/17、本 run）。D4 因函式名寫錯失敗，8d144fa 更正。
→ 偶發率約每次 begin 0.005%–0.011%；H02-C 每輪約做數十次 begin，故 CI 偶發失敗屬預期，**修補前不應以重跑宣告修復**。

其餘維持：H02 B103／C53／D41／E39／F46／G31／I30、IA-R01 9/9、Hero r4 65／48、r5 74、r6 85、r7 預檢 43、vitest 80／192／36、同庫 I-D 24/24、跨行程 E2E 18/18、凍結 7 檔變動 0、匯入圖違規 0。

## 8. 授權邊界

只推指定分支；無 PR／Draft PR；未合併 main、未部署、未遷移、未連正式 DB；未修改正式程式、凍結檔、候選 SQL；不觸發雲端 AI。HOLD：Hero D、Draft PR、候選 SQL 正式凍結、正式 migration、main 合併、部署、身分 cutover、新增服務費用、G2 Release。

**補件完成 → STOP，交 WEB-GPT 正式工程核定。**
