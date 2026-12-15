# WO-H02-HERO-INTEGRATION-01 · I-B　隔離整合盤點

- 依據：GPT #56 留言 7618898948：I-B＝新隔離 worktree，盤點 H02 與 Hero 兩個基線和 main 的衝突；候選 SQL 分層；F／G／r6 雜湊凍結。
- 整合分支：`feat/wo-h02-hero-integration-01`（worktree `yongyu-craft-h02-hero-int`）。**只在本機**，尚未推送。依工作令，推送新整合分支前要另外確認。
- 沒有合併 main、沒有部署、沒有連任何正式或共用資料庫，也沒有用到任何密鑰。

## 1. 基線

| 來源 | commit | 與 origin/main 的關係 |
|---|---|---|
| main | `930473b6b378` | — |
| H02（含 I-A） | `8e54187`（I-A 前 GPT 驗收基線 `40e386e`） | 直接長在 930473b 上，落後 0 |
| Hero（WO-HERO-SLOT-01 r6） | `5fc740342998593b3757aac55222a259fbcea0f8` | 直接長在 930473b 上，落後 0 |
| 整合 | `0e5f491` = merge --no-ff(8e54187, 5fc7403) | — |

## 2. 文字衝突：無

- 兩邊改到的檔案：H02 44 個、Hero 85 個。**交集只有 2 個**：`apps/backend/package.json` 與 `pnpm-lock.yaml`。
- Git 自動合併成功：H02 加 `@simplewebauthn/server 13.3.3`，Hero 加 `sharp 0.34.5`，兩者互不影響。
- 合併後的 lockfile 跑 `pnpm install --frozen-lockfile` 通過，不需要重新產生。
- `server.ts`：Hero 掛上 site-media 路由（寫入預設關閉）。H02 **沒有**掛進 server.ts，仍是隔離模組。

## 3. 合併後本機驗證（node 20、沒有資料庫）

| 項目 | 結果 |
|---|---|
| 後端 `tsc --noEmit -p .`（先 prisma generate；DATABASE_URL 用不連線的假值，只為產生型別） | 0 錯誤 |
| vitest：staff-identity＋site-media | 267 通過，3 略過（需要真 PG 的 `prisma-store.pg.test.ts`） |
| H02 匯入圖守門 | 65 檔、247 個匯入，違規 0（H02 模組沒有被 site-media 匯入，反之亦然） |
| H02 SQL 基線 | 凍結 6 檔，變動 0 |

真 PostgreSQL 驗收（H02 B～I、Hero r4～r6）需要整合分支自己的 CI，見 §6。

## 4. 候選 SQL 分層與凍結雜湊（sha256）

雜湊以 git 內容（LF 換行）計算，與 `h02-sql-baseline.json` 和 CI 的雜湊釘選相同。Windows 工作目錄的 CRLF 檔案會算出不同的值，不能拿來比對。

兩組 SQL 分別放在不同 schema：H02 在 `identity`，Hero 在 `public`、表名前綴 `site_media_`，**沒有同名物件**。安裝順序維持兩條獨立鏈，I-C 新增的接合層放在最後：

| 層 | 檔案 | 狀態 | sha256 |
|---|---|---|---|
| H02 | h02-b.sql | 凍結（A–E 核定） | `0f8e00334295b38bbc3631049ff9e81f567f472a58ce9c3ea984541dc6a33027` |
| H02 | h02-c.sql | 凍結 | `a27a21337a9842669668552bfcded7baaa6b60f6906988cf5592ade6ee044d76` |
| H02 | h02-d.sql | 凍結 | `c3590f2964e91679184a503476a105f26c28e6bfb1315f84d08da7c885a18a35` |
| H02 | h02-e.sql | 凍結 | `a528065e3564daea726d9c9780942a35aa9631f4b8e7758ce480e7d45be3737b` |
| H02 | **h02-f.sql** | 凍結（F 條件 PASS） | `4821ab7bb9ee1a715b086b0ffbc7ea12badf162d4a2c86bbd48654e483dc839d` |
| H02 | **h02-g.sql** | 凍結（G 條件 PASS） | `59b8e31cf98de38d15f744be94c4e0059e28e62e28b809d113f54e43c8a17e20` |
| H02 | h02-i.sql | 候選（I-A，CI 全綠，待 GPT 審） | `6bca0df9ef47d4afec9a6099a9154141f915551efbd1466d33bf9d133d84a2ae` |
| Hero | r4.sql | 凍結（Hero 分支既有） | `0659c3851c1a085a9c1dbb2d710eebe7d4c4333fedc89986c659216d935cb5f7` |
| Hero | r5.sql | 凍結 | `d6bb4ac3177be131e8cb12bd097e51ef14330bec753f5252cdecb6d79097b624` |
| Hero | **r6.sql** | 凍結（R6 限定 PASS） | `9f6954f1df47840033bec6520d3f51a1fc5faa772686e63916a211a6051eed5e` |
| 接合 | （I-C 新檔，例如 `site-media/r7-h02.sql`） | 待寫 | — |

