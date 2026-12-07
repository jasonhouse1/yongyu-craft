# K13 S0 全站文字候選盤點（TypeScript AST；自動產生，需人工複核）

- 程式碼版本：base `da01ba2`／head `cfdd6bb`（已排除 K13 自身模組 lib/i18n、components/i18n、app/dev，故結果等同 base 的既有站點）
- 檔案：有候選或匯入字典 45 個；以值匯入字典（非 type-only）9 個
- 候選：JSX 文字 287、可見屬性 58、metadata 1、其他含中文字串 251；其中敏感語意 95
- 依 scope：admin 365、member 104、public 51、server 28、shared 49
- 字典 key：zh 89、en 58；en 缺 31、多出 0
- **候選數不是覆蓋率分母**：literal 類多數需逐筆判斷是否實際顯示；新增功能也可能增加候選。

| 檔案 | scope | 字典 | JSX 文字 | 屬性 | meta | 其他 | 敏感 |
|---|---|---|---|---|---|---|---|
| `app/admin/campaigns/[id]/edit/page.tsx` | admin |  | 13 | 0 | 0 | 6 | 2 |
| `app/admin/campaigns/new/page.tsx` | admin |  | 12 | 4 | 0 | 5 | 1 |
| `app/admin/campaigns/page.tsx` | admin |  | 12 | 0 | 0 | 8 | 2 |
| `app/admin/inquiries/_components/InquiriesTable.tsx` | admin |  | 1 | 0 | 0 | 15 | 2 |
| `app/admin/inquiries/page.tsx` | admin |  | 3 | 0 | 0 | 0 | 0 |
| `app/admin/layout.tsx` | admin |  | 5 | 0 | 0 | 0 | 1 |
| `app/admin/login/page.tsx` | admin |  | 2 | 0 | 0 | 5 | 5 |
| `app/admin/page.tsx` | admin |  | 2 | 0 | 0 | 4 | 0 |
| `app/admin/works/_components/WorksArchive.tsx` | admin |  | 109 | 36 | 0 | 57 | 22 |
| `app/admin/works/[id]/edit/page.tsx` | admin |  | 15 | 0 | 0 | 12 | 7 |
| `app/admin/works/new/page.tsx` | admin |  | 11 | 2 | 0 | 4 | 3 |
| `components/admin/ImageUploader.tsx` | admin |  | 4 | 2 | 0 | 2 | 2 |
| `components/admin/WorkImagesManager.tsx` | admin |  | 5 | 4 | 0 | 5 | 2 |
| `app/member/favorites/page.tsx` | member |  | 5 | 1 | 0 | 0 | 0 |
| `app/member/forgot-password/page.tsx` | member |  | 8 | 0 | 0 | 3 | 6 |
| `app/member/inquiries/page.tsx` | member |  | 5 | 0 | 0 | 12 | 0 |
| `app/member/layout.tsx` | member |  | 2 | 0 | 0 | 4 | 1 |
| `app/member/login/page.tsx` | member |  | 6 | 0 | 0 | 4 | 7 |
| `app/member/page.tsx` | member |  | 2 | 0 | 0 | 7 | 1 |
| `app/member/register/page.tsx` | member |  | 9 | 0 | 0 | 5 | 8 |
| `app/member/reset-password/page.tsx` | member |  | 7 | 0 | 0 | 5 | 8 |
| `app/member/settings/page.tsx` | member |  | 8 | 0 | 0 | 11 | 10 |
| `app/about/page.tsx` | public | ✓ | 1 | 0 | 0 | 6 | 0 |
| `app/contact/page.tsx` | public | ✓ | 2 | 0 | 0 | 0 | 0 |
| `app/inquiry/_components/InquiryForm.tsx` | public | ✓ | 7 | 1 | 0 | 1 | 0 |
| `app/inquiry/page.tsx` | public | ✓ | 7 | 0 | 0 | 6 | 0 |
| `app/layout.tsx` | public | ✓ | 0 | 0 | 1 | 2 | 0 |
| `app/not-found.tsx` | public | ✓ | 0 | 0 | 0 | 0 | 0 |
| `app/page.tsx` | public | ✓ | 5 | 0 | 0 | 0 | 0 |
| `app/works/[category]/[id]/page.tsx` | public | ✓ | 4 | 0 | 0 | 5 | 0 |
| `app/works/loading.tsx` | public |  | 1 | 0 | 0 | 0 | 0 |
| `app/works/page.tsx` | public | ✓ | 2 | 0 | 0 | 0 | 0 |
| `lib/server/media/image.ts` | server |  | 0 | 0 | 0 | 4 | 0 |
| `lib/server/media/policy.ts` | server |  | 0 | 0 | 0 | 3 | 0 |
| `lib/server/media/service.ts` | server |  | 0 | 0 | 0 | 12 | 2 |
| `lib/server/media/storage.ts` | server |  | 0 | 0 | 0 | 9 | 0 |
| `components/hero/CraftSection.tsx` | shared |  | 0 | 0 | 0 | 3 | 0 |
| `components/hero/RingHero.tsx` | shared |  | 4 | 0 | 0 | 8 | 0 |
| `components/ui/BackButton.tsx` | shared |  | 0 | 0 | 0 | 1 | 0 |
| `components/ui/CampaignBanner.tsx` | shared |  | 0 | 1 | 0 | 0 | 0 |
| `components/ui/FavoriteButton.tsx` | shared |  | 0 | 2 | 0 | 0 | 0 |
| `components/ui/Footer.tsx` | shared |  | 3 | 0 | 0 | 4 | 0 |
| `components/ui/WorkGallery.tsx` | shared |  | 0 | 5 | 0 | 1 | 0 |
| `components/works/WorksGallery.tsx` | shared |  | 5 | 0 | 0 | 0 | 3 |
| `lib/categories.ts` | shared |  | 0 | 0 | 0 | 12 | 0 |

