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
| 存草稿 | `PUT /api/admin/site-media/slots/hero.ring/draft` `{ lockVersion, draft:{ contractVersion, assetId, alt, metadata } }` | 409 lockVersion 過期；422 帶 `issues[{code,path}]` |
| 送審 | `POST /api/admin/site-media/slots/hero.ring/submit` `{ lockVersion, versionId }` | 取代舊候選 |

## 3. metadata 由 UI 產生的規則（對應 hero-slot.contract.ts）

- 所有點為 0–1 相對座標（相對伺服器轉存後的寬高）。
- `aspect` = 伺服器回傳 `height / width`（UI 不得自填其他值；容差 1e-6）。
- `span` = bbox 可見寬 `right - left`（同上，由 bbox 推導，不另輸入）。
- `cx, cy` 為戒圈圓心；`stone` 須落在 bbox 內；bbox 與 stone 換算到版位後須在安全區（容差 0.03W）。
- 戒指可見寬 ≥ 320px（`MIN_VISIBLE_PX`），否則 422 `HERO_SLOT_RING_TOO_SMALL`。
- `effects.sweep` 需素材有 alpha。
- UI 必須逐項顯示 422 `issues` 的 `code` 與 `path`，不得自行裁切或自動修正。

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
