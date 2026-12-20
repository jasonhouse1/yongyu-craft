# T15 — 驗收規劃（K13 Adaptive Localization Engine）

> 規劃＋合成驗證範圍；真實瀏覽器/DB/API/安全/完整 CLDR 複數 **NOT_RUN**。合成 fixtures + 驗證器**已交付** `fixtures/`（共用 `fixtures/lib/k13-reference.mjs`）：`node --test …/w0-05-localization/fixtures/*.mjs` → **17/17 PASS**（全為業務測試：§2 A–H + 負對照 F01–F05，含 R1 定向複核 6 反例；7 項突變全被抓到）。**結構層斷言 ≠ 真環境證據**：真 cache/rollback/atomic switch、真頁面零複製、RTL 像素版面、完整 CLDR few·many、真 ACL/CDN 仍 **NOT_RUN**。
> 原則：**不把機翻填滿當正式驗收**；未翻譯/未核准**不冒稱已開放**；每語系分別驗收。

## 1. 覆蓋矩陣（11 語系 + 第 12 未公開測試語系）

| 面向 | 語系 | 驗收點 |
|---|---|---|
| 前台 Experience/SEO（A-09） | 11 | 已核准才發布；canonical/hreflang/sitemap 只列已核准；中文舊 URL 保留 |
| 會員通知/單據（B-07） | 11 | 通知記**實際發出版本**；數值/幣別不因語言改 |
| 後台 Operate（F-08/#59） | 11 | 導航/表格/CRUD/CRM/報表/Studio/權限標籤/toast/error/empty/aria 全 typed key；API code/state/id 不隨語言變 |
| **擴充性** | **第 12（未公開）** | **新增語系不複製頁面、不增語言欄位、入口圖示不變**、registry 加一筆即生效 |

## 2. 合成驗證器須證明（node:test，純 Node、無外部服務）

- **A. 擴充性**：加入第 12 locale → 僅需 registry + pack，頁面/schema 形狀不變（0 頁面複製、0 欄位新增）。
- **B. 增量重譯**：單一 source key 改動 → **只**其對應翻譯轉 `stale`、重譯範圍＝受影響 key；**不**全站重跑。
- **C. 核准保護**：已 `published`（人工核准）版本**不被** AI 草稿/來源更新覆蓋。
- **D. 過期阻擋**：`stale` job **不可發布**；缺重要內容譯文 → **阻擋對應頁面發布**。
- **E. 安全**：placeholder/具名參數保留、數字/日期格式正確、**HTML/注入安全**（不得破壞模板參數）、ICU 複數分支完整。
- **F. 隔離/回退**：public/member/admin pack **cache 隔離**；**匿名讀 admin pack 拒絕**；版本 **rollback** 不互相污染；fallback last-known-good → bundled `zh-TW`。
- **G. 文字方向/長度**：`ar` RTL、`vi-VN` 變音、CJK、長字串不破版（契約層以資料斷言；像素級待真瀏覽器）。
- **H. 值不變**：切換語系後數值/金價/已接受報價/機器 code **不變**；報表只格式化不改值。

## 3. 語言入口（#55 §10–§12）驗收

- **中立性**：入口圖示/按鈕外觀**無**「繁中/EN/ZH」或任何固定語言字樣、**無國旗**；新增第 12 語系**圖示不變**。
- **無障礙**：`aria-expanded/controls`、當前語言標籤走語系 key、鍵盤 Tab/方向鍵/Enter/Escape、關閉還焦、螢幕閱讀器可辨；對比 4.5:1 / 3:1。
- **狀態矩陣**：default/hover/focus-visible/pressed/open/selected/loading/success/error/retry/disabled/offline/reduced-motion，文字＋符號不單靠顏色。
- **切換可靠性**：原子更新文案 + `lang/dir` + URL/metadata + 偏好；慢網路局部進度、失敗保留舊語系可重試、不露 key、不半切換、**不丟表單/登入/篩選/3D 鏡頭、不重送 mutation**；連點只採最後有效請求。
- **Translation Studio 操作**：產生/重譯/審核發布按鈕與訪客切換**區隔**，顯示範圍/進度/權限/缺譯數，不假成功、不自動發布、不覆蓋核准。
- **兩構圖方向**（候選 A 編輯式文字入口 / B 導覽側欄語言區）置於真實首頁/作品詳情/季節場景/行動版比較，PO 視覺驗收（造型未定稿）。

## 4. 與既有測試銜接（#55）

- T12 併入：語言入口元件視覺狀態、11 語系長度/RTL/越南變音、第 12 擴充、無障礙、低效能/斷網/連點、表單狀態、季節主題一致性、前後台差異。
- 不建第二翻譯系統；尚無引擎可用時先採相容 **key fixture**。

## 5. 證據與界限

- 交付附：字典覆蓋率、驗證器 PASS/FAIL、固定 base/head SHA、命令。
- **NOT_RUN**（待 H 整合 + 真環境）：真實瀏覽器像素/RTL 版面、真實 DB entity translations、真實 API/SSR/hydration、真實 cache/CDN、安全滲透、效能門檻。
- 真實瀏覽器截圖/錄影與 PO 藝術確認於 W1–W5 視覺階段補；**自評不取代**獨立審查與 PO 確認。

## 正式實作驗收門（WEB-GPT a081adb 邊界反例登錄，W0 不再擴張驗證器）

| 驗收門 | 責任路線 |
|---|---|
| 核准證據綁定內容 hash／revision，審核後修改即失效 | F＋H |
| Preview 僅限已驗證內部角色 | A＋H |
| hreflang／sitemap 只列「該頁」已發布語系（語系候選 ≠ 頁面發布資格） | A＋F＋H |
| 語言包 manifest 必填且驗證版本＋hash | H |
| 通知紀錄與實際 pack／模板內容強綁定（不可傳入不相關版本） | B＋H |
| 發出紀錄原始值深層不可變（深凍結或序列化快照） | B＋H |