## 逐筆清單

### `app/admin/campaigns/[id]/edit/page.tsx`

- L62 literal ⚠：載入失敗
- L68 literal：活動標題必填
- L90 literal ⚠：儲存失敗
- L107 jsxText：載入中...
- L112 jsxText：編輯活動橫幅
- L114 jsxText：← 返回列表
- L122 jsxText：活動標題 *
- L127 jsxText：副標題
- L133 jsxText：按鈕文字
- L137 jsxText：連結網址
- L144 jsxText：開始日期
- L148 jsxText：結束日期
- L155 jsxText：背景色
- L163 jsxText：強調色
- L175 jsxText：啟用
- L186 literal：儲存中...
- L186 literal：儲存變更
- L193 jsxText：預覽
- L204 literal：活動標題

### `app/admin/campaigns/new/page.tsx`

- L38 literal：活動標題必填
- L60 literal ⚠：儲存失敗
- L80 jsxText：新增活動橫幅
- L82 jsxText：← 返回列表
- L91 jsxText：活動標題 *
- L92 attr：春季特展開幕
- L96 jsxText：副標題
- L97 attr：限時優惠 · 手工珠寶展
- L102 jsxText：按鈕文字
- L103 attr：了解更多
- L106 jsxText：連結網址
- L107 attr：/works
- L113 jsxText：開始日期
- L117 jsxText：結束日期
- L124 jsxText：背景色
- L132 jsxText：強調色
- L144 jsxText：立即啟用
- L155 literal：儲存中...
- L155 literal：建立活動
- L162 jsxText：預覽
- L178 literal：活動標題

### `app/admin/campaigns/page.tsx`

- L30 literal：停用
- L33 literal：排程中
- L34 literal：已過期
- L35 literal：進行中
- L74 literal ⚠：確認刪除此活動？
- L88 jsxText：活動橫幅
- L93 jsxText：+ 新增活動
- L98 jsxText：載入中...
- L100 jsxText：尚無活動
- L106 jsxText：標題
- L107 jsxText：副標題
- L108 jsxText：狀態
- L109 jsxText：期間
- L110 jsxText：顏色
- L111 jsxText：操作
- L127 literal：無限期
- L146 literal：停用
- L146 literal：啟用
- L152 jsxText：編輯
- L158 jsxText ⚠：刪除

