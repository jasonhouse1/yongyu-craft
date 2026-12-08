# RND-DESIGN-001 — YONGYU DESIGN INTELLIGENCE v0.1
# 七模組研究報告

> **狀態**：唯讀研究完成，待本地指揮官代登 AI-Bus、開 `docs/rnd-design-001` 分支 + Draft PR  
> **執行者**：Cloud Claude（獨立研發中心）  
> **日期**：2026-12-06  
> **依據**：`RND-DESIGN-001.md`、`CLAUDE.md`、`DESIGN.md`、`FOR-CLOUD-CLAUDE.md`、`globals.css`、`RingHero.tsx`、`CraftSection.tsx`、`WorksGallery.tsx`、`PageTransition.tsx`、`Footer.tsx`、`CampaignBanner.tsx`、`layout.tsx`

---

## 模組 1 — Brand DNA（品牌核心）

### 核心主張
**「每一枚，皆為此刻而生」**（證據：`RingHero.tsx` L.205，直接寫在品牌 tagline 位置）

永裕工藝的品牌語言建立在三個相互加強的軸線上：

| 軸線 | 體現 | 證據 |
|---|---|---|
| **手工性** | 「三週鍛造」「十八克拉」「一件傳世」以巨型文字呈現 | `CraftSection.tsx` ITEMS array |
| **稀缺性** | 詢價而非購物車；無公開定價或固定價皆顯示「洽詢價格」 | `WorksGallery.tsx` L.135 |
| **時刻感** | Hero 動畫：戒指從無到有、鑽石「此刻」落入鑲座 | `RingHero.tsx` L.167-173 |

### 品牌個性關鍵字（由設計決策推導，標 INFERRED）
- **克制的精緻**：單一金色、極低透明度裝飾、留白優先 [INFERRED from globals.css 整體色彩策略]
- **工藝自信**：製作過程以詩意方式成為主角，而非僅展示成品 [INFERRED from CraftSection]
- **真實性優先**：無真圖不冒充、示意圖必標「示意」[STATED in CLAUDE.md 鐵則]

### 語氣
- 中文：**含蓄、詩意、不過度解說**（「每一枚，皆為此刻而生」、「台灣手工金工 · 手工訂製」）
- 避免：促銷感、AI 罐頭語句、英文混搭 UI 標籤

---

## 模組 2 — Art Direction（視覺美學方向）

### 色彩系統（所有數值均為 STATED，來源：globals.css + DESIGN.md）

**主架構：一暗一金**
```
主背景  #080706  — 近黑，幾乎是碳的顏色
品牌金  #C49A5A  — 全站唯一金色，warm mid-tone gold
主文字  #F0EBE0  — 暖白，偏米色，不刺眼
```

**漸層邏輯**（bandGold gradient in RingHero.tsx）：
```
頂部  #F2DCAC  — 受光面，明亮金
中部  #C49A5A  — 標準品牌金
底部  #5E4526  — 陰影面，深銅棕
```
這個三段漸層精確模擬了真實金屬在頂光下的光影行為，是品牌美學的核心技術。

**輔色使用原則**（STATED in DESIGN.md）：
- 玉色 `#3D6B5C`、燼色 `#8B4A28`：**極少用**，非必要不出現
- 錯誤色 `#f87171`：暗底可讀，取代傳統亮紅

**禁用色（STATED in DESIGN.md 明確列出）**：
`#6B6560`、`#666`、`#555`、`rgba(255,255,255,0.18/0.3)` 作為文字色  
⚠️ 注意：`Footer.tsx` L.33 目前仍使用 `#6B6560`（版權文字「YONGYU CRAFT」），屬已知低對比值違規 [NOT_VERIFIED 是否有 PR 修正中]

### 字體系統（STATED）
```
Noto Serif TC  —  品牌名、大標題、作品名、金工數字（如「十八克拉」）
Noto Sans TC   —  正文、介面、表單、次要文字
weights: 300/400/500，前台以 300 為主調（輕盈感）
```

### 光感語彙（從程式碼提取的視覺規則）
```
hero background gradient:
  radial(50% 46%, rgba(196,154,90,0.10))  — 中心暖光暈
  radial(center, transparent→rgba(0,0,0,0.6))  — 邊緣漸暗
  
Sparkle 刻面星芒:
  4 點長星 + 45° 短星 + 中心圓點
  opacity pulse 0→1→0，scale 0.2→1→0.4
  模擬鑽石切面反光瞬間
```

**光感原則**：光從作品本身發出，不是均勻打光；近黑背景讓金屬自發光。

