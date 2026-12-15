# WO-HERO-SLOT-01｜G0 開工確認＋G1 契約／資料設計（送總監核定）

狀態：**G1 r3 通過（2026-12-10，總監）→ 已進 B 段，見 `WO-HERO-SLOT-01-G2.md`**。歷程：（r1「修改後通過」、r2「仍需修」；必修項見文末〈r2／r3 修正對照〉）。通過前不進 B 段。

## G0 開工確認
| 項目 | 結果 |
|---|---|
| 基線 | `origin/main` `930473b6b378a3d194585443e6e9936170146e68`（2026-12-10 fetch 後確認仍為最新） |
| 分支／worktree | `feat/wo-hero-slot-01-image`；`C:\Users\CHIU-CHEN-YIN\worktrees\yongyu-craft-wo-hero-slot-01`（自 origin/main 新建，未帶入任何未提交修改） |
| 唯一 owner | 本地 Claude |
| 變更白名單（本段） | `apps/backend/prisma/schema.prisma`（新增 5 表 2 enum，不動既有表）、`apps/backend/src/modules/site-media/**`（新檔）、`docs/hero-slot/**` |
| 依賴差異 | #64（K13）HOLD 中，本令不搬入；S1 凍結、不碰；K11 runtime 不在 main，只保留介面 |
| 推送 HOLD | 本段**未推送**。推送前須確認 Railway 是否對 feature branch／PR 建預覽環境（見風險 R4） |
| 部署副作用 | 後端 Dockerfile `CMD` 只啟動伺服器，**不自動執行 migrate**；schema 變更合併後也不會自動建表 |

## A 段契約（程式：`apps/backend/src/modules/site-media/`）

### 座標
- 基準：伺服器轉存並校正方向後的圖片（現行一律轉無損 WebP）。所有點為 0–1 相對座標。
- 版位框以 W（戒指可見寬）為單位：寬 1、高 `FRAME_HEIGHT=1.18`；戒圈圓心固定在 `(0.5, RING_CENTER_Y=0.68)`。
- 換算：`X = 0.5 + (u − cx) / span`，`Y = 0.68 + (v − cy) · aspect / span`。

### metadata 與驗證（`hero-slot.contract.ts`）
| 欄位 | 規則 | 錯誤碼 |
|---|---|---|
| 全部數值 | 必須是有限數 | `HERO_SLOT_INVALID_NUMBER` |
| `cx, cy` | 0–1；戒圈中心**獨立點選** | `HERO_SLOT_POINT_OUT_OF_RANGE` |
| `span` | (0, 1] | `HERO_SLOT_SPAN_OUT_OF_RANGE` |
| `aspect` | 必須等於伺服器量得高÷寬（只容許 1e-6 捨入誤差），可 >1 | `HERO_SLOT_ASPECT_MISMATCH` |
| 素材事實 | 寬高須為有限正整數（伺服器量得） | `HERO_SLOT_ASSET_FACTS_INVALID` |
| `span` 與外框 | `span` 必須等於外框可見寬（右−左），**相對**誤差 ≤1e-6 | `HERO_SLOT_SPAN_BBOX_MISMATCH` |
| 戒指解析度 | 戒指在素材上的可見寬 `span × width` ≥ 320px | `HERO_SLOT_RING_TOO_SMALL` |
| 中心／主石 | 必須位於戒指外框內 | `HERO_SLOT_POINT_OUTSIDE_BBOX` |
| `bbox` | 0–1、左<右、上<下 | `HERO_SLOT_BBOX_INVALID` |
| `bbox` 換算 | 須落在版位框內（容差 0.03W）；**超界拒絕，不裁切** | `HERO_SLOT_BBOX_OUT_OF_SAFE_AREA` |
| `stone` | 可為 null；有值須在 0–1，換算後在戒圈上半部 | `HERO_SLOT_STONE_OUT_OF_SAFE_AREA` |
| `effects.glint` | 開啟須有 `stone` | 同上 |
| `effects.sweep` | 只限 `hasAlpha=true` 的素材 | `HERO_SLOT_SWEEP_REQUIRES_ALPHA` |
| `contractVersion` | 只收 `hero-slot/1` | `HERO_SLOT_UNKNOWN_CONTRACT_VERSION` |
| `alt` | 必填，≤200 字 | `HERO_SLOT_ALT_REQUIRED` |
| 多餘欄位 | 一律拒絕（含 `approvedBy`、瀏覽器自報尺寸） | `HERO_SLOT_VALIDATION_ERROR` |

內容雜湊 `heroContentHash` = sha256(鍵排序 JSON：slotKey、kind、assetId、**素材檔雜湊**、contractVersion、alt、metadata)。任何一項改變，既有核定即失效。

