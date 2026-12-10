# WO-HERO-SLOT-01 · G2-R4 R4-E：C 段後台對位工具——介面契約與進度

> 狀態：**C 段工具完成第一版（UI＋隔離啟動器＋視覺驗收）**。只用合成素材、測試身分、記憶體庫；未接正式資料庫。
> 限制（G2-R3 裁定）：只用合成素材、隔離測試身分、測試介面；不得把模擬身分帶入正式組裝；D 段前台 SSR 仍 HOLD。

## 1. 工具要做什麼

在後台上傳一張 WebP，於預覽上點出「戒指外框 bbox」「戒圈圓心 (cx, cy)」「主石 stone」，即時看到它落進首屏版位框（寬 1、高 1.18W、圓心 (0.5, 0.68)）的樣子，存草稿、送審。發布／回退／撤下不在 C 段 UI（需 H02 個人身分＋總監核定）。

## 2. 使用的既有 API（皆已存在、已測）

| 步驟 | API | 回應重點 |
|---|---|---|
| 上傳 | `POST /api/admin/site-media/uploads`（`Content-Type: image/webp`，原始 bytes） | 201 `{ asset: { id, width, height, hasAlpha, fileHash, provenance } }`；422 非 WebP／動畫；503 忙碌 |
| 預覽素材 | `GET /api/admin/site-media/assets/:id/content` | WebP bytes，no-store；需個人身分（C 段用測試身分） |
| 讀版位 | `GET /api/admin/site-media/slots/hero.ring` | `{ slot{lockVersion,publishGeneration…}, draft, published }` |
| 預覽 DTO | `GET /api/admin/site-media/slots/hero.ring/preview?versionId=` | 與前台同算式的版位換算結果 |
| 存草稿 | `PUT /api/admin/site-media/slots/hero.ring/draft` `{ lockVersion, draft:{ contractVersion, assetId, alt, metadata } }` | 409 `HERO_SLOT_VERSION_CONFLICT`（lockVersion 過期）；400 `HERO_SLOT_INVALID`，`details` 為 `issues[{code,path}]`；422 素材不存在／已否決 |
| 送審 | `POST /api/admin/site-media/slots/hero.ring/submit` `{ lockVersion, versionId }` | 取代舊候選 |

## 3. metadata 由 UI 產生的規則（對應 hero-slot.contract.ts）

- 所有點為 0–1 相對座標（相對伺服器轉存後的寬高）。
- `aspect` = 伺服器回傳 `height / width`（UI 不得自填其他值；容差 1e-6）。
- `span` = bbox 可見寬 `right - left`（同上，由 bbox 推導，不另輸入）。
- `cx, cy` 為戒圈圓心；`stone` 須落在 bbox 內；bbox 與 stone 換算到版位後須在安全區（容差 0.03W）。
- 戒指可見寬 ≥ 320px（`MIN_VISIBLE_PX`），否則 400 `HERO_SLOT_INVALID`，其 `details` 含 `HERO_SLOT_RING_TOO_SMALL`。
- `effects.sweep` 需素材有 alpha。
- UI 必須逐項顯示 400 `HERO_SLOT_INVALID` 的 `details`（issues） 的 `code` 與 `path`，不得自行裁切或自動修正。

## 4. 隔離與守門（已完成）

| 項目 | 狀態 |
|---|---|
| `testing/test-identity.ts`：`x-test-identity: editor|publisher` → `user:test-*` 身分 | 已建（只供測試／dev 啟動器） |
| `production-assembly.test.ts`：從 `server.ts` 走完整匯入圖，出現 `testing/` 或測試檔即失敗 | 已建；以裸匯入、具名匯入、動態 import 三種寫法反證皆能抓到 |
| 合成素材 | 以 sharp 產生（不同戒型、透明背景），不用真實商品照 |

## 5. 實作（G2-R4 C 段續）

| 項目 | 位置 |
|---|---|
| 後台對位頁 | `apps/frontend/app/admin/hero/page.tsx`、`hero-admin.css`；後台導覽新增「主視覺」 |
| 前端換算（鏡像契約） | `apps/frontend/lib/hero-slot.ts` |
| 前後端一致性測試 | `apps/backend/src/modules/site-media/hero-slot.frontend-parity.test.ts`（常數、toFrame、擺放、驗證結果一致） |
| 本機隔離啟動器 | `apps/backend/src/modules/site-media/testing/dev-server.ts`：只綁 127.0.0.1；NODE_ENV=production 或有 DATABASE_URL 即拒絕啟動；記憶體庫＋暫存私有目錄；固定測試身分；發布環境 null（發布停用） |
| 合成素材產生器 | `apps/backend/src/modules/site-media/testing/synthetic-rings.mjs`：三種戒型（單鑽透明底、寬版無主石、偏心不透明底）＋真值 JSON |