### 噪點紋理
`globals.css` hero-bg::before 使用 SVG fractalNoise（baseFrequency 0.9，opacity 0.025）  
作用：賦予螢幕表面類似蘭皮紙的細微質感，降低純黑的廉價感 [STATED in globals.css]

---

## 模組 3 — Motion Language（動態語彙）

### 核心動態：RingHero 電影序列（7.2 秒）

```
0.00s  戒指極小（scale 0.08），中心出現
0.00–1.0s  放大到填滿螢幕（scale 9）— 由內放大
1.0–2.0s  自轉360°（rotateY，3D perspective）
2.0–3.2s  縮回（scale 1.5）停在左欄位置
3.2–4.3s  鑽石落入（y -260 → 0，rotate 520° → 0°，spring ease）
4.3–5.5s  刻面星芒連發三次（staggered）
6.3–7.2s  品牌文字逐字淡入（stagger 0.12s/字）
7.1s      Tagline 淡入
7.4s      金色橫線 + 副標淡入
8.2s      捲動提示出現
```

**關鍵設計決策**：
1. `MotionConfig reducedMotion="never"` — Hero 動畫**刻意不回應 prefers-reduced-motion**（STATED in RingHero.tsx L.109），因為這是核心敘事，不是裝飾。其他所有動畫都尊重減少動態。
2. 一個螢幕上**永遠只有一只戒指**，大到小靠同一元素 transform 完成，不是兩個元素切換（STATED in CLAUDE.md 設計說明）

### 滾動動畫（GSAP ScrollTrigger）
```
WorksGallery 卡片:  y 50 → 0, opacity 0 → 1, 交錯 0.15s, power2.out
CraftSection 文字行:  x -60 → 0, opacity 0 → 1, 交錯 0.25s, power3.out
  — 文字從左進場，強化「手工敲鑿」的方向感
```

### 頁面轉場
```
PageTransition.tsx:
  enter: opacity 0 + y 8  → opacity 1 + y 0 (0.4s, easeInOut)
  exit:  opacity 1 + y 0  → opacity 0 + y -8
```
極為克制（±8px，0.4s），僅確認頁面切換，不搶焦點。

### 動態節奏原則（INFERRED from 程式碼模式）
1. **一個主要動態時刻**（Hero），其餘都是呼應
2. 進場緩出（easeOut / power2-3.out）——物理感
3. 鑽石落下用 spring ease `[0.3, 1.25, 0.5, 1]`——有反彈、有質量感
4. 滾動觸發 `start: 'top 75-85%'` ——早啟動，不讓使用者等

---

## 模組 4 — Design Patterns（可重用準則）

### P-01：作品卡（3:4 縱向）
```
容器：  aspect-ratio 3/4，border 1px solid rgba(184,150,90,0.1)
有圖：  object-fit cover，hover scale(1.04) 0.6s ease
無圖：  Noto Serif 首字，opacity 0.12 金色，漸層近黑底
Overlay: rgba(0,0,0,0.55)，opacity 0 → 1 on hover，中央金色「查看詳情」
標籤：  categoryLabel()，金色 opacity 0.75，letter-spacing 0.2em
標題：  Noto Serif，clamp(1.2rem, 2.5vw, 1.8rem)，weight 300
材質：  Noto Sans，A8A39D，「材質A · 材質B」dot 間隔
```

### P-02：區段標籤（SECTION LABEL）
```css
font-size: 0.8rem;
color: #C49A5A;
letter-spacing: 0.5em;
text-transform: uppercase;
```
用於「CATALOGUE」「INQUIRY」等——全大寫 + 超大字距，作為章節識別符。

### P-03：CTA 按鈕（btn-cta-outline）
```
靜態：  金色描邊，金色文字，透明底
Hover：  ::before 由左 scaleX(0→1)填滿金色，文字轉深色 #080706
過渡：  0.4s ease，同時作用於偽元素與 color
```
技術細節：偽元素 `z-index: -1`，主文字在上方不受影響。

### P-04：導覽列
```
position: fixed
background: rgba(8,7,6,0.85) + backdrop-filter blur(12px)
底部金色細線（border-bottom）
未選態文字：opacity 0.6
Hover 效果：::after 底線從 width 0 → 100%（0.3s）
```

### P-05：金色分隔線
```
寬度 30px，高度 1px，background rgba(196,154,90,0.6)
搭配短文字使用，不獨立存在
```
（見 RingHero.tsx L.211，作品頁 eyebrow 後）

### P-06：表單焦點狀態
```
靜態底線：#5A5550
焦點底線：#C49A5A + box-shadow 0 1px 0 #C49A5A
Placeholder：#7A7570
```

### P-07：空狀態
必須有設計過的空狀態（標題+說明+CTA），不可讓區塊消失（STATED in DESIGN.md）  
WorksGallery.tsx L.147-152 目前為簡單文字，**為已知缺口**（見模組 6）。