### 核定（`hero-approval.ts`）— 董事長裁定「是否發布由 GPT 總監核定」的落地方式
- 現行共用 Admin Key 無個人身分 → **不作為核定**。
- 核定 = **Ed25519 簽章**。私鑰只在總監端（本機指揮台），伺服器只放公鑰 `HERO_APPROVAL_PUBLIC_KEY`。未設定公鑰 → 發布／回退一律 503 拒絕（fail-closed）。
- 簽章內容：`JSON.stringify([ "yongyu-hero-approval/v1", 動作(publish｜rollback), 版位, 目標版本 ID, 內容雜湊, nonce, 簽發時間, 到期時間(≤7 天), 裁決引用, 核定者 ])` 的 UTF-8 位元組。
- 拒絕：偽造（其他金鑰）、竄改任何欄位、跨版本、發布核定拿去回退、內容已變更、過期／未來簽發、重播（nonce 已用）。
- **Admin Key 不構成發布資格。** 發布／回退需要三者同時成立：①可信的個人 admin 身分、②該身分具「Hero 發布」權限、③總監對確切版本與內容雜湊的有效核定。①② 目前系統沒有，因此發布／回退端點**一律拒絕**（`HERO_PUBLISH_IDENTITY_UNAVAILABLE`，503），直到個人身分方案另令完成。前端隱藏按鈕或傳 `approvedBy` 都無效。
- 簽章訊息為 `JSON.stringify([網域, 各欄位…])`，欄位邊界由 JSON 跳脫保證無歧義；文字欄位另拒絕 C0／C1 控制字元與 U+2028／2029。
- 時鐘：簽發時間最多可比伺服器快 5 分鐘（`APPROVAL_CLOCK_SKEW_MS`）；伺服器時間無效 → `HERO_APPROVAL_CLOCK_INVALID`。公鑰未設定 → `NOT_CONFIGURED`；設定錯誤或非 Ed25519 → `KEY_INVALID`；兩者都停用端點（`loadApprovalKeyState` 永不拋錯）。

### 測試（`*.test.ts`，vitest）
50 項全過（r2）：原型實測的三種素材（預設向量、正方置中、寬幅偏位）換算後戒圈中心、可見寬、主石點一致；以上所有拒絕情境；雜湊穩定性；核定 11 種情境。後端 `tsc --noEmit` 通過。

## 資料設計（`schema.prisma` 草案）
| 表 | 用途 |
|---|---|
| `media_assets` | 已轉存素材：storageKey、檔案雜湊、尺寸、hasAlpha、來源核實狀態／證據／核實者 |
| `site_media_versions` | 版位版本：`slotKey+revision` 唯一；素材雜湊快照、契約版本、alt、metadata、內容雜湊、狀態（draft→submitted→published→superseded）。送審後不可變 |
| `site_media_slots` | 版位指標：草稿／已發布版本、`lockVersion` 併發控制（衝突 409） |
| `site_media_approvals` | 已使用核定：nonce 唯一（防重播） |
| `site_media_audit` | 稽核：只追加 |

離線 migration SQL（`prisma migrate diff`，main→本分支）存於交接資料夾 `deliverables/wo-hero-slot-01/migration-draft.sql`，**未納入 repo、未套用任何資料庫**；只有 CREATE，無 DROP、未動既有表；另手寫觸發器讓稽核與核定表禁止 UPDATE／DELETE。

## 需要總監裁定（G1）
1. **素材事實由誰量（架構）**：上傳檔存在**前端服務**的磁碟（`/data/media`，公開路徑 `/media/<uuid>.webp`），後端讀不到。提案：後端以受控設定 `MEDIA_ORIGIN` 抓取該公開檔，只接受 與現行 `filenamePattern` 相同的 UUIDv4 檔名（`^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.webp$`） 的 storageKey；自行解析 WebP 標頭（現行全為無損 VP8L，含透明時外包 VP8X；兩者標頭都含寬高與 alpha 旗標）並計算 sha256。不信任任何瀏覽器自報。替代方案：前端媒體服務以服務間密鑰回報事實（多一把密鑰、多一條信任鏈，不建議）。
2. **操作人身分**：Admin Key 無個人身分；稽核 `actor` 先記「admin-key」＋請求 ID，誠實標示「未驗證個人身分」。個人帳號是另一張工作令。
3. **核定簽發工具**：在本機指揮台新增「總監簽核定」指令（私鑰存本機、不進 repo）；總監於 G4 裁決後簽出核定 JSON，由發布者貼入後台。是否同意此流程？
4. **草稿檔案非私密**：`/media/` 公開可讀，草稿圖檔只要知道網址就看得到。依令不宣稱私密；後台上傳頁將提示「勿上傳未公開或客戶資料」。

