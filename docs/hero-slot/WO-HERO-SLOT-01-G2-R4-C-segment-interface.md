# WO-HERO-SLOT-01 · G2-R4 R4-E：C 段後台對位工具——介面契約與進度

> 狀態：**C 段開工（介面契約＋隔離守門）**。UI 尚未實作；實作時需邊做邊在瀏覽器實機驗證（CLAUDE.md「視覺工作交本地 Claude」）。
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

## 5. 下一步（待核准後）

1. 前端 `apps/frontend/app/admin/hero/`：上傳、點選、版位框即時預覽、錯誤清單、存草稿／送審。設計沿用後台既有 atelier 風格（DESIGN.md）。
2. 本機 dev 啟動器：後端以 MemoryStore＋testIdentityResolver＋暫存私有目錄啟動，只綁 localhost。
3. 視覺驗收：多種合成戒型在 1440×900 截圖比對，版位內戒圈圓心偏差 ≤1px（G1 R1 要求）。