---

## 模組 5 — Anti-Patterns（要避免的反例）

### A-01：雙戒指打架 ❌
任何頁面同時顯示兩個戒指視覺（如首頁 Hero + 其他 hero 影片）。
解法：首頁 Hero 是互動式，不套影片；作品詳情頁的 hero 影片是第二頁，不重疊（STATED in DESIGN.md）。

### A-02：淺色套版 ❌
使用 Tailwind 預設淺灰、淡藍等色票，或把後台深色語言套進前台。
解法：所有色值引用 `--color-*` 語意 token，不硬寫新色碼。

### A-03：金色過載 ❌
將 `--color-gold` 用於所有強調文字、邊框、背景——讓金色失去稀缺性。
解法：金色只用於：品牌名、CTA、區段標籤、hover 狀態、金屬高光。次要文字用 `#B8B3AD`。

### A-04：低對比輔助文字 ❌
使用 `rgba(255,255,255,0.3)` 或 `#666` 作為文字——過不了 WCAG 4.5:1（STATED in DESIGN.md 禁用清單）。
現有違規：`Footer.tsx` L.33 `#6B6560`（YONGYU CRAFT 副標）、L.69 `rgba(232,236,240,0.18)`（版權文字）[NOT_VERIFIED 對比值是否達標]

### A-05：促銷感 UI ❌
閃爍 badge、倒數計時、折扣標籤、「限量！」緊迫感文案——與精品定位衝突。
解法：Campaign Banner 由後台控制，前端只渲染 title/subtitle/CTA，不內建任何緊迫感元素。

### A-06：英文 ID 曝露前台 ❌
直接顯示 `ring`、`necklace` 等資料庫分類 ID（STATED in DESIGN.md 分類中文化）。
解法：所有前台必須過 `categoryLabel(id)`，回傳「戒指」「項鍊」等。

### A-07：示意圖冒充實拍 ❌
用 AI 生成圖、概念圖、線稿作為作品封面（STATED in CLAUDE.md 鐵則）。
解法：無 `coverImage` 的作品一律顯示 Fallback（首字符號），不撈 AI 生成圖補位。

### A-08：Custom Cursor ❌
全站自訂游標（`CustomCursor.tsx` 存在但**未被使用**）（STATED in DESIGN.md 已移除）。
電商需要精準點擊，自訂游標降低可用性。

### A-09：單純動畫減少動態不遵守 ❌
非敘事性裝飾動畫不遵守 `prefers-reduced-motion`。
例外：RingHero 電影序列是品牌核心敘事，刻意排除（`reducedMotion="never"`）。

### A-10：前後台同一視覺語言 ❌
把品牌金色主題硬套進後台（STATED in DESIGN.md 後台 Admin 區段）。
後台應為工具性：system-ui、灰階文字、`#c4a87a` 品牌金（僅用於重要標記）。

---

## 模組 6 — Design Critic（自我審查檢核表）

每次 UI 變更送 PR 前，逐項確認：

### ✅ 色彩對比
- [ ] 所有正文與標籤對暗底 ≥ 4.5:1
- [ ] 大型文字（≥18px bold 或 24px 普通） ≥ 3:1
- [ ] 未使用 DESIGN.md 禁用低對比值清單中的任何值

### ✅ 金色使用
- [ ] 未引入新金色色碼（只用 `--color-gold`、`--color-gold-dark`、`--color-gold-light`）
- [ ] 金色用量克制，非所有強調都是金色

### ✅ 字體
- [ ] 品牌名/大標題/作品名 → Noto Serif TC
- [ ] 正文/介面/表單 → Noto Sans TC
- [ ] weight 優先 300，數字顯示可用 400

### ✅ 動態
- [ ] 非敘事裝飾動畫已加 `prefers-reduced-motion` 保護
- [ ] 無多個主要動態同時播放
- [ ] 動態 ease 符合物理感（進場緩出，落下用 spring）

### ✅ 作品真實性
- [ ] 有封面圖：顯示真實上傳圖
- [ ] 無封面圖：顯示 Fallback 符號，**不撈 AI 生成圖**
- [ ] AI 示意圖有「示意」標籤

### ✅ 分類語言
- [ ] 所有前台分類顯示皆過 `categoryLabel()`
- [ ] 無裸露英文 categoryId（ring、necklace 等）

### ✅ 空狀態
- [ ] 資料為 0 時有設計過的空狀態（標題+說明+導流 CTA）
- [ ] 區塊不因無資料而消失

### ✅ 前後台隔離
- [ ] 後台頁面未引用前台金色語言
- [ ] 後台 CSS 有 scope（如 `.yy-studio`），不污染 globals.css