功能：上傳 WebP；滑鼠拖外框、點圓心、點主石；像素欄位精修（0.5px）；版位框即時預覽（錨點十字、安全區虛線、換算後外框，超界轉紅）；即時提示；替代文字；光掃／反光開關（依透明度與主石自動停用）；來源核實；存草稿（409 自動重讀）；送審；伺服器 issues 逐條顯示 code／path；重複上傳友善訊息。

## 6. 視覺驗收（Playwright＋系統 Chrome 無頭，1440×900，乾淨啟動器狀態）

| 戒型 | 畫布 | 圓心偏差 dx／dy（CSS px，實際渲染矩形量測） | 存草稿 |
|---|---|---|---|
| ring-solitaire | 1600×1600 透明 | 0.008／0.005 | 第 1 版 ✓ |
| ring-wide-band | 2000×1400 透明 | 0.000／0.016 | 第 2 版 ✓ |
| ring-offcenter | 1800×1500 不透明 | −0.002／0.009 | 第 3 版 ✓ |

三種戒型在版位內戒圈圓心皆落在同一錨點，偏差 < 0.02px（要求 ≤ 1px），戒指可見寬一律等於版位寬 360px。
另驗：核實來源 → 送審成功；外框拉到 0 → 伺服器回 400 `HERO_SLOT_BBOX_OUT_OF_SAFE_AREA` 並在動作鈕旁顯示；同圖重傳 → 409 友善訊息。
唯一非預期請求：`404 GET /api/campaigns/active`（全站元件呼叫，隔離啟動器沒有活動路由；正式環境不受影響）。

## 7. 未做／限制

- 發布、回退、撤下不在 C 段 UI（需 H02 個人身分＋總監核定）。
- 正式組裝仍為 `identityUnavailable`：在正式環境此頁的素材預覽、來源核實會得到 503，屬預期。
- D 段前台 SSR 仍 HOLD。

## 8. R5-A 修訂（WO-HERO-SLOT-01-G2-R5-NEXT）

- 狀態碼以現行 API 為準（未改 API）：契約驗證失敗為 **400 `HERO_SLOT_INVALID`**（`details`＝issues 陣列）；素材不存在／已否決為 422；上傳非 WebP／動畫為 422 `HERO_ASSET_NOT_WEBP`；版本衝突為 409 `HERO_SLOT_VERSION_CONFLICT`；重複素材為 409 `HERO_ASSET_ALREADY_REGISTERED`。
- C-F01：畫面內容快照（assetId＋alt＋metadata）。只有畫面＝最後一次存入／載入的草稿才可送審；否則送審鈕停用並提示先存草稿。
- C-F02：409 不自動換 lockVersion 重存。改為顯示伺服器現況（是否有草稿、第幾版），由人選「載入伺服器內容（捨棄我的修改）」或「我已確認，以畫面內容另存新草稿」。另存只新增版本，舊草稿留在版本紀錄。
- C-F03：所有請求不丟例外，連線失敗以 status 0 回報；每個動作 `try/finally` 解除 busy。
- C-F04：換圖或重載時先清舊預覽、取消進行中的預覽請求、釋放 Blob URL；預覽只顯示屬於目前素材的圖；讀取失敗顯示可重試的錯誤，不留上一張。
- C-F05：`geometryIssue()` 防呆（有限數、在素材內、外框寬高 ≥1px），不通過不呼叫 `deriveMetadata`，避免除零；無主石時自動關閉主石反光、無透明時關閉光掃；空白欄位不視為 0。
- C-F06：標點區可 Tab 聚焦；方向鍵移動游標（Shift 每次 10px）、Enter 放點（外框按兩次 Enter 標兩個對角）、Esc 取消；精修欄位在尚無標點時可直接輸入建立。

## 9. R5-B 可重跑瀏覽器回歸與視覺證據

- 腳本：`apps/frontend/tests/hero-admin.visual.mjs`（檔頭有四步指令：產生合成戒型 → 啟動隔離後端 → 啟動前端 → 執行）。每次執行前重啟隔離後端。
- 只用合成素材、隔離啟動器內建的本機測試金鑰；不連正式 DB、不用真商品照。
- 30 項檢查：三戒型圓心偏差 ≤1px、C-F01～C-F06 各項、伺服器安全區拒絕（400 `HERO_SLOT_INVALID`／`HERO_SLOT_BBOX_OUT_OF_SAFE_AREA`）與前端提示一致、重複上傳友善提示、無非預期 HTTP 錯誤。任何一項失敗 exit 1，且仍寫出 `results.json`。
- 證據（已提交）：`docs/hero-slot/evidence/G2-R5-C-visual/`（`results.json`、`truth.json`、11 張截圖）。
- 執行中抓到並已修正：預覽失敗的「重新讀取」鈕被標點層蓋住點不到；前端提示漏了「主石點須在外框內」（後端有此規則，已補前端提示與一致性測試）；衝突面板按鈕文字被截斷。