### `app/admin/inquiries/_components/InquiriesTable.tsx`

- L41 literal：新詢價
- L42 literal：待處理
- L43 literal：已回覆
- L44 literal：已聯繫
- L45 literal：洽談中
- L46 literal：已完成
- L47 literal：已結案
- L84 literal ⚠：更新失敗
- L87 literal ⚠：更新失敗，請重試
- L94 jsxText：尚無詢價
- L102 literal：姓名 / Email
- L102 literal：類型
- L102 literal：狀態
- L102 literal：日期
- L102 literal：更新狀態
- L195 literal：確認

### `app/admin/inquiries/page.tsx`

- L29 jsxText：詢價管理
- L30 jsxText：共
- L30 jsxText：筆

### `app/admin/layout.tsx`

- L49 jsxText：永裕工藝 Admin
- L52 jsxText：作品
- L55 jsxText：詢價
- L58 jsxText：活動
- L67 jsxText ⚠：登出

### `app/admin/login/page.tsx`

- L15 literal：請輸入 Admin Key
- L26 literal ⚠：金鑰錯誤
- L33 literal ⚠：連線失敗，請稍後再試
- L65 jsxText ⚠：後台登入
- L78 jsxText：ADMIN KEY
- L121 literal ⚠：登入中...
- L121 literal ⚠：登入

### `app/admin/page.tsx`

- L6 literal：作品管理
- L7 literal：新增、編輯、下架作品
- L12 literal：詢價管理
- L13 literal：查看並處理客戶詢價
- L21 jsxText：控制台
- L22 jsxText：永裕工藝後台管理系統

### `app/admin/works/_components/WorksArchive.tsx`