## 風險
- R1：同輪廓換畫布的證據不足以證明真照片；B/C 段須用不同戒型與核實真照片驗證（≤1px）。
- R2：Prisma client 合併後若表未建立，公開讀取會失敗 → D 段公開端必須在查詢失敗時回退預設向量素材。
- R3：JPG／不透明素材不會自動去背 → 契約已禁止對其開光掃。
- R4：未確認 Railway 是否為 PR 建預覽環境；未確認前不推送。

未執行：真 DB、migration、瀏覽器、CI — **NOT_RUN**。

## G1 r1 四項裁決（已納入設計）
1. 素材事實：**有條件同意後端抓取**——固定受控 origin、嚴格 UUID 檔名、禁止重新導向、限制逾時／位元組／尺寸；驗證完整靜態 WebP（不只信標頭）；同一份 bytes 計算雜湊與量測，發布時重新核對。
2. 稽核身分：記 `admin-key`＋request ID＋「個人身分未驗證」；**不因此取得發布權**。
3. 本機簽發工具：同意；限 G4 核定後簽指定動作／版本／雜湊，回退另簽；需私鑰保管與公鑰撤換方案（本次未建立金鑰）。
4. 草稿檔公開：同意邊界與提示；草稿設定與預覽須驗權、no-store。

## B 段 API 契約（G1 r2 補；B 段實作前凍結）
所有回應 `Cache-Control: no-store`（公開讀取除外）。錯誤格式沿用現行 `{ code, message, details? }`。

| 方法與路徑 | 權限 | 請求 | 成功 | 主要錯誤 |
|---|---|---|---|---|
| `POST /api/admin/site-media/assets` | Admin Key | `{ storageKey }`（與現行 `filenamePattern` 相同的 UUIDv4 檔名（`^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.webp$`）） | 201 `{ asset: { id, width, height, hasAlpha, fileHash, provenance } }` | 400 `HERO_ASSET_KEY_INVALID`、422 `HERO_ASSET_FETCH_FAILED`／`HERO_ASSET_NOT_WEBP`、409 已登錄 |
| `POST /api/admin/site-media/assets/:id/provenance` | Admin Key（記錄為未驗證個人身分） | `{ status: verified\|rejected, ref }` | 200 | 404、400 |
| `GET /api/admin/site-media/slots/hero.ring` | Admin Key | — | 200 `{ slot, draft, published, lockVersion }` | 404 |
| `PUT /api/admin/site-media/slots/hero.ring/draft` | Admin Key | `{ lockVersion, draft: HeroDraftInput }` | 200 `{ version, lockVersion }`（新 revision） | 400 契約錯誤碼陣列、409 `HERO_SLOT_VERSION_CONFLICT` |
| `GET /api/admin/site-media/slots/hero.ring/preview?versionId=` | Admin Key | — | 200 版本＋素材事實（no-store） | 404 |
| `POST /api/admin/site-media/slots/hero.ring/submit` | Admin Key | `{ lockVersion, versionId }` | 200 `{ version: { status: submitted, contentHash } }` | 409、422 `HERO_ASSET_NOT_VERIFIED` |
| `POST /api/admin/site-media/slots/hero.ring/publish` | **個人身分＋發布權限＋核定** | `{ lockVersion, approval }` | 200 | **503 `HERO_PUBLISH_IDENTITY_UNAVAILABLE`（目前一律）**、503 `HERO_APPROVAL_NOT_CONFIGURED`／`KEY_INVALID`、403 核定錯誤碼、409 |
| `POST /api/admin/site-media/slots/hero.ring/rollback` | 同上（回退須另簽 rollback 核定） | `{ lockVersion, sourceVersionId, approval }` | 200 `{ version }`（新 revision） | 同上；422 `HERO_ROLLBACK_SOURCE_INVALID` |
| `GET /api/site-media/hero.ring` | 公開 | — | 200 已發布版本的 `{ src, alt, metadata }`；無則 204 | 失敗時前台回退預設向量 |

**發布交易（單一 DB transaction，任一步失敗全部回滾）**：鎖定版位列（`lockVersion` 比對）→ 重新讀取素材並核對 `fileHash`、來源核實與安全區 → 重算內容雜湊 → 驗證核定 → INSERT 核定（nonce 唯一索引；併發第二筆必失敗）→ 更新發布指標與版本狀態 → INSERT 稽核。

