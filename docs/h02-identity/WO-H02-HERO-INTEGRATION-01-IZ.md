# WO-H02-HERO-INTEGRATION-01 · I-Z 最終整合送審包

依 WEB-GPT 裁定（Issue #56 留言 7773703488；新會議「核准接續執行順序」GO A→I-Z）。本文件是工程停止點：**送審後停止，不再推進**。
分支 `feat/wo-h02-hero-integration-01`（只推此分支、一般 push、未開 PR／Draft PR、未合併 main、未部署、未遷移、未連正式 DB）。

## 1. 各段結果

| 段 | 結果 | HEAD | CI Run | 重點證據 |
|---|---|---|---|---|
| A 規則5與依賴隔離 | PASS | de5574b | 49839310776 | token-verify 純驗章模組；TS 實際解析＋傳遞閉包允許清單；政策負例 13/13 |
| B 入口安全加固 | PASS | f875030 | 49840785845 | 權限矩陣、keyread 實際登入、環境隔離、資源期限、通用錯誤、COMMIT 不確定先查狀態（抓到 EPIPE 誤判缺陷） |
| C 歷史版本與回退契約 | PASS | b0d7a2f | 49842315761 | r7 候選讀取層 site_media_read_rollback_history_v7、H1–H7 政策；IC-58 修掉「消耗時鑰匙效期」缺口 |
| D 完整 HTTP／WebAuthn／Prisma E2E | PASS | 3612e0e＋0fc89df | 49844188744（D 18/18 PG18／16） | 授權單全部由真 HTTP＋WebAuthn 儀式產生（E2E-17：8 儀式＝8 授權單）、Prisma 公開讀取一致、全後端 typecheck |
| E IA-R01 雙 hostname 真瀏覽器 | PASS | 09f43d3 | 49846752418 | Chromium＋虛擬驗證器、兩個可信 HTTPS host，R01-01..08 全過（9/9）；截圖 artifact `ia-r01-evidence-pg18／pg16` |
| F Android 自願隔離實機 | **BLOCKED（已記錄）** | — | — | 無可信 HTTPS 而不放寬手機安全／不開新服務的路徑；裝置未連線。待裁定三選一（契約 §15） |
| G I-Z | 本文件 | 見 §2 | 見 §2 | — |

## 2. 最終 CI（HEAD 09f43d3，run 49846752418）

六 job（PG18 acceptance／PG16 compat × identity／r4／same-cluster）：
- H02：B 103、C 53、D 41、E 39、F 46、G 31、I 30；IA-R01 9/9；vitest 80。
- Hero：r4 65、r4-pg 48、r5 74、r6 85、r7 預檢 43、site-media 192、PG-04/08 3。
- 整合：入口單元 36、同庫 I-D 24/24、跨行程 E2E 18/18。
- 守門：H02 匯入圖（AST＋TS 解析）違規 0；H02 SQL 基線凍結 7 檔變動 0；全後端 `pnpm typecheck`、入口／E2E／IA-R01 嚴格 tsc。
- 註：PG18 identity job 首跑遇 H02-C 既有偶發（`webauthn_challenge_check`，見 §5-R1），重跑通過；PG16 同碼一次通過。

## 3. 候選 SQL 雜湊（登錄，**未凍結**；正式凍結由主審決定）

`git show <HEAD>:<path> | sha256sum`（LF 原文）：

| 檔案 | SHA-256 | 最後修改 |
|---|---|---|
| `apps/backend/prisma/staff-identity/h02-j.sql` | `77505540e7a9c1b8893f8e357d1a4ca31096becad03ed6d0478b3e073a87adf0` | 8e79491 |
| `apps/backend/prisma/staff-identity/h02-k.sql` | `51add243d34fcb7ac47db31f0468ee058858711ae9345ac9530aa23fd80f5da0` | e29f748 |
| `apps/backend/prisma/site-media/r7-h02.sql` | `f1cd07a6cb5ad901fc2c90350a026899497dde1befb172fb8fdfcac306a38ba0` | b0d7a2f（C 段重新登錄） |

凍結基線 h02-b..g、h02-i、r4、r5、r6：全程未修改（基線檢查 0 變動）。

## 4. 授權邊界自查

- 只推指定分支、無 force push；未開 PR／Draft PR；未合併 main；未部署；未執行 migration／db push／seed；未連 Railway／正式 DB。
- 未修改 K06／PR #60、客戶會員認證、admin-auth.middleware、既有後台路由；全部合成資料。
- 未觸碰 S1 凍結 worktree、他人 worktree、主 checkout；未讀寫任何秘密檔；commit 無協作署名。
- HOLD 維持：Hero D、Draft PR、正式 migration、main 合併、正式部署、身分切換、新付費服務、候選 SQL 正式凍結、G2 Release。

## 5. 未結案問題與殘餘風險

| # | 內容 | 等級 | 建議 |
|---|---|---|---|
| R1 | H02-C 驗收偶發 `webauthn_challenge_check`（PG16 12/15、PG18 12/17 各一次，重跑皆過）；測試檔與 h02-b 為凍結檔，未修 | 低（測試時序） | 主審決定是否允許以新檔補時間餘裕；不影響正式路徑的約束本身 |
| R2 | F 段 Android 實機未做 | 中（缺實機證據） | 三選一：測試專用網域＋公開憑證／核准該手機暫開 USB 偵錯走 adb reverse／接受 IA-R01 自動化證據、實機延至預備環境 |
| R3 | j／k／r7 仍為候選 | — | I-Z 主審決定正式凍結 |
| R4 | 入口 query_timeout 只在用戶端放棄；伺服器端靠 statement_timeout／idle_in_transaction；COMMIT 後逾時回 uncertain，需事後 status(jti) 核對 | 低 | 營運手冊列入「uncertain 處理」 |
| R5 | Codex 審查 #4（advisory 鎖與員工列鎖同交易多次呼叫）已以「每交易單一業務操作＋有界重試」處理；無多操作交易回歸以外的壓力測試 | 低 | 正式上線前壓測 |
| R6 | IA-R01 使用 Playwright 的虛擬驗證器（非真實硬體）；屬自動化證據 | 低 | 與 R2 合併處理 |

## 6. 部署需求（未執行，供 PO／GPT 排程）

1. **資料庫**：依序安裝 h02-b..i、h02-k（identity 鏈，yy_identity_owner）→ r4..r6（Hero 鏈，yy_owner）→ h02-j → r7-h02；兩鏈用不同連線（避免 search_path 殘留）。需 DBA 建角色：yy_identity_owner／svc／keyread、yy_media_publisher、yy_media_entry_publish／takedown（LOGIN NOINHERIT）及專用 keyread 登入。
2. **秘密**：H02 簽章私鑰（只在 H02 程序）、核定公鑰登錄（離線）、各入口登入密碼——放平台秘密管理，不進 repo。
3. **網域**：H02 與業務後台必須不同 hostname（IA-R01 前提）；H02 需可信 HTTPS。
4. **程序**：發布入口與撤下入口為兩個獨立程序（不同登入、不同環境變數）；私有素材目錄唯讀掛給發布入口。
5. **切換**：身分切換（cutover）與 G2 Release 為 HOLD，需另案核准。

## 7. 停止

I-Z 送審完成後停止工程；等待 WEB-GPT／PO 裁定（候選凍結、F 段方案、R1 處理）。