- L15 literal：已發佈
- L15 literal：草稿
- L15 literal：已封存
- L16 literal ⚠：固定價格
- L16 literal ⚠：價格區間
- L16 literal：詢價制
- L26 literal：未設定
- L29 literal：… 起
- L30 literal：至 …
- L31 literal：未設定
- L81 literal：玫瑰
- L83 literal：黃金
- L85 literal：翡翠
- L115 attr：… 封面
- L122 attr：…示意線稿（尚未上傳封面）
- L124 jsxText：示意
- L322 literal ⚠：更新失敗
- L372 literal ⚠：… 筆更新成功、… 筆失敗；已與伺服器同步
- L373 literal ⚠：… 筆成功、… 筆失敗；無法重新同步、狀態不確定，已鎖定批次與匯出，請重新載入
- L382 literal：已將 … 筆設為「…」
- L398 literal ⚠：復原時 … 筆失敗；已與伺服器同步
- L399 literal ⚠：復原時 … 筆失敗、無法重新同步，請重新載入確認
- L431 literal：名稱
- L431 literal：分類
- L431 literal：材質
- L431 literal：狀態
- L431 literal ⚠：價格模式
- L431 literal ⚠：價格
- L431 literal：封面
- L431 literal：更新
- L432 literal：、
- L442 literal：已上傳
- L442 literal：待補
- L453 literal：已匯出 … 筆作品
- L464 jsxText：工作空間
- L467 jsxText：營運總覽
- L471 jsxText：作品管理
- L475 jsxText：媒體資產庫
- L475 jsxText：規劃
- L479 jsxText：分類與標籤
- L479 jsxText：規劃
- L483 jsxText：客戶與工坊
- L486 jsxText：詢價案件
- L490 jsxText：客戶檔案
- L490 jsxText：規劃
- L494 jsxText：品牌營運
- L497 jsxText：活動管理
- L501 jsxText：系統與權限
- L501 jsxText：規劃
- L508 literal：所有作品
- L509 literal：已發佈
- L510 literal：草稿
- L511 literal：待補封面
- L512 literal：已封存
- L515 literal：篩選結果
- L518 literal：所有作品
- L518 literal：完整作品檔案
- L519 literal：已發佈
- L519 literal：展示於官網
- L520 literal：待整理草稿
- L520 literal：尚未公開
- L521 literal：待補封面
- L521 literal：需上傳實拍照
- L527 attr：主要導覽
- L529 attr：YY
- L530 jsxText：YY
- L533 jsxText：永裕工藝
- L534 jsxText：ATELIER OFFICE
- L541 jsxText：切換工作色調
- L545 jsxText ⚠：登出
- L548 jsxText：作品檔案室 · 正式資料
- L550 jsxText：操作即時寫入資料庫
- L558 jsxText：YY
- L559 jsxText：／
- L560 jsxText：商品管理
- L561 jsxText：／
- L562 jsxText：作品檔案室
- L565 attr：切換亮暗色
- L565 attr：切換亮暗色
- L568 jsxText ⚠：登出
- L575 jsxText：THE WORKS ARCHIVE
- L576 jsxText：作品檔案室
- L577 jsxText：讓每一件作品，有跡可循。以分類、材質與發佈狀態管理珠寶檔案。
- L580 attr：資料未完整載入，暫停用匯出
- L582 jsxText：匯出結果
- L586 jsxText：新增作品
- L594 jsxText：無法確認作品資料是否最新
- L595 jsxText ⚠：後端連線或權限異常、或重新同步失敗，下方清單可能不是最新或完整內容。批次管理與匯出已暫停用，請重新載入確認。
- L597 jsxText：重新載入
- L604 jsxText：無法確認作品清單為完整
- L606 jsxText：目前目錄約
- L606 jsxText：筆，已載入
- L607 jsxText：筆，但無法確認為完整清單（可能超過載入上限，或分頁期間資料變動）。為避免誤判，批次管理與匯出已暫停用。萬筆級的伺服器端搜
- L610 jsxText：重新載入
- L631 jsxText：作品分類
- L635 jsxText：全部分類
- L646 jsxText：材質索引
- L648 jsxText：尚無材質資料
- L656 jsxText：常用檢視
- L659 jsxText：可將常用篩選條件儲存為檢視（記住於此瀏覽器）。
- L669 attr ⚠：刪除檢視「…」
- L670 attr ⚠：刪除此檢視
- L684 attr：作品清單
- L699 jsxText：儲存檢視
- L714 attr：搜尋作品
- L715 attr：名稱、Slug、材質、分類…
- L725 jsxText：Ctrl K
- L727 attr：列表檢視
- L727 attr：列表檢視
- L730 attr：圖廊檢視
- L730 attr：圖廊檢視
- L735 jsxText：篩選
- L740 attr：分類
- L741 jsxText：所有分類
- L748 attr：材質
- L749 jsxText：所有材質
- L756 attr：發佈狀態
- L757 jsxText：所有狀態
- L758 jsxText：已發佈
- L759 jsxText：草稿
- L760 jsxText：已封存
- L762 attr：封面狀態
- L763 jsxText：全部封面
- L764 jsxText：待補封面
- L765 jsxText：已有封面
- L768 jsxText：重設
- L776 jsxText：筆作品
- L777 literal：顯示 …–…
- L777 literal：沒有符合條件的結果
- L780 jsxText：排序
- L781 attr：排序
- L782 jsxText：最近更新
- L783 jsxText：名稱
- L784 jsxText：Slug
- L791 jsxText：已選
- L791 jsxText：筆
- L792 jsxText：設為草稿
- L793 jsxText：設為發佈
- L794 jsxText：批次封存
- L795 jsxText：取消選取
- L796 jsxText：資料未完整載入，批次操作已暫停用
- L803 jsxText：找不到符合條件的作品
- L804 jsxText：試試較短的關鍵字，或移除材質 / 分類篩選。
- L805 jsxText：清除篩選
- L816 attr：選取目前頁面
- L821 jsxText：作品 / Slug
- L822 jsxText：分類 / 材質
- L823 jsxText：狀態
- L824 jsxText ⚠：價格模式
- L825 jsxText：封面
- L826 jsxText：更新
- L827 jsxText：操作
- L837 attr：選取 …
- L849 attr：精選
- L860 literal：、
- L870 attr ⚠：此價格模式尚未在完整編輯填寫金額，前台不會顯示價格
- L871 jsxText ⚠：未設金額
- L877 literal：已上傳
- L877 literal：待補封面
- L881 attr：快速編輯 …
- L881 attr：快速編輯
- L900 attr：選取 …
- L911 literal：、
- L913 literal：已有封面
- L913 literal：待補封面
- L922 jsxText：每頁
- L929 attr：每頁筆數
- L937 jsxText：筆
- L940 attr：上一頁
- L953 attr：下一頁
- L963 jsxText ⚠：縮圖標示「示意」者為線稿識別符號，代表該作品尚未上傳封面照片；其餘為實際上傳的作品照片。狀態、精選與封存變更會即時寫入資
- L1019 jsxText：復原
- L1040 literal：、
- L1083 attr：編輯 …
- L1089 attr：關閉
- L1097 jsxText：作品素材
- L1099 literal：已上傳封面照片
- L1099 literal：尚未上傳封面（清單顯示示意線稿）
- L1101 jsxText：上傳與多視角圖片在「完整編輯」。
- L1104 jsxText：完整編輯（含圖片、描述、定價）
- L1109 jsxText：基本資料
- L1112 jsxText：作品名稱
- L1113 attr：輸入作品名稱
- L1116 jsxText：副標題
- L1117 attr：（選填）
- L1120 jsxText：主要分類
- L1130 jsxText ⚠：價格模式
- L1139 jsxText ⚠：價格模式與金額統一於「完整編輯」調整（目前：
- L1139 jsxText：，
- L1139 jsxText：）
- L1140 literal ⚠：；此模式尚未設定金額，前台不會顯示價格
- L1144 jsxText：發佈狀態
- L1154 jsxText：上架販售
- L1156 jsxText：是
- L1157 jsxText：否
- L1161 jsxText：材質（以「、」或逗號分隔）
- L1162 attr：例如：18K 黃金、鉑金 Pt950
- L1167 jsxText：設為精選（首頁 / 精選區顯示）
- L1172 jsxText：說明
- L1174 jsxText ⚠：作品名稱必填。此處儲存即寫入資料庫；描述、故事、定價金額、SEO 與多視角圖片等完整欄位請用「完整編輯」。
- L1178 jsxText：取消
- L1180 jsxText：儲存變更

