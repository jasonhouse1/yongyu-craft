# W0-05 — K13 Adaptive Localization Engine（11 語系）契約草案

> **工作包**：V2-W0-05（Issue #61），承接 #54 R3.3/R3.4、#55 §7–§12。**本地 Claude Code 草案交付**。
> **狀態**：申請認領中（已於 #56 回報交接+申請，待 LOCAL GPT/PO 確認唯一 owner）。確認前僅可回退的隔離文件草案。
> **形式**：純文件 / 合成 fixtures / 隔離驗證。**不改**共享 schema/migration/API/CI/layout/lockfile（未協調），**不碰**正式 DB/客資/密鑰，**不**合併/部署/付費/外部傳輸。
> base `da01ba2`；分支 `docs/v2-w0-05-localization`；Draft PR 另開。

## 0. 目的

為前台（Experience／3D-first）、會員、後台（Operate）**同一套** Adaptive Localization Engine（契約代號 **K13**）立契約：新增語言**不逐頁重寫、不每增語言加欄位**，介面文字一律以**型別化語意 key** 引用，翻譯走**發布前離線流程**（不在訪客請求中呼叫 AI），語系只影響**呈現**——數值、金價、已接受報價、機器識別碼不因語言改變。

## 1. 首批 11 語系（PO 2026-12-07 核定，亞洲優先）

`zh-TW`、`zh-CN`、`zh-HK`、`ja-JP`、`ko-KR`、`vi-VN`、`ms-MY`、`en`、`fr`、`de`、`ar`。

- **亞洲優先**，其餘同步準備；每語系**分別驗收**，未翻譯/未核准**不冒稱已開放市場**。
- `ar` = RTL；`vi-VN` 變音；CJK 與長字串為一等公民。
- **語言 ≠ 市場/國籍/幣別/配送/法律**（嚴格分離）。MY 可 `ms-MY`/`en`/適當中文；HK 可 `zh-HK`/`en`。
- `th`/`id`/`fil` 等為**未核准**後續候選，不預先宣稱。
- **第 12 個未公開測試語系**（合成）：驗收擴充性用，證明新增語系零頁面複製、零語言欄位、入口圖示不變。

## 2. 檔案

| 檔案 | 內容 |
|---|---|
| [`K13-localization-contract.md`](./K13-localization-contract.md) | 引擎契約：key-first 著作、source registry、entity translations、增量翻譯 jobs、Translation Studio、runtime locale pack、locale/market registry、public/member/admin 隔離、語言入口行為 |
| [`K13-selection-comparison.md`](./K13-selection-comparison.md) | **W0 選型比較**：i18n 執行時（next-intl / i18next / 自建 typed）、ICU、registry+pack、可替換 AI/TMS provider、成本/資料治理、無外部服務本地匯入 |
| [`T15-acceptance-plan.md`](./T15-acceptance-plan.md) | 驗收規劃：11+1 覆蓋矩陣、缺譯/敏感阻擋、核准不可覆蓋、過期不可發布、cache/rollback 隔離、RTL/長文、語言入口中立性與無障礙 |
| [`fixtures/locale-registry.fixtures.json`](./fixtures/locale-registry.fixtures.json) | 合成 11+1 locale registry、source key（含 ICU 複數/敏感旗標）、translations（draft/reviewed/published/stale/authority）、entity translations、packs（public/member/admin + 版本）、情境（值不變/長字串/變音/注入） |
| [`fixtures/k13-reference.mjs`](./fixtures/k13-reference.mjs) | **共享參考函式**（發布/核准 guard、公開 runtime/SEO/回退、pack fail-closed、escape、金額/通知）—驗證器與消費端範例共用，防分歧（R1-F 要求） |
| [`fixtures/validate.localization.test.mjs`](./fixtures/validate.localization.test.mjs) | node:test 驗證器（純 Node 無依賴）：參考函式真推導 + 反例斷言拒絕（A–H + F01–F05） |
| [`fixtures/consumer-integration.example.mjs`](./fixtures/consumer-integration.example.mjs) | **A-09 前台/SEO、B-07 會員通知、F-08 Translation Studio** 消費端接入範例（共用 k13-reference guard，contract-first mock） |
| [`language-entry-ab-drafts.md`](./language-entry-ab-drafts.md) | 語言入口 **A/B 兩款可回退構圖草案**（隔離草圖：閉合中立、展開自稱；桌/機/後台/RTL/母親節+預設主題適配、a11y）；造型待 PO 藝術確認、真實瀏覽器證據 NOT_RUN |

## 3. 不可跨越的護欄（本工作包）

- **不重開** #57/#60 已驗收契約；**不接管**現有 PR；**不碰**其他 worktree（codex-*/sec-*）。
- **不改**共享 `schema.prisma`/migration/既有 API/CI/`layout`/`globals.css`/lockfile（未經 #56 協調與 H 整合）。
- **不碰**正式 DB/客資/密鑰；**不**寄真實郵件、**不**直接 push main、**不**合併/部署。
- **不**啟動付費模型/API/TMS、**不**將客資/密鑰/私有詢價/未核准資料傳外部供應商。
- **不**自行改 `DESIGN.md`；品牌金、字體、對比、reduced-motion、前後台隔離（現行 `apps/frontend/DESIGN.md`）仍有效，需改另審。
- 語言入口**造型未定稿**（PO 藝術確認），本包只定**行為/狀態/無障礙/中立性**契約與候選方向，不落地最終視覺。

## 4. 驗收界限（不灌水）

- W0 交付 = **契約 + 選型比較 + 合成 fixtures + 隔離驗證器**；**不**採瀏覽即時 AI 當正式顯示；**不**把機翻填滿當正式驗收。
- **驗收命令**：`node --test docs/planning/v2/w0-05-localization/fixtures/*.mjs` → **19 tests / 19 pass / 0 fail**（驗證器 15：正向 A–H + 負對照 F01–F05 + F04b 可靠 locale formatter；消費端範例 4）。
- 字典覆蓋率可報；**真實瀏覽器 / DB / API / 安全 / 完整 CLDR few·many / 真 cache·rollback·atomic switch / RTL 像素版面 = NOT_RUN**（結構層斷言 ≠ 真環境證據，待 H 整合與本機瀏覽器）。
- 具體供應商、資料模型、發布機制為**推薦設計待共審**，非採購授權。
- 跨路線：A-09 前台 locale/SEO、B-07 會員通知、F-08 翻譯內容工作室、H-08 共用底座（K13/T15）；**H 單一共享 owner**，A/B/F/#59 共審。
