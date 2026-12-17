# AP-R04｜作品圖像來源與核准流程

2026-12-17。本次盤點涵蓋這個分支的靜態檔、前端讀取路徑與後台編輯能力。未連正式服務，無法由此推算後台存量、各作品的實拍比例或授權狀態。

## 目前來源

第 3 輪仍有 9 張圖片與 1 支影片待查。未取得新授權，未把這批素材列為可販售作品實拍。後台詢價詳情只顯示已關聯的作品編號和目前公開品名連結，不以待查照片代替原作品。第 4 輪若規劃工藝頁，須另確認工序、拍攝者、人物肖像與場地的公開用途。

| 來源 | 數量或結構 | 目前用途與限制 |
| --- | --- | --- |
| `public/images/works/` 舊概念圖 | 4 個 PNG。liuguang-ring、xinggui-necklace、shanlan-bracelet、shuidi-earring | [前端篩選](../../apps/frontend/lib/standInImages.ts)比對解碼後檔名，涵蓋絕對網址、查詢參數及大小寫。改名、重傳為 UUID 或另做裁切都會失去辨識能力。 |
| `public/images/works/lumiere-ring/` | 9 個 PNG。main、angle-front、angle-side、detail-1、detail-2、ring-transparent、alpha、alpha-inverted、normal | 主圖、角度、局部、去背或加工素材。檔名無法證明實拍、對應款號與公開授權。此次只在隔離頁面以「測試用戒指」檢查操作。 |
| `public/videos/lumiere-hero.mp4` | 1 支既有影片 | [舊版資料夾對照](../../apps/frontend/lib/heroVideos.ts)依封面路徑取用。影片同樣需要確認款號、是否為示意及授權，不能當作實物證明。 |
| 後台上傳 | `POST /api/upload` → `/media/<uuid>.webp` | 接受 JPEG、PNG 和 WebP，重新編碼後公開可讀。路徑不代表來源與核准。不能上傳客戶私照、私稿或證書。舊 uploads 目錄只見佔位檔。 |
| 後台貼入 URL | Work.coverImage 字串及 Work.images 陣列 | 可混用本機與外部網址，外部內容可被替換或失效。正式資料未盤點，不推定為品牌攝影。 |

## 現有能力

- [圖片管理器](../../apps/frontend/components/admin/WorkImagesManager.tsx)可多選上傳、貼網址、左右移動、設封面、移除。第一張可自動成為封面。編輯畫面可顯示既有替代文字，未提供逐圖編輯替代文字或來源核准的控制。
- [後台寫入契約](../../apps/backend/src/modules/admin/admin-works.controller.ts)的圖片物件有 id、url、altZh、sortOrder。沒有來源分類、權利人、使用期限或核准欄位。Work 有 videoUrl 且公開快照可讀，這份管理 API 和現行表單沒有對應影片編輯入口。
- 首頁、型錄與收藏用 [WorkThumbnail](../../apps/frontend/components/works/WorkThumbnail.tsx)，與詳情共用圖片篩選。收藏 API 若只回封面就沒有次圖可替補。分享預覽依 [workMetadata](../../apps/frontend/lib/workMetadata.ts)維持純文字。
- [首頁工藝段落](../../apps/frontend/components/hero/CraftSection.tsx)另有固定使用 detail-2.png 作低透明度背景的舊設定，未經作品 API。這一輪未動首頁開場或該段素材，後續需確認背景授權及替換方式。
- 前端仍會顯示後台提供且未命中排除規則的圖片。這是已知限制，上架前須逐件查核，沒有建立「上傳等於實拍」的判斷。

## 建議規劃，尚未變更 schema

| 分類 | 所需證據 | 可使用位置 |
| --- | --- | --- |
| 實拍 | 款號、原檔、攝影者／權利人、使用範圍與期限、核准人及日期 | 核准後才能作作品封面、圖廊與縮圖。分享預覽、廣告另核對範圍。 |
| 設計示意 | 設計權屬、可公開版本、與實物差異 | 在獨立說明區明示「設計示意」，不混入作品實拍。 |
| AI 概念圖 | 生成來源及用途紀錄 | 僅供構思、氣氛或明確標示的概念說明，不作販售作品影像。 |
| 未分類／待查 | 尚缺來源或授權 | 先保留草稿，缺圖以文字說明，不按名稱補圖。 |

先用[董事長確認單](brand-confirmation.md)逐檔對照作品、檔名與授權。素材替換必須重新核准。下階段如獲同意，再設計逐張媒體識別、來源、核准狀態與用途限制，讓後台和公開 API 都能執行同一規則。不要把來源塞進替代文字或靠檔名當成永久證據。