### `app/admin/works/[id]/edit/page.tsx`

- L85 literal ⚠：載入作品失敗
- L91 literal：作品名稱必填
- L120 literal ⚠：儲存失敗
- L127 literal ⚠：確認刪除（封存）此作品？
- L137 literal ⚠：刪除失敗
- L153 jsxText：載入中...
- L159 jsxText：編輯作品
- L161 jsxText：← 返回列表
- L169 literal ⚠：刪除中...
- L169 literal：封存作品
- L177 jsxText：作品名稱（中）*
- L181 jsxText：作品名稱（英）
- L187 jsxText：副標題
- L192 jsxText：作品描述
- L197 jsxText：作品故事
- L202 jsxText：作品圖片（多視角 + 選封面）
- L213 jsxText：分類
- L219 jsxText：狀態
- L225 jsxText：排序
- L232 jsxText ⚠：價格類型
- L239 jsxText ⚠：價格（NT$）
- L244 jsxText：幣別
- L254 literal：精選
- L254 literal：可購買
- L254 literal：可客製
- L267 literal：儲存中...
- L267 literal：儲存變更

### `app/admin/works/new/page.tsx`

- L43 literal：作品名稱必填
- L72 literal ⚠：儲存失敗
- L93 jsxText：新增作品
- L95 jsxText：← 返回列表
- L104 jsxText：作品名稱（中）*
- L105 attr：Lumière Ring
- L108 jsxText：作品名稱（英）
- L109 attr：Lumiere Ring
- L114 jsxText：副標題
- L119 jsxText：作品圖片（多視角 + 選封面）
- L130 jsxText：分類
- L136 jsxText：狀態
- L145 jsxText ⚠：價格類型
- L152 jsxText ⚠：價格（NT$）
- L161 jsxText：精選作品
- L176 literal：儲存中...
- L176 literal：新增作品

### `components/admin/ImageUploader.tsx`

