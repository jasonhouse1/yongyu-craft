# WO-HERO-SLOT-01｜G2 後台／API（B 段）送總監核定

狀態：**G2 待核定**。範圍依 G1 r3：素材登錄／核實、版本與稽核、草稿、受保護預覽、送審、發布／回退、公開發布指標讀取。未做 C（後台工具）／D（前台 SSR）。

## 交付（`apps/backend/src/modules/site-media/`）
| 檔案 | 內容 |
|---|---|
| `webp.ts` | 靜態 WebP 結構驗證：走完整 RIFF 區塊、長度一致、恰一張影像、拒動畫／未知區塊／尾端附加資料；寬高與透明度取自影像區塊並與 VP8X 畫布互核 |
| `asset-source.ts` | 受控抓檔：`MEDIA_ORIGIN`（https；本機 http）、UUIDv4 檔名、`redirect:"error"`、10 秒逾時、20 MiB 上限（宣告與實際串流都檢查）；同一份 bytes 量測＋sha256 |
| `store.ts` | 資料存取介面（服務只依賴它） |
| `prisma-store.ts` | Prisma 實作：互動式交易、版位列 `SELECT … FOR UPDATE`、P2002 → nonce／素材重複 |
| `site-media.service.ts` | 流程：登錄、核實、存草稿（新 revision）、送審（須核實）、發布、回退（新 revision 複本、只收曾發布來源）、預覽、公開讀取（失敗回 null） |
| `site-media.controller.ts` | 路由（契約見 G1 文件 B 段表）；後台 no-store；公開 204／短快取 |
| `testing/memory-store.ts` | 測試替身（交易快照回滾、全域互斥模擬列鎖、nonce／storageKey 唯一） |
| `server.ts` | 掛載 `/api/admin/site-media`、`/api/site-media` |

## 開關（正式組態皆為關閉）
| 開關 | 預設 | 效果 |
|---|---|---|
| `SITE_MEDIA_WRITES_ENABLED` | 未設＝關 | 所有寫入（含登錄、核實、草稿、送審）503 `HERO_WRITES_DISABLED` |
| 可信個人身分 | 不存在（`identityUnavailable`） | 發布／回退 503 `HERO_PUBLISH_IDENTITY_UNAVAILABLE`；前端傳 `approvedBy`／身分欄位無效（有路由測試） |
| `HERO_APPROVAL_PUBLIC_KEY` | 未設 | 發布／回退 503 `NOT_CONFIGURED`；格式錯 `KEY_INVALID` |
| `MEDIA_ORIGIN` | 未設 | 登錄 503 `HERO_ASSET_SOURCE_NOT_CONFIGURED` |

合併後在現況下的唯一可觀察變化：`GET /api/site-media/hero.ring` 回 204（表不存在時查詢失敗被吞，前台用預設素材）；`GET /api/admin/site-media/slots/hero.ring` 需 Admin Key，表不存在時回 500（只讀、不寫）。

## G2 必驗項對照
| 必驗 | 證據（測試替身層） | 真 DB |
|---|---|---|
| 409 併發 | 同 lockVersion 同時存草稿：1 成功 1 回 409 | NOT_RUN |
| nonce 同交易消耗與失敗回滾 | 交易內 audit 寫入失敗 → 核定未消耗、指標與狀態不變，同核定重試成功；同核定同時發布只成功一次；不同版本重用 nonce → `REPLAYED` | NOT_RUN（真唯一索引與 FOR UPDATE） |
| 回退來源歷史與複本一致 | 只收「稽核曾記 published／rolled_back」且目前 superseded 的來源；submitted→superseded 來源被拒；複本內容雜湊＝來源；來源維持 superseded；發布核定不能用於回退；目前發布中版本不能當來源 | NOT_RUN |
| 草稿隔離 | 公開讀取只看發布指標；送審中、新草稿都不影響公開版本 | NOT_RUN |
| 完整靜態 WebP／同份 bytes | 12 項 WebP 測試（sharp 以正式轉存設定產生的樣本＋竄改／截斷／動畫／尾端藏檔／未知區塊／畫布不符）；抓檔 13 項（redirect、上限、檔名、origin、非 WebP） | 實際前端 `/media/` 抓取 NOT_RUN |
| 發布前重驗 | 發布前素材被換 → 422 且核定不消耗；來源改否決後不能回退；契約與內容雜湊重算 | NOT_RUN |
| 權限負例 | 無／錯 Admin Key 401；寫入關閉全端點 503；無身分 503；無權限 403；無公鑰 503 | — |

測試：**109/109 PASS**（契約 31、核定 22、WebP 12、抓檔 13、服務 21、路由 10）；後端 `tsc --noEmit` 與 `tsc` 建置 PASS。

## 限制與誠實聲明
- **測試替身 ≠ 真 DB**：SQL 觸發器、外鍵、交易隔離、`FOR UPDATE`、DB 角色權限都未在資料庫驗證（工作令禁止套用 migration）。G2 若要求真交易證據，需總監另行授權一個「拋棄式本機 Postgres」執行 SQL r3 與併發測試。
- WebP 只做結構驗證，不做逐像素解碼（後端無解碼器）；像素完整性依前端轉存（sharp）＋雜湊鎖定。
- `prisma-store.ts` 只經型別檢查，未對資料庫執行。
- 可信個人身分與發布權限另令；在那之前發布／回退只有拒絕路徑。

## 下一步（待 G2 裁定）
- C 段（後台對位工具與預覽）與 D 段（前台 SSR）仍 HOLD。
- 推送 feature branch／Draft PR：需確認 Railway 不為 PR 建預覽環境（R4，未確認）。
