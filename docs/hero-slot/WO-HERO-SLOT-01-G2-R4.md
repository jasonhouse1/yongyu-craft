# WO-HERO-SLOT-01 · G2-R4 交付（R4-Z）

> 分支 `feat/wo-hero-slot-01-image`；基準 origin/main `930473b`。未合併、未部署、未連正式 DB／Railway、未執行任何 migration。

## 1. 提交

| 提交 | 內容 |
|---|---|
| e638cfc R4-A | `site_media_set_key_status` 受控入口（排他 advisory 交易鎖 7340/hashtext(keyId)）；觸發器拒絕未持鎖改 retiredAt／revokedAt（擁有者亦然）；check_approval 讀鑰匙前取共享鎖；CI 守門 `set -euo pipefail`＋`NO_COLOR`＋必須恰好 `3 passed` |
| af59ae2 R4-B | 發布服務契約 v2：撤回 v1 第 5 節錯誤承諾、改列 4 項正確承諾；撤下／發布 DB 角色分離；SQL r5 草案（未執行） |
| 8c1f265 R4-C | H02／K06 身分與權限盤點＋最小契約提案（不另建 Hero 專用登入） |
| f1aa432 R4-E | C 段：`testing/test-identity.ts` 隔離測試身分；`production-assembly.test.ts` 正式組裝匯入圖守門；C 段介面契約 |

## 2. CI 證據（真 PostgreSQL，GitHub Actions）

| Run | HEAD | PG 18.7（驗收） | PG 16.16（相容） |
|---|---|---|---|
| 48563633644 | e638cfc | r4-check 65/65、acceptance 48/48、Prisma 3 passed | 同左 |
| 48565524398 | f1aa432 | r4-check 65/65、acceptance 48/48、Prisma 3 passed | 同左 |

本機：tsc 0 錯；vitest 180 passed／3 skipped（3 項為只在 CI 跑的真 DB 測試）。

## 3. R4-A 撤銷語意驗證（雙向競態，CI 兩版本皆過）

1. 撤銷交易持鎖未提交 → 發布在鑰匙鎖上等待（pg_stat_activity wait_event_type=Lock）→ 撤銷提交 → 發布 P0403；世代未推進、版本未取代、nonce 未消耗。
2. 發布交易持鎖未提交 → 撤銷等待 → 發布提交 → 撤銷完成 → `read_published` 回 `keyRevoked=true`（失去公開展示資格）。
3. 撤銷提交後，該鑰匙新核定一律 P0403。
4. 擁有者直接 UPDATE 鑰匙狀態被拒；yy_app 不能呼叫入口；未知動作、重複退役被拒。
5. 鎖序：版位列 → 鑰匙鎖；撤銷不取版位鎖，無循環等待。

## 4. R4-D Railway PR Preview 查核（唯讀）

- GitHub environments 只有 `secure-surprise / production`。
- 全部 41 筆部署皆由 railway-app[bot] 建立、環境皆為 production；本分支部署 0 筆；近 8 個 PR 無 Railway bot 留言。
- 結論（推論）：Railway 只追 main，未啟用 PR 環境。**未直接查看 Railway 後台設定**（禁止連線）。Draft PR 待 PO／GPT 確認此證據足夠後再建。

## 5. R4-E C 段進度

- 已完成：隔離測試身分、正式組裝守門（裸匯入／具名匯入／動態 import 三種反證皆抓到）、介面契約（`WO-HERO-SLOT-01-G2-R4-C-segment-interface.md`）。
- 未開始：前端後台 UI、本機 dev 啟動器、合成戒型視覺驗收（≤1px）。

## 6. 仍然 HOLD／限制

D 段前台 SSR、正式讀寫／發布／migration、main 合併／部署、新 Railway 服務。
H02 個人身分未實作 → 正式組裝高風險動作維持 503。r5 權限分離只有設計，尚未進 SQL。
