# V2-W1-K13-01｜S0 盤點報告與 S1 底座說明（#63）

- 分支：`feat/v2-k13-runtime-h`；base：`origin/main` @ `da01ba2`；獨立 worktree（與 #62 docs worktree 分離）。
- 本切片**零共享檔修改**、**零新依賴**、未改 package.json／lockfile／CI／schema／API／DESIGN.md。
- #62 保留作為設計與驗收證據；本分支**不含**任何原型注入器或 stub。

## 1. 「9 個檔案」核實

`grep -rl "messages/" app components lib` 實測：**9 個檔案**匯入字典（與先前結論一致）：
`app/layout.tsx`、`app/page.tsx`、`app/about/page.tsx`、`app/contact/page.tsx`、`app/inquiry/page.tsx`、
`app/inquiry/_components/InquiryForm.tsx`、`app/not-found.tsx`、`app/works/page.tsx`、`app/works/[category]/[id]/page.tsx`。
**member／admin 全部未接字典**，元件（RingHero、Footer、WorksGallery 等）也未接。

## 2. 字典狀態

| 字典 | key 數 | 狀態 |
|---|---|---|
| `messages/zh.json` | 89 | 站點基線（公開）；本分支 manifest revision 1，雜湊 `sha256-924a64…a263` |
| `messages/en.json` | 58 | **缺 31 key**；未經人工審核 → manifest `status: draft`，不可載入、不可公開 |

en 缺：works.pageTitle/pageSubtitle/filterAll/materials/techniques/dimensions/year/inquiryBtn/backToWorks/breadcrumbHome/breadcrumbWorks、
inquiry.relatedWork、about.storyBody/craftsmanship/craftBody/values/value1–3/value1Body–value3Body、
contact.subtitle/emailValue/lineValue/whatsappValue/inquiryBtn、notFound.title/message/backHome/browseWorks。

## 3. 全站文字候選盤點（#64 R05 校準後）

腳本：`apps/frontend/scripts/i18n-inventory.mjs`，改用 **TypeScript AST**（專案既有 devDependency，零新依賴），逐筆附 file:line。明細（含逐筆清單）見 `S0-inventory.generated.md`。
已排除 K13 自身模組（`lib/i18n`、`components/i18n`、`app/dev`）、import 路徑、console 參數、type-only import、型別位置字串、className/style/href 等非文字屬性。
**以 base `da01ba2` 原始快照另跑一次，數字與 head 完全相同**（證明排除正確、未把新模組算進去）。

| 指標（base da01ba2） | 數值 |
|---|---|
| 有候選或以值匯入字典的檔案 | 45（其中以值匯入字典 9） |
| JSX 文字節點 | 287 |
| 可見／報讀屬性（aria-label、title、alt、placeholder、label 等，含多行） | 58 |
| metadata title/description | 1 |
| 其他含中文字串常值（props、陣列、錯誤訊息等，需逐筆判斷是否顯示） | 251 |
| 敏感語意候選 | 95 |
| 依 scope | admin 365、member 104、shared 49、public 51、server 28 |

> 修正前（R1 時）的 42 檔／518／77 是 regex 估計，且 generated 明細誤把新模組算進去（48／573／84）；以本節為準。

**這些是「候選」不是覆蓋率分母**：literal 類很多不一定實際顯示；新增功能也可能增加候選，所以「候選數只降不升」不能當完整度證據。
S3 會逐頁人工確認並建立「已確認可見字串」清單，覆蓋率以該清單為分母。

**字典差異不等於待翻譯清單**：en 缺的 31 key 中，`contact.emailValue`／`lineValue`／`whatsappValue` 是**聯絡資料**不是翻譯；
且 `app/contact/page.tsx` 直接用它們組 `mailto:`／`wa.me` 連結——若留在語言包裡，譯包可改掉聯絡目的地。
S3 會把聯絡資料移到穩定資料來源（非語言包），en 待譯實為 28 key。

**合法例外（不抽離）**：品牌字樣「永裕工藝」logo 字形、作品名稱／客戶資料／證書／SKU／金額等動態內容（K13 §2，絕不改寫、不加語言欄位）、程式內部 log。

## 4. 共享導覽／layout 現況（S2 會動的範圍）

導覽**每頁各自內嵌**，無共用元件：

| 位置 | 檔案 | 同時被哪些 open PR 修改 |
|---|---|---|
| 首頁 hero nav | `components/hero/RingHero.tsx` | **#14、#21、#22** |
| 作品列表 | `app/works/page.tsx` | **#14、#46** |
| 作品詳頁 | `app/works/[category]/[id]/page.tsx` | **#14、#45** |
| 關於／聯絡 | `app/about/page.tsx`、`app/contact/page.tsx` | — |
| 詢價 | `app/inquiry/page.tsx`（表單 `_components/InquiryForm.tsx`：#14、#47） | 表單：**#14、#47** |
| 會員 | `app/member/layout.tsx` | **#14** |
| 後台 | `app/admin/layout.tsx` | **#14、#27** |
| 頁尾 | `components/ui/Footer.tsx` | — |
| 根 layout（`<html lang="zh-TW">`） | `app/layout.tsx` | — |

