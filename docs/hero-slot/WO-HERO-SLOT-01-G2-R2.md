# WO-HERO-SLOT-01 · G2-R2 交付（R2-Z 停止提交）

- 分支：`feat/wo-hero-slot-01-image`（本機，**未推送**）
- 保留提交：cb957e3、f195f2e、b2cfff1（未改寫）
- 新提交：45a3fb1（R2-A）→ fe5d070（R2-B）→ 5f715de（R2-C）→ 128dd11（R2-E）→ 本文件（R2-Z）
- 狀態：**GO R2 完成；HOLD G2 Release**（推送、遠端執行、C/D 段、併 main、Railway／正式 DB 皆未動）

## 1. 變更清單

| 段 | 提交 | 內容 |
|---|---|---|
| R2-A DB 安全底座 | 45a3fb1 | `prisma/site-media/r4.sql`：三角色（yy_owner 擁有表／yy_media_publisher NOLOGIN 擁有入口函式／yy_app 執行期）；發布、回退、撤下只經 SECURITY DEFINER 入口；守門觸發器擋 yy_app 改發布狀態、指標、世代、寫核定與發布類稽核；延遲不變量（指標⇄狀態一致、已發布素材須核實且雜湊一致、已發布版本須有核定連結事件）；核定消費時 CHECK、稽核 approvalId 一對一；UTC 前置條件。`r4-check.mjs`：60 項檢查 |
| R2-B 核定與歷史 | fe5d070 | 核定 v2（簽章綁世代、環境、keyId）；公鑰改由 DB 公鑰表（退役可驗歷史、撤銷全不可信）；store／memory-store／prisma-store 對齊 r4 入口；合法發布證據改結構化（回退來源欄位＋事件來源＋簽章），同雜湊不同版本不能冒用；新送審取代舊候選；緊急撤下（個人身分＋理由、免核定）；公開讀取單一快照（REPEATABLE READ）＋事件簽章重驗；公開端點 no-store |
| R2-C 私有素材庫（A+） | 5f715de | 受保護上傳 `POST /api/admin/site-media/uploads`；sharp 完整解碼（像素 4000 萬、20 MiB、單邊 16383、拒動畫、併發 1／佇列 4／等候 15 秒）→ 重新編碼靜態 WebP、移除 EXIF／XMP／ICC；私有 SHA-256 內容定址庫（O_EXCL＋link 只建立不覆寫、讀取重算雜湊）；公開 `GET /api/site-media/hero.ring/image` 只回已發布＋已核實＋事件可證明＋bytes 相符；授權預覽 `GET /assets/:id/content` 需個人身分；R2-05 有界閘門（名額直接移交、可取消、等候期限）與 HTTP 來源非 200／過大時釋放主體。既有通用媒體服務公開契約不變；R2 僅用測試暫存目錄 `HERO_PRIVATE_MEDIA_DIR`，未新增正式 Volume、無自動清除。後端新增依賴 sharp 0.34.5（與前端同版，lockfile 只多 3 行） |
| R2-D 回歸 | — | 見第 2 節 |
| R2-E 遠端測試準備 | 128dd11 | `r4-check.mjs` 加真 PostgreSQL 模式（`R4_DATABASE_URL`），安全閥只接受 localhost 且資料庫名含 r4ci；`.github/workflows/hero-r4-db.yml` 隔離工作流程（postgres:16 拋棄式容器、無 secrets、contents: read、與 ci.yml 分開） |

## 2. 測試證據（本機，依序執行）

| 項目 | 結果 |
|---|---|
| 後端型別檢查 `tsc --noEmit` | 0 錯誤 |
| 後端全部 vitest | **176/176**（7 檔；原 138 項全部保留並依新契約調整，另加 R2 負例 38 項） |
| r4 預檢（PGlite，非驗收） | **60/60 PASS**，負例全以 yy_app 執行 |
| 安全閥 | 指向非本機／非 r4ci 資料庫 → exit 2，不連線 |

R2 新增負例重點：錯世代／跨環境／未知／撤銷／退役鑰匙核定被拒；nonce 重用被拒（交易回滾不留紀錄）；同雜湊冒用回退被拒；yy_app 直接改發布狀態／指標／核定表／發布類稽核、TRUNCATE、DISABLE TRIGGER、DDL、SET ROLE 全部被拒；動畫／非 WebP／超像素／截斷檔被拒；私有庫同名不同內容不覆寫、落地竄改讀取拒絕、路徑穿越拒絕；未發布素材無法經公開端點取得；閘門佇列滿即拒、逾時退出、取消退出、峰值不超上限。

## 3. 未完成與限制（如實）

1. **真 PostgreSQL 驗收未執行**：本機無 PostgreSQL、不用 Docker；`hero-r4-db.yml` 只建檔未推送。PGlite 結果不能當 G2 真 DB 驗收。
2. **`hero-r4-db.yml` 未經機器解析**：本機無 YAML 解析器，僅人工核對；第一次遠端執行即為其驗證。
3. **真 PG 模式的轉接層**（pg Client 的 exec／query／transaction）本機無法實跑，首次 CI 才會驗到。
4. **個人身分仍不存在**：核實、發布、回退、撤下、預覽內容在正式組態一律 503（設計如此，等身分系統）。
5. **前端未改**：前台仍未讀新公開圖片端點（屬 C 段，HOLD）。
6. **孤立素材不自動清除**：被取代或未發布的私有素材會留著，需日後人工流程。

## 4. 殘餘風險與選項

- **DB 端不驗 Ed25519**：已入侵的應用程式可經入口函式寫入簽章偽造但結構合法的核定。緩解：公開讀取每次以公鑰表重驗事件簽章，偽造發布不會對外顯示。根治選項：(a) 在 DB 裝 Ed25519 擴充（如 pgsodium）於入口函式內驗章；(b) 發布改由獨立簽章服務持鑰執行。需 PO 決定。
- **sharp／libvips 解碼面**：完整解碼本身是攻擊面；已以像素、位元組、併發、佇列限制，並固定版本。建議日後隨安全公告更新。

## 5. 推送前置條件（全部滿足才可解除 HOLD）

1. PO／WEB-GPT 審查本交付並明確核准推送。
2. 推送前 `git fetch` 並以 origin/main 為準確認無衝突。
3. 再跑一次本機：`tsc`、vitest 176、r4-check 60。
4. 確認差異不含密鑰（`git diff origin/main... | grep -iE "password|secret|token|DATABASE_URL"` 只出現 CI 拋棄式值與佔位字串）。
5. 確認 `.github/workflows/hero-r4-db.yml` 只連 service container、無 secrets。
6. 推送後只看 `hero-r4-db` 與既有 ci.yml 結果；真 DB 60 項全 PASS 才算 G2 DB 驗收。
7. 不併 main、不部署、不動 Railway，直到另行核准。
