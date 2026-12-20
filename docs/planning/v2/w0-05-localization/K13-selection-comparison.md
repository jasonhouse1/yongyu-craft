# K13 — W0 選型比較（Adaptive Localization Engine）

> #61 驗收「W0 先提出選型比較」。推薦設計，**非採購授權**；具體落地待共審 + H 整合。
> 現狀（origin/main `da01ba2`）：`apps/frontend` **無任何 i18n 依賴**、App Router（Next.js 15/React 19）、有 `middleware.ts`（locale 路由須與之協調，H-08）、無 `messages/`·`locales/` 慣例。**乾淨起點**。

## 1. 分層：runtime 格式化 vs 內容管線（兩者可獨立選型）

K13 拆兩層，避免被單一套件綁死：
- **A. Runtime 格式化層**：讀已核准 locale pack、ICU 複數/數字/日期、`lang/dir`、SSR/hydration 一致。
- **B. 內容管線層**：source registry、entity translations、增量翻譯 job、Translation Studio、版本化發布。**框架無關、自建**；AI/TMS 以**可替換 provider 介面**接入。

B 層不綁任何套件（是本專案資產）；只有 A 層需在既有套件間選。

## 2. A 層 runtime 候選比較

| 方案 | App Router/SSR 契合 | ICU | 型別化 key | Bundle | 風險/成本 | 與 K13 pack/registry 契合 |
|---|---|---|---|---|---|---|
| **next-intl**（推薦） | 原生支援 Next 15 App Router、Server Component、`setRequestLocale`、middleware locale 路由 | 內建 ICU | 支援（可生成型別） | 中（tree-shakable） | 活躍、MIT；須與既有 `middleware.ts` 協調 | 高：可餵「已載入的 messages 物件」，正好對接 immutable pack |
| react-i18next / i18next | 可用但 App Router/RSC 需額外接線 | 需 `i18next-icu` 外掛 | 弱（執行期字串） | 較重、外掛多 | 成熟但 RSC 心智負擔高 | 中：pack 需轉 i18next resource 格式 |
| LinguI | 編譯期 macro、體積小 | 支援 | 強（編譯期） | 小 | macro/編譯步驟改既有 build，與「內容發布非重 build」張力 | 中：編譯期與 runtime pack 切換有摩擦 |
| 自建 thin loader | 完全可控 | 要自己實作 ICU（易錯） | 可 | 最小 | **ICU 自實作風險高**（複數/性別/RTL 數字） | 高但重造輪子 |

**推薦**：**A 層採 next-intl**（App Router 原生、ICU 現成、對接 pack 物件自然），**B 層自建**（registry/pack/studio/job）。理由：避免自寫 ICU、與 Next 15 RSC 最省接線、pack 可為 next-intl 直接消費的 messages，且 B 層可替換不綁 A。

> 決策待共審：若 H/A 實測 next-intl 與既有 `middleware.ts`/SSR/3D hydration 有衝突，退而用 next-intl 僅做格式化（不用其路由）+ 自建 locale 路由。選型以**實測 bundle/SSR/hydration** 為準，未實測不宣稱。

## 3. 內容模型（B 層）選型

- **source registry**（程式靜態訊息）：版本化 key/參數/預設文案 + hash，檔案式（JSON/TS，CI 可 AST 擷取）起步，可演進到 DB。
- **entity translations**（動態內容）：**關聯表** `(entityType, entityId, field, locale) → value + status + sourceHash + version`，唯一鍵；entityType/entityId 為**多型引用非單一真 FK**，落地採 **per-type join 或受控 authority 表**；**新增語言＝新增 row，不加欄位**。此為 K02/H 落地項（本包僅契約 + 合成 fixture）。
- **locale pack**：按 namespace 分包的**不可變**產物（manifest + schemaVersion + hash），runtime 讀取；發布＝產生新 pack 版本，非改程式。

## 4. 翻譯 provider（可替換、離線、資料治理）

- 定義**抽象 provider 介面**：`translate(batch, {sourceLocale, targetLocale, glossary, context}) → draftSegments`；實作可為 本地匯入（XLIFF/JSON）、人工、或（經核准後）AI/TMS。
- **預設不接任何外部服務**：W0 提供**無外部服務的本地匯入流程**（XLIFF/JSON 匯入 → draft → 審核 → 發布），足以驗收擴充性而不付費、不外傳。
- AI/TMS 僅在**發布前離線 job**、且**經 PO 核准**後接入；**不**傳客資/密鑰/私有詢價/未核准資料；**不**在訪客請求呼叫。
- 成本/資料治理：provider 介面讓採購決策延後；TM 優先降低 AI 用量；限額 + job 去重控成本。

## 5. 資料治理與合規（硬邊界）

- 客資、密鑰、私有詢價、未核准內容**永不外傳**。
- admin pack 與 public pack **cache/SEO/權限隔離**（見 K13 §7）。
- 中國大陸可達性/CDN/字體/合規**另案驗證**，不以翻譯代替。

## 6. 本包 W0 不做

- 不安裝任何套件、不改 `package.json`/lockfile/`next.config`/`middleware.ts`/`layout`（整合屬 H-08，須協調）。
- 不選定 AI/TMS 供應商、不付費、不接外部 API。
- 僅交付**契約 + 選型建議 + 合成 fixtures + 隔離驗證器**；真實 bundle/SSR/DB/API/安全 **NOT_RUN**。