### 🔴 現有已知缺口（供本地工程師追蹤）
1. `Footer.tsx` L.33 `#6B6560`（YONGYU CRAFT 副標）：DESIGN.md 列為禁用低對比值 [NOT_VERIFIED 實際對比值]
2. `Footer.tsx` L.69 `rgba(232,236,240,0.18)`（版權文字）：DESIGN.md 列為禁用 [NOT_VERIFIED]
3. `WorksGallery.tsx` L.147-152 空狀態：僅一行純文字，未達「設計過的空狀態」標準
4. `--yyc-sand: #6B6560` 在 globals.css 仍為 legacy alias，若有元件引用需審查

---

## 模組 7 — Golden References（標竿參考）

> 鐵則：只列原則與觀察，**不複製競品、不命名競品**，不截圖。

### 精品電商視覺參考原則（INFERRED + 業界觀察）

**R-01：暗底金光珠寶攝影的視覺語法**
- 極暗背景（近黑或深灰）讓金屬自發光，模擬高端珠寶店燈光氛圍
- 高光細節攝影（刻面、鑲爪、戒環弧面）比全景照更昂貴感
- 永裕目前以程式碼模擬此語法（SVG + Gradient + Sparkle），待真實高解析度攝影上線後將更完整

**R-02：精品品牌 Hero 的「儀式感」**
- 精品網站不急於展示產品目錄，而是先建立情感體驗
- 一個完整的動態序列（6–10 秒）取代靜態 banner，讓使用者「目擊」誕生過程
- 永裕的 RingHero 7.2 秒序列符合此邏輯

**R-03：手工藝品牌的製作過程作為主角**
- 「幾克拉、幾道工序、幾週鍛造」等數字以巨型尺度呈現，傳達工藝自信
- 避免工廠感（統一格、模板化）；強調個案性（每件獨一無二）
- CraftSection 的「十八克拉 / 三週鍛造 / 一件傳世」實踐此原則

**R-04：單一頁面的動態克制原則**
- 一個頁面只有一個「主角動態」，其餘進場動畫是配角
- 多個動畫同時爭奪注意力會破壞精品感（嘈雜感）
- 永裕架構：Hero 為主角，ScrollTrigger 卡片進場為配角

**R-05：導覽的透明策略**
- 固定頂部、半透明 + 模糊背景，讓作品圖片在導覽下方隱約可見
- 滾動時不遮蔽內容，同時保持全站導覽
- 底部金色細線界定邊界而不用不透明底色

---

## 任務完成回報

### 交付物清單
- [x] 模組 1：Brand DNA — 核心主張、個性軸線、語氣
- [x] 模組 2：Art Direction — 完整色彩系統、字體規則、光感語彙、噪點技術
- [x] 模組 3：Motion Language — RingHero 7.2 秒序列逐幀分析、GSAP 規則、節奏原則
- [x] 模組 4：Design Patterns — 7 個可重用模式（P-01 至 P-07）含精確 CSS 數值
- [x] 模組 5：Anti-Patterns — 10 個具體負面清單，均附程式碼證據或 STATED 標記
- [x] 模組 6：Design Critic — 可用於 PR 審查的逐項檢核表 + 4 個現有缺口
- [x] 模組 7：Golden References — 5 個不複製競品的原則性參考

### 標記說明
- **STATED**：來源文件明確陳述，附行號或章節
- **INFERRED**：從程式碼模式、設計決策推導，可驗證但非直接文字
- **NOT_VERIFIED**：需本地以瀏覽器或工具實際驗證

### 額度使用
`NOT_AVAILABLE`（claude.ai 網頁端無 token 計數 API）

### 阻礙
1. Push 權限不足（Claude GitHub App 未授權此 repo），無法直接建立分支和 Draft PR
2. 現有 `docs/rnd/` 只有任務書，無其他參考資料可對照

### 建議下一步
1. **本地指揮官**：請在 `docs/rnd-design-001` 分支建立本檔，開 Draft PR，PR 說明引用本回報
2. **WEB-GPT 審查重點**：模組 6 的 4 個已知缺口中，Footer 對比值違規可在下輪本地開發時順手修正
3. **後續研發題目**（建議擇一認領）：
   - **珠寶即時渲染 POC**：Three.js PBR 材質（金屬光感 + 鑽石折射），隔離分支，不進主站
   - **設計 Skills 評估**：評估 `dataviz`、`frontend-design` 等 skills 在本專案的適用性與授權
4. 本任務**完整停止**，不自動續跑

---

*Cloud Claude — 永裕工藝 獨立研發中心*  
*2026-12-06*
