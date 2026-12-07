# W0-05 語言入口：A/B 高擬真實機原型（隔離）

> 狀態：**原型，等 PO／董事長進行藝術審查**。不是正式實作，也不是已定稿的造型。
> 範圍：只在本機瀏覽器上，把原型注入到「真實執行中的網站頁面」來取證。
> **未修改**任何正式 layout、導覽、共享元件、`globals.css`、`DESIGN.md`、schema、API 或 lockfile，也未安裝任何依賴。

## 檔案

| 檔 | 用途 |
|---|---|
| `language-entry.proto.js` | 注入器。提供 A/B 兩案、Default 與母親節主題、RTL 切換，以及後台變體。切換方式：`window.__yyLangProto.set({variant, theme, locale})`。 |
| `stub-api.mjs` | 本機唯讀 stub API（`:3907`），不連正式後端/DB。作品圖片取自倉庫既有 public 素材：lumiere 為既有素材，其餘為前端既有的「概念暫用圖」，並非實品。另外也提供注入器檔案。 |
| `evidence/` | 真實瀏覽器（Chrome）截圖，共 11 張。 |

## 重現方式

1. 在 repo 根目錄執行 `node docs/planning/v2/w0-05-localization/prototype/stub-api.mjs 3907`。
2. 在 `apps/frontend` 執行 `NEXT_PUBLIC_API_URL=http://localhost:3907 node node_modules/next/dist/bin/next dev -p 3911`。
3. 在頁面主控台執行下列程式，即可注入原型：
   ```js
   window.__yyLangProtoInit = { variant: "A" };
   const s = document.createElement("script");
   s.id = "yyle-proto-src";
   s.textContent = await fetch("http://localhost:3907/proto/language-entry.proto.js").then(r => r.text());
   document.body.append(s);
   ```
4. 後台頁面需要 `admin_key` cookie。本機 stub 只檢查這個欄位是否存在，請自行填一個**本機測試值**，不要使用真實金鑰。

## 兩案

- **A｜編輯式導覽入口**：入口與其他導覽項目共用同一條基線。閉合時只顯示中立的細線圖形與方向提示，沒有語言字樣、地球或國旗。
  - 桌面：展開後是一張無卡片的單欄目錄，以金色頂線、細分隔線和語言自稱呈現。
  - 手機（≤640px）：改為單手操作的底部面板，含安全區處理，每列 50px。
- **B｜導覽側欄／索引**：入口開啟一個側欄。頁面的真實導覽連結會轉成不對稱的編號索引（01／02／03），語言作為索引中的一節，目前的選擇清楚可見。手機上側欄為全寬。
- **後台 Operate**：使用原生工具列密度與 system-ui 字體，放在「登出」旁，標示「介面語言」，並註明「只變更後台介面；內容編輯語言與客戶通知語言另行設定」。不套用前台的金色語言。

## 實測結果（真實 Chrome＋真實按鍵）

| 項目 | 結果 | 證據 |
|---|---|---|
| 閉合態中立、展開才顯示語言自稱 | ✅ | 10、11、01 |
| 11 個語系由 registry 依序列出（亞洲優先），未公開語系不列出 | ✅ | 01、05 |
| 開啟時焦點落在目前語言；↑↓、Home/End、Enter 可操作；Esc 關閉後焦點回到入口 | ✅ 真實按鍵 | 09（後台實測） |
| 選擇 ar 後整頁 `dir=rtl`、`lang=ar`；`aria-live` 宣告「العربية · تم التطبيق」 | ✅ | 02、03 |
| 控制項文案 key-first；缺譯時回退 en，不露出 key（後台 ar 顯示「Interface language」） | ✅ | — |
| 點擊目標 ≥44px（入口 49×44；選項 44px，手機 50px） | ✅ 量測 | — |
| B 側欄 `role=dialog`、`aria-modal`、焦點圈在側欄內 | ✅ | 04、08 |
| 母親節主題下，入口的 computed style 與 Default 完全相同（色彩與尺寸一致） | ✅ `same:true` | 10 vs 11 |
| `prefers-reduced-motion`：原型所有轉場皆停用 | 已寫入 CSS，**未在實機開啟系統設定驗證** | — |

## 實機才抓到的問題（正式實作驗收門）

1. **手機底部面板必須 portal 到 `body`**。各頁導覽使用 `backdrop-filter`，會讓 `position:fixed` 改以導覽列為定位容器，面板因此跑到畫面頂端（證據 06）。原型已修正（證據 07）。
2. **RTL 時品牌字被鏡像**。首頁 hero 以 flex 逐字排列，在 RTL 下「永裕工藝」會顯示成「藝工裕永」；YY 標誌也沒有跟著鏡像（證據 02）。正式實作時，品牌字需要隔離為 LTR（`dir="ltr"`／`unicode-bidi:isolate`）。**這是既有程式的問題，本原型不修改。**
3. **既有手機導覽在 390 寬時，「作品／關於／聯絡」被擠成逐字直排**（證據 07、08 頂部）。這與語言入口無關，但說明手機導覽本來就需要收合，可作為 B 案（索引側欄）的論據。
4. 原型本身的缺陷已在實機中修正：A 案入口與 nav gap 重複造成間距過大；面板未限高；阿拉伯文那一列因整列 RTL 而貼右，已改為只在文字上設 `dir`，維持同一基線；B 案重掛載時發生遞迴。

## 待 PO／董事長決定（不由我定案）

- A 與 B 擇一，或採桌面 A＋手機 B 的混合方案（依第 3 點，混合方案的理由較充分）。
- 中立圖形的最終造型（目前是雙對話框細線，屬於示意）、母親節環境光的強度，以及花瓣線稿要不要保留（目前是佔位，**可能偏模板感**，建議由董事長直接判斷）。
- 最終藝術造型由董事長確認。
