# WO-HERO-SLOT-01 · G2-R5 交付（R5-Z）

分支 `feat/wo-hero-slot-01-image`；未合併、未部署、未連正式 DB／Railway、未建正式 migration、未建 PR。

## 提交

| 提交 | 內容 |
|---|---|
| 0611e4d | R5-A C-F01～C-F06 補修（不重新設計介面）＋R5-B 可重跑瀏覽器回歸與證據 |
| 66e2935 | R5-C SQL r5 候選：發布／撤下權限分離＋交易隔離守門；CI 釘住 r4.sql 雜湊 |
| 500d912 | r5 驗收未預期例外改記 FAIL；R5-E 設計文件 |
| b214d1e | PG16 修正：提交時不變量檢查改 SECURITY DEFINER |

## CI（Run 48617579354，HEAD b214d1e）

| 項目 | PG 18.7（驗收） | PG 16.16（相容） |
|---|---|---|
| r4.sql 雜湊未變 | OK | OK |
| r4-check（SQL 約束） | 65/65 | 65/65 |
| r4 多連線驗收 | 48/48 | 48/48 |
| site-media vitest | 192/192 | 192/192 |
| 真 Prisma PG-04/08 守門 | 3/3 | 3/3 |
| **r5 驗收（各角色獨立登入）** | **74/74** | **74/74** |

## R5-A／R5-B

- C-F01 畫面快照，畫面≠已存草稿禁止送審；C-F02 409 改人工選擇載入或確認另存；C-F03 請求不丟例外＋try/finally；
  C-F04 換圖清舊預覽、取消請求、釋放 Blob URL、可重試；C-F05 幾何防呆（無除零）、無主石關反光、空白不當 0；
  C-F06 標點區鍵盤操作、欄位可直接建立標點。文件狀態碼改以現行 API 為準（400 `HERO_SLOT_INVALID`）。
- 回歸腳本 `apps/frontend/tests/hero-admin.visual.mjs`：30/30；三戒型圓心偏差 0.0092／0.0156／0.0091 px（要求 ≤1px）。
  證據已提交：`docs/hero-slot/evidence/G2-R5-C-visual/`（合成素材、去敏）。
- 回歸當場抓到並修正 3 個問題：預覽失敗重試鈕被標點層蓋住；前端漏「主石點須在外框內」提示（已補一致性測試）；衝突面板按鈕文字被截斷。

## R5-C／R5-D

- `r5.sql` 疊加於 r4：yy_app 收回 publish／rollback／takedown；`yy_media_entry_publish` 只有發布／回退；
  `yy_media_entry_takedown` 只有撤下；鑰匙管理只屬 yy_owner；兩入口角色讀不到公鑰表、不能寫任何表、不能 SET ROLE。
- **交易隔離守門**：`check_approval` 檢查實際交易隔離等級，非 READ COMMITTED 一律 P0403。
  原因：REPEATABLE READ／SERIALIZABLE 會沿用舊快照，等完撤銷鎖後仍可能讀到「未撤銷」。角色預設可被呼叫端覆寫，不能當保證。
- **PG16 差異（CI 實測抓到）**：PG16 在 COMMIT 時以 session 使用者執行延後約束觸發器（17 起改為排入事件的角色），
  入口角色因此缺 `site_media_check_slot` 權限。修正為 SECURITY DEFINER（擁有者 yy_media_publisher），不變量判定與版本、觸發者無關；入口角色不需額外表讀取權。
- 驗收涵蓋：角色屬性與成員關係、權限矩陣、雙向撤銷競態（以發布角色連線）、RR／SERIALIZABLE／SET SESSION 覆寫、暫存表偽造公鑰、安裝時自我檢查（含反證）。

## R5-E

`WO-HERO-SLOT-01-G2-R5-E-publish-service-and-H02.md`：發布、撤下為兩個獨立程序（同程序被攻破＝同時拿到兩種能力）；
啟動自檢、匯入圖守門、明確 READ COMMITTED 交易；後台→入口的 60 秒服務權杖；H02 最小資料模型、可撤銷伺服器端 session、
權限字串（含 asset.read／asset.verify 拆分）、admin key 退役步驟；威脅模型 T1–T12。

## R5-F

條件未達成：Railway PR Preview 尚未由董事長直接確認。**未建立 Draft PR。**

## 殘餘風險與待決

1. 發布角色依最小權限讀不到公鑰表：服務驗章需公鑰來源，建議 r6 增加唯讀 SECURITY DEFINER 函式（需核准）。
2. 撤下程序或服務權杖私鑰外洩＝可讓首頁回預設圖（可用性風險），以稽核、告警、輪替緩解。
3. r5 仍是候選；轉正式 migration、部署、新服務與費用 HOLD。
4. H02 實作需另開工作令；員工角色授予是否需第二人核准待決。