- L28 literal ⚠：上傳失敗
- L34 literal ⚠：上傳失敗
- L51 jsxText：商品圖片上傳後可公開讀取。請勿上傳客戶照片、私密設計稿或證書。
- L58 attr：preview
- L92 jsxText：上傳中...
- L94 jsxText：點擊或拖曳上傳圖片
- L94 jsxText：JPG · PNG · WebP · 最大 10MB
- L111 attr：或直接貼上圖片 URL

### `components/admin/WorkImagesManager.tsx`

- L44 literal ⚠：上傳失敗
- L51 literal ⚠：上傳失敗
- L75 literal：貼上圖片 URL：
- L89 jsxText：封面
- L93 attr：設為封面
- L93 jsxText：設封面
- L95 attr：左移
- L96 attr：右移
- L97 attr：移除
- L107 jsxText：商品圖片上傳後可公開讀取。請勿上傳客戶照片、私密設計稿或證書。
- L116 literal：上傳中…
- L116 literal：＋ 上傳圖片（可多選）
- L118 jsxText：貼上 URL
- L121 jsxText：第一張自動設為封面；點各圖「設封面」可改。封面顯示於卡片/詳情主圖，全部圖片用於多視角圖廊。

### `app/member/favorites/page.tsx`

- L45 jsxText：FAVOURITES
- L48 jsxText：收藏作品
- L50 jsxText：載入中...
- L53 jsxText：尚未收藏任何作品
- L55 jsxText：瀏覽作品 →
- L87 attr：取消收藏

### `app/member/forgot-password/page.tsx`

- L26 literal ⚠：連線失敗，請稍後再試
- L39 jsxText：EMAIL SENT
- L41 jsxText：如果此 Email 已註冊，重設連結已寄出，請查看信箱。
- L47 jsxText ⚠：返回登入
- L65 jsxText：永裕工藝
- L68 jsxText ⚠：FORGOT PASSWORD
- L71 jsxText：輸入您的 Email，我們將寄出重設連結。
- L75 jsxText：EMAIL
- L89 literal ⚠：送出中...
- L89 literal ⚠：送出
- L94 jsxText ⚠：返回登入

### `app/member/inquiries/page.tsx`

- L18 literal：新詢價
- L18 literal：處理中
- L18 literal：已回覆
- L19 literal：已聯繫
- L19 literal：洽談中
- L19 literal：已完成
- L19 literal：已關閉
- L23 literal：作品詢價
- L23 literal：客製化
- L23 literal：預約
- L24 literal：企業合作
- L24 literal：海外詢問
- L46 jsxText：INQUIRIES
- L49 jsxText：詢價記錄
- L51 jsxText：載入中...
- L54 jsxText：尚無詢價記錄
- L56 jsxText：開始詢價 →

### `app/member/layout.tsx`

- L48 literal：總覽
- L49 literal：收藏
- L50 literal：詢價記錄
- L51 literal：設定
- L67 jsxText：YY
- L88 jsxText ⚠：登出

### `app/member/login/page.tsx`

- L31 literal ⚠：登入失敗
- L38 literal ⚠：連線失敗，請稍後再試
- L63 jsxText：永裕工藝
- L66 jsxText ⚠：MEMBER LOGIN
- L70 jsxText：EMAIL
- L77 jsxText ⚠：密碼
- L91 literal ⚠：登入中...
- L91 literal ⚠：登入
- L96 jsxText：還沒有帳號？
- L99 jsxText ⚠：忘記密碼

### `app/member/page.tsx`

- L36 literal：收藏作品
- L36 literal：件
- L37 literal：詢價記錄
- L37 literal：則
- L38 literal：帳號設定
- L50 jsxText ⚠：信箱驗證成功，歡迎加入永裕工藝。
- L54 literal：歡迎，…
- L54 literal：會員中心
- L83 jsxText：瀏覽作品 →

### `app/member/register/page.tsx`

