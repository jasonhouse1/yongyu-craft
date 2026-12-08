# 英文（en）人工審核清單（#63 發布門）

> 本清單只是**審核工具**，不是核准。依 #63：en.json 存在 ≠ 核准；英文在人工審核並對「revision＋contentHash」核准前**不得公開**。
> Claude／GPT 皆不得代 PO 或審核人核准；審核人名冊（`lib/i18n/packs.ts` 的 `REVIEWERS`）目前為空。

## 1. 審核對象（固定版本）

| 欄位 | 值 |
|---|---|
| pack | `public|en`（namespace `site`） |
| revision | 1 |
| contentHash | `sha256-5b2cbcd4af4c411c2cda7c877a3a23e2d9f5ebf1754c20f62f1502306eb23474` |
| 依據的基線（sourceHash） | **目前 zh-TW r3** `sha256-c405a78d060cfbe59061c31e66565c16b017e1ef74e4ee2d760207f6c792f788`（歷史：r1 `sha256-924a64…a263`、r2 `sha256-ab7d72…3546`） |
| 現況 | `status: draft`、無發布紀錄 → loader 排除、不載入、不公開 |

內容或基線任何一字改變，hash 即不同，本清單的核准對象隨之失效，需重審。

## 2. 完整性（補齊後才可審）

- 目前 zh 103 key／en 58 key，**en 缺 45 個**＝下列舊缺 28＋r2 新增 langEntry.* 9＋r3 新增 8（en 無多出的 key）。
- [ ] r3 新增 8 個（About／Contact 原硬編碼繁中原句搬入）：about.statFounded/statWorks/statSteps/statYears/statHandmade/statPossibility、contact.workshop、common.back
- [ ] r2 新增 9 個（語言入口／目錄 UI）：langEntry.languageOpen/language/indexOpen/index/close/switching/switched/failed/retry（switching/switched/failed 含 {name}／{current} 參數）
- [ ] 舊缺 28 個（原缺 31，扣除 3 個聯絡資料）：works.pageTitle/pageSubtitle/filterAll/materials/techniques/dimensions/year/inquiryBtn/backToWorks/breadcrumbHome/breadcrumbWorks、inquiry.relatedWork、about.storyBody/craftsmanship/craftBody/values/value1/value1Body/value2/value2Body/value3/value3Body、contact.subtitle/inquiryBtn、notFound.title/message/backHome/browseWorks
- [x] `contact.emailValue`／`lineValue`／`whatsappValue` 已移出語言包（`lib/site/contact.ts`，e709426），不翻譯
- 非翻譯資料（不在本清單審核範圍）：About 品牌數字（`lib/site/brand.ts` BRAND_FIGURES，**待 PO 內容核實**）、英文裝飾眉標（BRAND_DECOR，依品牌政策不翻譯、標 lang="en"）
- 範圍說明：本清單只涵蓋 `messages/*.json`。Footer、CampaignBanner 等共享元件與根 layout 尚未遷移，**不宣稱 About／Contact 含共享內容已 100% 可翻譯**
- [ ] 參數集合與基線一致（loader 會自動拒絕不一致者）

## 3. 敏感文字（交易／法律／安全／錯誤；缺譯或錯譯即阻擋該頁發布）

- [ ] inquiry.submit／submitting／successTitle／successMessage／errorMessage：語意與中文一致，不新增承諾（如回覆時限）
- [ ] inquiry.email／phone／budgetRange：欄位名稱精確
- [ ] works.inquiryLabel／inquiryBtn／pricePrefix：價格與詢價用語不暗示報價已成立；幣別仍為 NT$／TWD，不換算
- [ ] 法律／隱私相關字串（S3 抽離後補入）

## 4. 品牌與語氣

- [ ] 品牌名稱處理（「永裕工藝」是否保留中文、英文名稱為何）— 由 PO 決定
- [ ] 工藝術語（金工、手工、客製）用詞一致，避免 AI 腔或過度行銷
- [ ] hero 標語、about 長文的語氣符合品牌

## 5. 呈現

- [ ] 長字串在 320px 不溢出、不孤字（S3 掛頁後以實機截圖驗）
- [ ] SEO：只有通過 `pageCanPublish` 的頁面列入 hreflang／sitemap

## 6. 核准方式（由人執行）

1. 審核人（真人）列入 `REVIEWERS`（kind human、active true），經 PR 審查。
2. en manifest 改 `status: published`，新增一筆 `PUBLICATION_RECORDS`（kind human、reviewerId、at、locale/scope/namespace/revision/contentHash、sourceHash＝目前 zh-TW hash），經 PR 審查。
3. registry 將 en 的 `publication` 改為 `public`——**這一步是上線決定，由 PO 核定**。
