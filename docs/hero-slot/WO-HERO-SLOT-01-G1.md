# WO-HERO-SLOT-01｜G0 開工確認＋G1 契約／資料設計（送總監核定）

狀態：**G1 待核定**。通過前不進 B 段（不寫 API、不動前台）。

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
| `aspect` | 必須等於伺服器量得高÷寬（±0.5%），可 >1 | `HERO_SLOT_ASPECT_MISMATCH` |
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
- 簽章內容（逐行）：`yongyu-hero-approval/v1`、動作（publish｜rollback）、版位、目標版本 ID、內容雜湊、一次性 nonce、簽發／到期時間（≤7 天）、裁決引用、核定者。
- 拒絕：偽造（其他金鑰）、竄改任何欄位、跨版本、發布核定拿去回退、內容已變更、過期／未來簽發、重播（nonce 已用）。
- 發布 = Admin Key（操作資格）＋ 有效核定（決策授權），兩者缺一不可；前端隱藏按鈕或傳 `approvedBy` 都無效。

### 測試（`*.test.ts`，vitest）
35 項全過：原型實測的三種素材（預設向量、正方置中、寬幅偏位）換算後戒圈中心、可見寬、主石點一致；以上所有拒絕情境；雜湊穩定性；核定 11 種情境。後端 `tsc --noEmit` 通過。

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
1. **素材事實由誰量（架構）**：上傳檔存在**前端服務**的磁碟（`/data/media`，公開路徑 `/media/<uuid>.webp`），後端讀不到。提案：後端以受控設定 `MEDIA_ORIGIN` 抓取該公開檔，只接受 `^[0-9a-f-]{36}\.webp$` 的 storageKey；自行解析 WebP 標頭（現行全為無損 VP8L，含透明時外包 VP8X；兩者標頭都含寬高與 alpha 旗標）並計算 sha256。不信任任何瀏覽器自報。替代方案：前端媒體服務以服務間密鑰回報事實（多一把密鑰、多一條信任鏈，不建議）。
2. **操作人身分**：Admin Key 無個人身分；稽核 `actor` 先記「admin-key」＋請求 ID，誠實標示「未驗證個人身分」。個人帳號是另一張工作令。
3. **核定簽發工具**：在本機指揮台新增「總監簽核定」指令（私鑰存本機、不進 repo）；總監於 G4 裁決後簽出核定 JSON，由發布者貼入後台。是否同意此流程？
4. **草稿檔案非私密**：`/media/` 公開可讀，草稿圖檔只要知道網址就看得到。依令不宣稱私密；後台上傳頁將提示「勿上傳未公開或客戶資料」。

## 風險
- R1：同輪廓換畫布的證據不足以證明真照片；B/C 段須用不同戒型與核實真照片驗證（≤1px）。
- R2：Prisma client 合併後若表未建立，公開讀取會失敗 → D 段公開端必須在查詢失敗時回退預設向量素材。
- R3：JPG／不透明素材不會自動去背 → 契約已禁止對其開光掃。
- R4：未確認 Railway 是否為 PR 建預覽環境；未確認前不推送。

未執行：真 DB、migration、瀏覽器、CI — **NOT_RUN**。
