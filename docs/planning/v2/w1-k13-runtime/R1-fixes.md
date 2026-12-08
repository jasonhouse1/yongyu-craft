# #64 R1 修正紀錄（K13-R01–R05）

審查：#64 WEB-GPT S0/S1 R1（head 3f080e2）。本次修正於 S2 元件切片（cfdd6bb）之後。
**仍零既有共享檔修改、零新依賴、未掛任何頁面。**

## K13-R01 P0｜唯一可信載入／存取邊界 → 已修

| 項目 | 修正 |
|---|---|
| 唯一受控載入點 | 新增 `lib/i18n/server/loader.ts`（`import "server-only"`）：內容只從本地 `messages/*.json`、manifest 與發布紀錄只從 `packs.ts`；呼叫端無法注入 pack 或核准。對外只給 public translator、公開入口 DTO、頁面 SEO 語系。 |
| 偽造 pack | `verifyPack` 產生的物件加入模組私有 `WeakSet` 品牌；`selectPack`／`createTranslator`／`pageCanPublish` 只認品牌，同形複製或 JSON 往返物件一律拒。 |
| translator 繞過 selectPack | translator 逐一檢查品牌、`manifest.locale` 與 map key 一致、scope 必須 public；未公開語系的 pack 直接不參與（不回退、不外流）。 |
| preview 不驗身分 | `mode` 只接受 `"public"`；`preview` 一律 `BLOCKED`（需伺服器端可信權限，未授權）。 |
| 私有 pack／角色 | member／admin 一律 `BLOCKED`（需後端身分驗證端點，未授權）；不以 cookie 存在或 client 布林頂替；角色政策（member/admin/staff）待 H 核定，預設 deny。所有 scope 都要求公開語系。 |
| cacheKey | 加入 namespace：`access|scope|locale|namespace|r<rev>|<hash>`。 |

## K13-R02 P0｜核准完整身分／不可變快照 → 已修

| 項目 | 修正 |
|---|---|
| 核准來源 | manifest **不再帶核准**；改由受信任發布紀錄 `PUBLICATION_RECORDS`（本地固定、經 PR 審查）提供。pack 自述的 reviewerId 不讀。 |
| 完整綁定 | 紀錄須同時符合 locale＋scope＋namespace＋revision＋contentHash；非基線語系再綁 `sourceHash`＝目前基線 hash，基線改版 → 譯文判定過期。 |
| baseline | 只限 defaultLocale 的 public scope，且必須是受信任紀錄；不能自行簽發、不能宣稱 admin baseline。 |
| TOCTOU | 先**同步**取純 JSON 快照（拒 accessor、symbol key、非一般物件、空字串、`__proto__`／含點 key），再對快照雜湊，回傳同一快照並深凍結。 |
| 欄位驗證 | revision 為正的安全整數；contentHash 須 `sha256-<64 hex>`；namespace 格式；scope/access 對應。 |
| 譯文一致性 | 譯文 key 必須存在於基線；每個模板參數集合與型別須與基線一致；所有模板須符合迷你文法。 |

## K13-R03 P0｜發布資格與敏感回退 → 已修

| 項目 | 修正 |
|---|---|
| 敏感回退 | `SENSITIVE_KEYS` 改為中央清單（translator 直接匯入，呼叫端無法傳空集合逃過）；非基線語系缺自己的譯文時 `resolve` 拋 `SensitiveFallbackError`，不回退。 |
| 頁面資格 | `pageCanPublish` 與語系公開分離：須有已驗證 public pack，且頁面**每個** key（不只敏感）都有該語系自己的譯文；空頁面、缺 pack、偽造 pack 都封鎖。回傳 `missing` 與 `sensitiveMissing`。 |
| 空字串 | 在快照階段即拒（不算完成）。 |
| hreflang／sitemap | 新增 `seoLocalesForPage`／loader `getPageSeoLocales`：依每個語系的 `pageCanPublish` 結果，不以 registry 公開為準；現況只回 zh-TW。 |

## K13-R04 P1 → 已修

| 項目 | 修正 |
|---|---|
| 金額捨入 | 預設**不捨入**：小數位數＝原始值（92.50→92.50、0.01→0.01）；捨入須明確 `round` 並回 `rounded: true`。 |
| 幣別 | 須在 `Intl.supportedValuesOf("currency")` 內（不只三個大寫字母）。Decimal 規則收緊（無前導零、最多 6 位）。 |
| 訊息文法 | 改為限定迷你文法並完整消耗輸入：重複／錯拼選擇器、殘餘文字、巢狀、select、`{bad-name}`、未閉合括號一律拋錯；新增 `paramsOf`／`sameParams` 驗譯文參數。不宣稱 ICU。 |
| formatHtml | 文件明定只用於 HTML 文字節點，不可用於 URL／script／style／屬性名。 |
| registry | order 不可重複；bcp47 須為 `Intl.getCanonicalLocales` 正規形式；endonym 不可為空；`addLocale` 改用 `spec.bcp47`。 |
| Params | 仍是通用 Record（key 專屬型別需要產生器，未做）；以 `sameParams` 在載入時把關。 |

## K13-R05 P1 → 已修（部分 NOT_RUN）

| 項目 | 修正 |
|---|---|
| 盤點分母 | 掃描器改 TypeScript AST，排除 K13 自身模組與 type-only import；以 base 原始快照另跑數字相同。S0 報告 §3 改寫，標明「候選≠分母」。 |
| 聯絡資料 | 標明 `contact.*Value` 是聯絡資料、且被拿來組 mailto／wa.me；S3 移出語言包。en 待譯實為 28 key。 |
| Node 20＋tsx | 測試可用 `node --conditions=react-server --import tsx --test tests/i18n/*.test.ts`（hook 與 tsx 皆相容：無副檔名匯入、JSON 匯入、server-only）。**NOT_RUN**：本機無 Node 20、共用 node_modules 無 tsx（不安裝）。 |
| CI | 未改 CI；新測試不在 CI 內（待 H 統一）。 |

## 驗證

| 指令（apps/frontend） | 結果 |
|---|---|
| `node --import ./tests/i18n/register.mjs --test tests/i18n/*.test.ts`（Node 24.16.0） | 29/29 pass（runtime 19、loader 3、switch-controller 7） |
| `eslint components/i18n app/dev lib/i18n tests/i18n scripts/i18n-inventory.mjs` | 0 錯 |
| `tsc --noEmit` | 新檔 0 錯（全專案只有本機缺 `@playwright/test` 的既有 12 錯） |
| `node scripts/i18n-inventory.mjs`（head 與 base 快照） | 兩者相同：45 檔／9 字典／597 候選／95 敏感 |

## 剩餘風險

- **CI 不跑 i18n 測試**：若有人改 `messages/zh.json` 而沒更新 manifest，loader 會在執行時拒絕基線。現在還沒有頁面使用 loader，所以不影響線上；S3 掛頁前必須先有守門（CI 或 build 前檢查，需另提授權）。
- 私有 pack、預覽、遠端安全分發皆 BLOCKED（需後端/DB/基礎設施授權）。
