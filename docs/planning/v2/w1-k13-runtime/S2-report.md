# V2-W1-K13-01｜S2 混合 H 語言入口元件（獨立新檔，未掛頁面）

> **已被 #64 R2 定向修正取代（0487acf）**：介面改為 `prepare`（兩段式）與新 labels（languageOpen／indexOpen）；
> 手機第一層改為語言＋目錄兩個獨立入口與編號目錄側欄；狀態列移出 listbox；live region 常駐 portal。
> 最新實測見 PR #64 留言 7480600458 與 `evidence/s2/mobile-H-390-two-entries-and-drawer.jpg`；本文件以下保留 cfdd6bb 時的原貌。

依 #64 R1 調度裁決：「可平行做獨立 H 元件新檔與純展示 fixture，不掛頁面直到 P0 複核及 #56 共享 owner 確認」。
本切片**未修改任何既有檔**、**零新依賴**、未接任何導覽／layout。R01–R03 P0 尚未修（下一切片），所以本元件刻意只吃公開 DTO。

## 檔案

| 檔案 | 職責 |
|---|---|
| `components/i18n/switch-controller.ts` | 純邏輯狀態機：最後一次點擊為準（AbortController）、關閉＝取消、失敗保留舊語言＋重試、`sync` 外部同步、`dispose` |
| `components/i18n/LanguageEntry.tsx` | `"use client"` 元件：桌機 A listbox／手機 B portal 底部面板（目錄＋語言兩入口）／後台 operate 工具列尺寸 |
| `components/i18n/LanguageEntry.module.css` | 不透明面板 `#0D0C0B`、沿用 globals.css token；無玻璃、無黑金卡片；動畫只在 `prefers-reduced-motion: no-preference` |
| `components/i18n/glyph.tsx` | 中性預設 glyph（無語言文字、無國旗）；R2 圖示未定稿 → 以 `glyph` slot 可替換 |
| `app/dev/k13-entry/*` | 開發用 fixture；**production 一律 `notFound()`**、`noindex`；選項含未公開語系僅供 fixture |
| `tests/i18n/switch-controller.test.ts` | 7 項狀態機測試 |

## 介面契約（為 R01 而設計）

- `options: {code, endonym, dir}[]`＝伺服器依發布門產生的**公開 DTO**；元件不碰 pack／manifest／session。
- 少於 2 個可選語系 → 不顯示語言部分（現況只有 zh-TW 公開，**掛上後也不會出現語言選項**）；手機仍可只顯示「目錄」。
- 所有介面文字由 `labels` 傳入（S3 走字典），元件不硬編碼。
- `onSwitch(code, signal)` 由呼叫端提供；必須尊重 `signal`。

## 實測（Next 15.5.15 dev、真 SSR/hydration、Chrome；fixture `/dev/k13-entry`）

| 項目 | 結果 |
|---|---|
| SSR：關閉入口在伺服器輸出 `aria-haspopup="listbox" aria-expanded="false"`；hydration 無警告 | PASS |
| 桌機 A：開啟焦點落在目前語系；↑↓ 循環、Home/End；Esc 關閉且焦點回入口；Tab 關閉 | PASS |
| 切換成功：`aria-busy`→關閉→焦點回入口；live region「已切換為 English」；未儲存表單保留 | PASS |
| slow：連點 en→ja-JP，只套用 ja-JP（log：start en / start ja-JP / applied ja-JP） | PASS |
| slow：選 fr 後關閉 → 取消，維持 ja-JP | PASS |
| fail：維持原語言、面板留著顯示錯誤＋重試（寬 51px ≥44）、live region 播報 | PASS |
| 1 個語系：入口不顯示 | PASS |
| 寬度 320／390／640：B 面板（portal 到 body、全寬貼底、main inert、html 鎖捲動）；Esc 先回第一層再關閉；關閉後 inert／捲動鎖全清、焦點回入口；無水平溢出 | PASS |
| 寬度 641：A 清單、在視窗內 | PASS |
| RTL（ar）：品牌字樣維持 LTR（isolate）、清單開在 inline-end（左側）、阿拉伯文 `dir=rtl` 只套在文字 | PASS |
| 減少動態（本機 OS 已開）：面板 `animation-name: none` | PASS |
| operate：按鈕 36×36、命中區 44px | PASS |
| 對比：次要文字 9.39:1、glyph 9.67:1 | PASS |
| 截圖 | `evidence/s2/desktop-A-rtl-ar.jpg`、`evidence/s2/mobile-B-390-root-and-language.jpg` |

## 指令

| 指令（apps/frontend） | 結果 |
|---|---|
| `node --import ./tests/i18n/register.mjs --test tests/i18n/*.test.ts` | 19/19 pass |
| `eslint components/i18n app/dev lib/i18n tests/i18n` | 0 錯 |
| `tsc --noEmit` | 新檔 0 錯（全專案僅本機缺 `@playwright/test` 的既有 12 錯） |

## NOT_RUN

真實手機（iOS Safari safe-area／VoiceOver）、Windows 讀屏軟體（NVDA）實聽、Node 20 + tsx 重跑（R05，待補）、
next build、低效能／無 WebGL（元件不依賴 WebGL，掛頁後隨 3D 場景一起驗）、history/back 與深層 URL（無路由切換，掛頁時驗）。

## 下一步

1. 修 #64 R01–R03 P0、R04/R05（伺服器端唯一受控 loader、核准完整身分＋快照、發布資格與敏感回退）。
2. P0 複核 PASS 且 #56 確認 owner 後，先最小掛載 about／contact（一行 slot），根 layout 另評。