**衝突判斷**：除 about／contact／Footer／根 layout 外，所有 nav 所在檔都與 open PR 重疊。
**S2 策略**：先做**獨立**的 `components/i18n/LanguageEntry*`（新檔、不碰共享檔），再以**最小掛載點**（每個 nav 只加一行 slot）接入；
掛載順序先接無衝突檔（about／contact／根 layout），衝突檔等 #56 確認 owner／合併順序後再接，必要時 rebase 到對方合併後的 main。

## 5. 既有基線（不得退化）

- 路由：28 個 page/layout/route（中文內容、英文 path）；**無 locale 前綴、無 canonical/hreflang**；`<html lang="zh-TW">` 寫死。
- SEO：#45（作品 metadata）、#46（sitemap/robots）尚未合併 → hreflang/sitemap 擴充須在其後，且只列實際可發布頁面。
- 會員／後台：`middleware.ts` 只檢查 `admin_key` cookie **是否存在**；真正驗證在後端 `x-admin-key`。
  → 依 #63「必須用已驗證的 server auth」，admin/member 私有 pack 的伺服器端身分來源**需要後端驗證端點**，本切片不做，列為依賴。
- 3D：首頁 RingHero（WebGL）；語言切換不得重建場景／重設鏡頭（S2/S3 驗收）。

## 6. 依賴選型

**不引入 next-intl／i18next 等新依賴**（未核定）。理由：K13 已凍結的契約語意（核准證據綁 hash、scope fail-closed、回退不冒充已翻譯）
現成套件不提供，必須自寫守門層；格式化直接用平台 `Intl`（PluralRules／NumberFormat，完整 CLDR）。
測試用 `node:test`：可用 Node 24 原生 TS＋零依賴 hook（`--import ./tests/i18n/register.mjs`），或專案既有 tsx（`--conditions=react-server --import tsx`）。CI 目前不跑新測試（不改 CI，待 H 統一）。

## 7. S1 底座（本切片）

> **#64 R1 後已修正**（受控 loader、發布紀錄、發布資格等），現況以 `R1-fixes.md` 為準；本節保留為第一切片原貌。

| 檔案 | 職責 |
|---|---|
| `lib/i18n/registry.ts` | 11 語系 registry（只有 zh-TW public）；`validateRegistry`、`addLocale`（第 12 語系只在測試） |
| `lib/i18n/manifest.ts` | 不可變 manifest、canonical SHA-256、核准證據綁 revision+hash、可信人類審核人、`verifyPack` 全 fail closed |
| `lib/i18n/access.ts` | `selectPack`：scope/access 不可降級、admin/member 須伺服器 session、cacheKey 含 access/scope/locale/revision/hash |
| `lib/i18n/message.ts` | 具名參數、`Intl.PluralRules` 複數、純文字（React）與 HTML sink（全 escape）分流 |
| `lib/i18n/translator.ts` | typed `MessageKey`（由 zh.json 推導）、public/preview 模式、回退只經公開語系並標記 mixedLanguage、`pageCanPublish` |
| `lib/i18n/format.ts` | 金額 Decimal 字串→Intl，原始值/幣別不變 |
| `lib/i18n/packs.ts` | 本地版本化 manifest（zh-TW baseline；en draft）、空審核人名冊、敏感 key 清單 |
| `tests/i18n/runtime.test.ts` | 12 項測試（含 #62 六閘門對應：公開性、pack 存取、核准證據、輸出安全、複數、金額） |

**尚未接入任何頁面**（S1 為獨立模組；接入在 S2/S3）。

## 8. 阻擋項（不假完成）

| 項目 | 需要什麼 | 狀態 |
|---|---|---|
| admin/member 私有 pack 的伺服器端身分 | 後端驗證端點（admin key / member session 驗證 API） | BLOCKED：後端 API 未授權修改 |
| 遠端安全分發（CDN 簽章／DB 存 pack） | 後端／DB／基礎設施 | BLOCKED：本輪不做，僅本地 pack |
| en 公開 | 人工審核（對 revision/hash 核准）＋補 31 key | 待 PO；本分支不代核 |
| 其餘 9 語系內容 | 翻譯（本輪禁機翻） | 僅登錄、不公開 |

## 9. 回滾

本切片全為新檔（`lib/i18n/*`、`tests/i18n/*`、`scripts/i18n-inventory.mjs`、本文件夾），無任何既有檔被修改 → 回滾＝關閉 PR／revert 本 commit，對線上零影響。

## 10. 驗證紀錄

| 指令 | 結果 |
|---|---|
| `node --import ./tests/i18n/register.mjs --test tests/i18n/runtime.test.ts` | 12/12 pass |
| `eslint lib/i18n tests/i18n scripts/i18n-inventory.mjs` | 0 錯 |
| `tsc --noEmit`（apps/frontend） | 新檔 0 錯；全專案 12 錯皆為本機共用 node_modules 缺 `@playwright/test`（環境，與本分支無關，CI 有安裝） |
| `node scripts/i18n-inventory.mjs` | 見 §3 |

**NOT_RUN（本切片範圍外，S2/S3 驗收）**：真 Next SSR/hydration、深層 URL、切換全狀態、history/back、320/390/640/641/桌機寬度、RTL 實機、
鍵盤／螢幕報讀器／對比／動態減弱、低效能/無 WebGL、表單/3D 狀態保留、next build、lint。