- L19 literal ⚠：密碼至少 8 個字元
- L30 literal ⚠：註冊失敗
- L35 literal ⚠：連線失敗，請稍後再試
- L56 jsxText：VERIFICATION SENT
- L59 jsxText ⚠：驗證信已寄出，請至信箱點擊連結完成驗證後登入。
- L65 jsxText ⚠：前往登入
- L84 jsxText：永裕工藝
- L87 jsxText：MEMBER REGISTER
- L91 jsxText：EMAIL
- L95 jsxText：姓名（選填）
- L99 jsxText ⚠：密碼（至少 8 字元）
- L114 literal ⚠：送出中...
- L114 literal：建立帳號
- L119 jsxText ⚠：已有帳號？前往登入

### `app/member/reset-password/page.tsx`

- L19 literal ⚠：密碼至少 8 字元
- L29 literal ⚠：重設失敗
- L32 literal ⚠：連線失敗，請稍後再試
- L44 jsxText：無效的重設連結
- L56 jsxText：DONE
- L58 jsxText ⚠：密碼已重設，請使用新密碼登入。
- L64 jsxText ⚠：前往登入
- L82 jsxText：永裕工藝
- L85 jsxText ⚠：RESET PASSWORD
- L89 jsxText ⚠：新密碼（至少 8 字元）
- L104 literal：重設中...
- L104 literal ⚠：重設密碼

### `app/member/settings/page.tsx`

- L44 literal ⚠：儲存失敗
- L46 literal：已更新
- L48 literal ⚠：連線失敗
- L56 literal ⚠：新密碼至少 8 字元
- L66 literal ⚠：更新失敗
- L67 literal ⚠：密碼已更新
- L71 literal ⚠：連線失敗
- L92 jsxText：帳號設定
- L97 jsxText：PROFILE
- L100 jsxText：EMAIL（不可更改）
- L104 jsxText：姓名
- L108 jsxText：電話
- L114 literal：儲存中...
- L114 literal：儲存
- L121 jsxText ⚠：CHANGE PASSWORD
- L124 jsxText ⚠：目前密碼
- L128 jsxText ⚠：新密碼（至少 8 字元）
- L134 literal：更新中...
- L134 literal ⚠：更新密碼

### `app/about/page.tsx`

- L20 literal：創立年份
- L21 literal：累計作品
- L22 literal：製作工序
- L23 literal：服務年資
- L24 literal：手工製作
- L25 literal：創作可能
- L53 jsxText：CRAFTSMANSHIP · SINCE TAIWAN

### `app/contact/page.tsx`

- L38 jsxText：CONTACT
- L113 jsxText：拜訪我們的工坊

### `app/inquiry/_components/InquiryForm.tsx`

- L81 jsxText：感謝您的信任
- L89 jsxText：師傅將在 48 小時內親自回覆您。
- L137 jsxText：您的名字 *
- L153 jsxText：聯絡方式（Email）*
- L169 jsxText：電話（選填）
- L184 jsxText：您對哪件作品感興趣
- L209 jsxText：告訴我們您的故事（選填）
- L217 attr：可以是一個場合、一段記憶、或是您心中的畫面⋯⋯
- L243 literal：開始對話

### `app/inquiry/page.tsx`

- L38 jsxText：YY
- L67 jsxText：INQUIRY
- L76 jsxText：PRIVATE CONSULTATION
- L87 jsxText：與師傅對話
- L97 jsxText：每一件作品，都從一個故事開始
- L104 jsxText：您正在詢問：
- L139 jsxText：每一件作品，都從一段對話開始
- L143 literal：48 小時回覆
- L143 literal：師傅親自回覆每一封詢問
- L144 literal：台灣手工製作
- L144 literal：每件作品皆由師傅手工打造
- L145 literal：客製化服務
- L145 literal：從設計到完成全程陪伴

### `app/layout.tsx`

- L28 literal：永裕工藝 · 手工金工精品
- L31 meta：台灣手工金工精品，每一道工序都承載著心意
- L35 literal：永裕工藝

### `app/page.tsx`

- L28 jsxText：SELECTED WORKS
- L53 jsxText：查看作品 →
- L105 jsxText：精選作品即將呈現
- L114 jsxText：每一件手工金工作品都在細細打磨中。歡迎先瀏覽完整作品集，或與我們談談您心中的那一件。
- L126 jsxText：瀏覽全部作品 →