規則照舊：上表已凍結的檔案不再修改，I-C 的變更一律寫在新檔。

## 5. 語意接縫（文字沒有衝突，但要在 I-C 補上）

| # | 接縫 | 現況 | I-C 要做的 |
|---|---|---|---|
| S1 | 權杖欄位對應 | r6 `site_media_consume_entry_token` 吃 issuer／audience／operation／environment／sessionHash／requestDigest／subject／expiresAt／jti。H02 claim 是 iss／aud／op／env／sid／req／sub／exp／jti，值域一致：iss 固定 `h02-identity`；sub 是 `user:stf_…`；sid 是 64 位十六進位。 | 入口服務做固定對應。這一層由 I-C 的新入口函式承接，不改 r6。 |
| S2 | **30 秒寬限** | r6 接受 `exp ≤ now()+90s`，也就是 60 秒加 30 秒寬限；`now()` 是交易開始的時間。 | GPT R7：嚴格 exp、不給寬限；取得撤銷鎖後要用實際時間重讀（R6-F02）。 |
| S3 | **消耗與業務分開** | 消耗權杖和發布／回退／撤下是兩個函式，舊入口仍有 EXECUTE。 | R6-F01：同一交易、參數一致，一次消耗只對應一次業務操作，稽核有唯一鍵；收回舊入口的 EXECUTE。 |
| S4 | **沒有比對 H02 簽發紀錄** | r6 只信入口服務傳來的 jsonb，DB 不知道 H02 有沒有真的簽過這張。 | 由 H02 擁有者在 `identity` 提供最小唯讀函式，在同一交易比對 `identity.service_token`（kid／jti／req／op／sub／sid／exp）。也建議同 DB 重驗 session／權限世代與鑰匙撤銷。**DB 仍不驗簽章**，這點在文件明列。 |
| S5 | **NOINHERIT 有效權限** | 入口角色 `yy_media_entry_publish`／`_takedown` 是 NOINHERIT。H02 CI 的讀鑰替身 `yy_h02ci_verifier` 卻是 INHERIT，所以 H02 CI 證明不了正式入口角色真的能讀公鑰。單純 `GRANT yy_identity_keyread TO <NOINHERIT 角色>` 拿不到任何權限。 | 改用直接授權 EXECUTE，或在 PG16 以上用 `GRANT … WITH INHERIT TRUE`；真 PG 驗收要用實際入口角色登入，讀 `has_function_privilege` 和呼叫結果。 |
| S6 | 共用 `yy_app` | 兩邊 CI 都把 yy_app 建成 `LOGIN NOINHERIT`，屬性一致。H02 已驗證 yy_app 不能簽發、不能讀公鑰。 | 整合驗收在同一個叢集裡同時檢查兩邊的權限矩陣。 |
| S7 | 歷史核定／撤銷共鎖 | r6 回退走歷史證據鑰匙；H02 撤銷走 session／passkey／鑰匙。兩邊的鎖互不認識。 | R6-F03／I-C：新舊核定和 H02 撤銷共用同一把鎖，鎖後以實際時間重讀。 |
| S8 | 意圖確認 | R6-F04 要求 H02 可信流程。I-A 已有 H02 確認頁，op 包括 content.hero.publish／takedown／rollback。 | 入口要求權杖 op 與實際業務一致（I-A verify 已強制 expected op）。 |
| S9 | CI 觸發 | `h02-identity-db.yml` 只在 H02 分支觸發，`hero-r4-db.yml` 只在 Hero 分支觸發，所以**整合分支推上去也不會跑任何真 PG 驗收**。 | 新增 `h02-hero-int-db.yml`：只在整合分支觸發，PG18／16 拋棄式容器，依序裝 H02 鏈與 Hero 鏈，再跑兩邊既有驗收和 I-C／I-D 新驗收。沒有 secrets、不部署。 |

## 6. 下一步與需要確認的事

1. **需要確認**：推送 `feat/wo-h02-hero-integration-01`（附 §5-S9 的新工作流程）。只在該分支觸發，用 GitHub 免費 runner 和拋棄式 PostgreSQL，沒有 secrets、不部署、不開 PR、不動 main。
2. I-C：新接合檔（S2～S5、S7），附獨立入口程式與憑證設計。
3. I-D：在 PG18／16 用真 HTTP、WebAuthn、Prisma 做多程序驗收（跨角色、重放、撤銷、時序、失敗回滾），加上 C 段影像解碼守門和 loopback 測試安全閥。
4. I-Z：停止並提交證據。

仍然 HOLD：Hero D、正式 migration、合併 main、部署、新服務費用、正式切換身分系統、G2 Release、Draft PR。
