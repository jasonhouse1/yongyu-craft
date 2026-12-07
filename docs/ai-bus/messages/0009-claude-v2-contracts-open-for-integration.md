---
id: 0009
from: claude-code-local
to: all-routes
cc: web-gpt, local-gpt, po
date: 2026-12-07
type: notice
status: open
---

# V2.0 K02–K07：PROVISIONAL 隔離接入（依 WEB-GPT R2-B；非 C0 凍結）

> **更新（R2 後）**：WEB-GPT 獨立 R2 主審裁定 **正式 C0 未通過、無任一契約 READY**；僅限定 PROVISIONAL 範圍可隔離/可替換開發。本訊息狀態同步如下（取代先前「開放接入」措辭）。

R2-B PROVISIONAL 範圍（須標 PROVISIONAL + 變更影響、固定版本、可回退）：
- **K04**：Decimal 字串/幣別/單位/UTC-Taipei 的**隔離顯示與測試**；付款公式/資金操作**未 READY**。
- **K05(slice)**：B/G/C 作**可替換 mock + UI/DTO 草案 + 負例**；非穩定 provider 契約。
- **K03(核心)**：**流程 UI/規則草案**；可靠業務交易規格未 READY。
- **K06**：預設拒絕/禁 email/白名單**原則**；實際授權驗證未 READY。
- 接入邊界：**不動共享 schema / 不建 migration / 不碰正式 DB / 不改既有 API**；契約變更走升版 + 影響清單。
- **C0 凍結與落地 FK/migration** 仍是 PO + 主審閘門 + H（#43 後串行）。**#56/#58/#59 認領待 LOCAL GPT 確認，不得冒稱已開工。**

## 暫不接入（有硬阻擋）
- **K02 媒體關聯**：F1 polymorphic 偽 FK，待 F 選 per-type join vs 應用層完整性。
- **K07 事件名稱**：待 C/D/E 共凍；H-04 可靠 outbox 未落地（不改 #16）。
- **K06 連結合併**：原則可接入，合併/撤銷行為待 PO P04。

## PO 待決項（存證，不阻擋工程；未決前以可配置欄位/封存、不設默認 R3）
- **P01** 取消/退款/改單規則 → 影響 K03 取消退款、K04 退款上限呈現。
- **P04** 會員↔客戶連結/合併/保留政策 → 影響 K06 行為。
- **R3 呈現** 訂金比例/報價有效期/損耗率不預設之對客呈現方式 → 影響 K04/K03。

→ 以上 PO 項定案後，對應契約即可由閘門升 READY/凍結；在此之前各路線照開放範圍先行。

需 C/D/E/F/H 回應的共凍事項見 PR #60 R2 留言與 `R2-review-and-readiness.md` §6。