### `app/works/[category]/[id]/page.tsx`

- L28 literal：精選材質
- L29 literal：傳統工法
- L30 literal：… 道
- L30 literal：多道
- L51 jsxText：YY
- L104 literal：工序
- L129 jsxText：STORY
- L178 jsxText：這件作品，等待屬於它的主人
- L181 jsxText：開始對話

### `app/works/loading.tsx`

- L35 jsxText：載入中

### `app/works/page.tsx`

- L50 jsxText：YY
- L85 jsxText：CATALOGUE

### `lib/server/media/image.ts`

- L28 literal：處理後圖片過大
- L45 literal：處理後圖片過大
- L46 literal：圖片處理逾時，請使用較小的圖片
- L47 literal：圖片無法處理，請使用有效的靜態 JPG、PNG 或 WebP

### `lib/server/media/policy.ts`

- L22 literal：圖片服務暫時無法使用
- L23 literal：上傳逾時或已取消
- L49 literal：上傳忙碌中，請稍後再試

### `lib/server/media/service.ts`

- L17 literal ⚠：請先登入後台
- L23 literal ⚠：上傳來源驗證失敗
- L29 literal：請提供單張圖片
- L31 literal：圖片不可超過 10 MiB
- L32 literal：請提供單張圖片
- L47 literal：圖片不可超過 10 MiB
- L59 literal：請提供單張圖片
- L70 literal：請提供單張圖片
- L77 literal：請提供單張圖片
- L81 literal：請提供單張圖片
- L82 literal：圖片不可超過 10 MiB
- L87 literal：僅接受實際格式相符的 JPG、PNG 或 WebP

### `lib/server/media/storage.ts`

- L40 literal：上傳逾時或已取消
- L53 literal：處理後圖片過大
- L57 literal：圖片儲存容量不足
- L66 literal：圖片儲存容量不足
- L98 literal：圖片儲存容量不足
- L110 literal：找不到圖片
- L116 literal：找不到圖片
- L122 literal：找不到圖片
- L134 literal：找不到圖片

### `components/hero/CraftSection.tsx`

- L10 literal：十八克拉
- L11 literal：三週鍛造
- L12 literal：一件傳世

### `components/hero/RingHero.tsx`

- L7 literal：永
- L7 literal：裕
- L7 literal：工
- L7 literal：藝
- L129 jsxText：YY
- L133 literal：作品
- L133 literal：關於
- L133 literal：聯絡
- L133 literal：會員
- L205 jsxText：每一枚，皆為此刻而生
- L213 jsxText：台灣手工金工 · 手工訂製
- L222 jsxText：SCROLL

### `components/ui/BackButton.tsx`

- L5 literal：返回

### `components/ui/CampaignBanner.tsx`

- L133 attr：關閉活動通知

### `components/ui/FavoriteButton.tsx`

- L55 attr：取消收藏
- L55 attr：加入收藏

### `components/ui/Footer.tsx`

- L4 literal：作品
- L5 literal：關於
- L6 literal：聯絡
- L7 literal：詢價
- L28 jsxText：永裕工藝
- L36 jsxText：YONGYU CRAFT
- L73 jsxText：© 2026 永裕工藝. All rights reserved.

### `components/ui/WorkGallery.tsx`

- L23 literal：多視角
- L92 attr：放大檢視第 … 張：…
- L121 attr：… 放大檢視
- L138 attr：關閉
- L149 attr：上一張
- L157 attr：下一張

### `components/works/WorksGallery.tsx`

- L90 jsxText：查看詳情
- L126 jsxText ⚠：NT$
- L131 jsxText ⚠：NT$
- L136 jsxText ⚠：洽詢價格
- L149 jsxText：目前尚無作品

### `lib/categories.ts`

- L4 literal：戒指
- L5 literal：項鍊
- L6 literal：墜飾
- L7 literal：手鍊
- L8 literal：手環
- L9 literal：耳環
- L10 literal：胸針
- L11 literal：腳鍊
- L12 literal：袖扣
- L13 literal：套組
- L14 literal：訂製
- L15 literal：其他

