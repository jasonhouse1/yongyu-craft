# WO-HERO-SLOT-01 · G2-R3-CI 交付（R3-Z 停止送審）

- 分支：`feat/wo-hero-slot-01-image`（已推送，**未開 PR**）；基底 origin/main `930473b`
- 驗收 HEAD：`4e1729a3aa9a453ccce7758b3ac923adbb168e75`
- 狀態：**R3 完成；HOLD G2 Release**（Draft PR、C/D 段、併 main、正式 DB、Railway 皆未動）

## 1. CI 證據（GitHub Actions，hero-r4-db.yml）

| Run | HEAD | Job ID | 環境 | 結果 |
|---|---|---|---|---|
| 48551577645 | 4e1729a | 149169697286 | PostgreSQL 18.7（正式同版，驗收） | **success** |
| 48551577645 | 4e1729a | 149169697209 | PostgreSQL 16.16（相容參考） | **success** |
| 48551240983 | 00877d6 | 149168528720／149168529452 | PG18／PG16 | failure（PG-04 抓到真缺陷，見 §3） |

兩個 job 的步驟結果（PG18 與 PG16 相同）：

| 步驟 | 結果 |
|---|---|
| r4-check（DB-01..10、R2 負例、PG-05 劫持負例；全以 yy_app） | 61/61 PASS |
| r4-pg-acceptance（PG-01/02/03/05/06/07；yy_app 獨立登入連線） | 41/41 PASS |
| site-media vitest（含 PG-04/PG-08 實際 Prisma 路徑） | 8 檔全過 |
| 守門：PG-04 測試不得被略過 | 通過 |

只觸發 hero-r4-db；ci.yml／claude.yml／sec001.yml 未被觸發（皆不在 feature branch push 觸發範圍），因此**不得把既有 CI 視為 PASS**。

## 2. 本輪變更（origin/main..4e1729a 中 R3 部分）

| 提交 | 內容 |
|---|---|
| 05ba0fb R3-A | CI 矩陣 PG18（驗收）＋PG16（相容）；安全閥改為資料庫名完全等於 yy_r4ci；只在指定分支 push 觸發 |
| 25a99b1 PG-05 | **資安修正**：19 個函式 search_path 明列 `pg_temp` 在最後。修正前已重現：yy_app 建同名暫存設定表並授權，入口函式讀到假環境並完成發布 |
| 5b9937c PG-08 | 公開圖片必須帶 `?r=<revision>` 且等於當下發布版本，否則 404，避免新圖配舊對位參數 |
| 904b68f R3-B | r4-pg-acceptance.mjs（PG-01/02/03/05/06/07）、prisma-store.pg.test.ts（PG-04/08）、工作流程步驟與守門 |
| 00877d6 R3-F | 獨立發布授權服務權限契約草案（方案 B，未實作）：`docs/hero-slot/WO-HERO-SLOT-01-G2-R3-publish-service-contract.md` |
| 4e1729a PG-04 修正 | `site_media_ensure_slot` 改用 `$executeRaw`：@prisma/adapter-pg 無法反序列化 void 欄，修正前所有寫入流程在 lockSlot 失敗 |

## 3. CI 抓到的缺陷（如實）

第一次 Run（48551240983）：DB 層 61/61、41/41 已過，但 PG-04 三項全敗——`prisma.$queryRaw` 呼叫回傳 void 的入口函式時拋 `UnsupportedNativeDataType`。這是 PGlite／記憶體替身無法發現的實際執行路徑缺陷，正式上線會使全部寫入失敗。修正後第二次 Run 全過。

## 4. 推送前檢查（R3-C）

- 16 個待推送提交逐一掃描：只有 CI 拋棄式密碼與佔位字串，無真密鑰、無 .env／金鑰檔。
- 提交作者 jasonhouse1，無協作署名；作者 email 與 main 既有提交相同，無新曝光。
- repo 為 public，GitHub-hosted runner 不產生費用；無 force push。
- 工作流程：contents: read、無 secrets、無部署、無 AI 呼叫。

## 5. PG-03 鑰匙撤銷語意（需確認）

撤銷交易進行中提交的發布不會被 DB 擋下（入口對公鑰列無鎖；發布者角色無公鑰表 UPDATE 權限，無法 FOR SHARE）。定義的語意是：撤銷提交後的新核定一律 P0403；競態中已提交的發布在公開讀取時 `keyRevoked=true`，由應用層拒絕顯示。CI 已驗證此語意。若需「撤銷即刻阻斷進行中發布」，需改由撤銷函式取得 advisory lock，列為待決。

## 6. 未完成

1. Draft PR 未建立（HOLD）。
2. 前台未接新公開圖片端點（C 段 HOLD）。
3. 個人身分系統仍不存在：核實／發布／回退／撤下在正式組態 503。
4. 獨立發布授權服務只有契約草案。
5. 孤立私有素材無自動清除。