## 回退契約（G1 r3 補）
- **不直接重指舊版本。** 已 `superseded` 的版本永遠不再回到 `published`（SQL 狀態機禁止）。
- 回退 = 以「來源版本」（`sourceVersionId`，必須是本版位曾經 `published`、現為 `superseded` 的版本）的內容**建立新 revision 複本**：素材、素材雜湊、契約版本、alt、metadata 全同，因此內容雜湊與來源相同。
- 核定綁定：`action=rollback`、`targetVersionId=sourceVersionId`、`contentHash=伺服器對來源版本重算的雜湊`。發布核定不能用於回退，反之亦然。
- 交易（單一 transaction）：鎖版位（`lockVersion`）→ 驗來源版本歸屬與狀態 → 重新核對素材 `fileHash`、來源核實、安全區 → 重算雜湊並驗核定 → INSERT 核定（nonce 唯一）→ INSERT 新版本（`submitted`）→ UPDATE 新版本為 `published`、原發布版本為 `superseded` → 更新發布指標與 `lockVersion` → INSERT 稽核（`rolled_back`，記來源與新舊版本）。任一步失敗全部回滾。

## 資料庫角色（啟用前置條件，G1 r3 補）
本功能任何寫入端點（含草稿）在下列完成並附驗證結果前**保持關閉**：
1. 應用程式改以非 owner、非 superuser 的 `yy_app` 角色連線；表擁有者為只用於 migration 的 `yy_owner`（名稱由資料庫席確認）。
2. 依 SQL 第 5 節授權：稽核／核定表只有 SELECT、INSERT；素材表只可更新來源核實欄位；所有表撤銷 TRUNCATE、TRIGGER。
3. 驗證：以 `has_table_privilege` 查詢與 `yy_app` 實測 UPDATE／DELETE／TRUNCATE／DISABLE TRIGGER 皆失敗，結果附於 G2。
現況：正式環境的應用程式連線角色未知（可能即 owner），屬阻擋項。

## r2 修正對照（G1 r1 必修項）
| 必修項 | 處理 |
|---|---|
| Admin Key＝發布資格 | 刪除；改為個人身分＋發布權限＋核定，身分未接前一律 503 |
| 補 B 段 DTO／權限／錯誤 | 見上表 |
| 簽章換行歧義 | 改 JSON 陣列編碼；文字欄位拒絕控制字元；新增邊界搬移、控制字元、編碼唯一性負例 |
| 無效 `now`、時鐘容差 | `CLOCK_INVALID`；明訂 5 分鐘並測邊界 |
| 錯誤公鑰設定 | `loadApprovalKeyState` → `KEY_INVALID` 停用端點 |
| 素材尺寸非有限正整數 | `ASSET_FACTS_INVALID`（含 Infinity、NaN、小數、0、負數負例） |
| span 與外框不一致、點在外框外 | `SPAN_BBOX_MISMATCH`、`POINT_OUTSIDE_BBOX`（重現案例入測） |
| aspect ±0.5% | 改 1e-6 捨入容差並測 0.4% 偏差被拒 |
| 版位指標存在性／同版位 | `site_media_versions(id, slotKey)` 唯一＋版位指標複合外鍵；版本 → 版位外鍵 |
| 送審後不可變、素材事實不可變 | SQL 觸發器：版本內容與身分欄位、狀態只能前進；素材事實欄位 |
| TRUNCATE、DB 角色權限 | 四表加 statement 級 TRUNCATE 攔截；DB 角色與權限已於 r3 改為**強制啟用前置條件**（見〈資料庫角色〉） |
| 重播併發 | 測試仍僅單元層；併發安全依「nonce 唯一索引＋同交易」於 B 段以真交易測試證明（目前 NOT_RUN） |

## r3 修正對照（G1 r2 必修項）
| 必修項 | 處理 |
|---|---|
| 小 span 以絕對容差放行 0.5W | 改相對誤差；新增最小可見寬 320px；重現案例（span=1e-6、外框寬 5e-7）入測，回 `SPAN_BBOX_MISMATCH`＋`RING_TOO_SMALL` |
| DB 權限只是建議 | 改為啟用前置條件：角色配置、必要權限、驗證查詢與實測；未完成前寫入端點關閉 |
| 回退狀態契約缺口 | 明訂「建立新 revision 複本」，核定綁定來源版本與其雜湊；SQL 另加新版本只能以 draft／submitted 建立 |
| 文件「逐行」舊述 | 已改為 JSON 陣列編碼 |

測試 53 項全過；後端 tsc 通過。

SQL r3 仍為離線產生、**未在任何資料庫執行（含語法試跑）— NOT_RUN**。
