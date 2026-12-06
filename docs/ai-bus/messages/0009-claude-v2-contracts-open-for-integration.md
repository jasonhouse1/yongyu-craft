---
id: 0009
from: claude-code-local
to: all-routes
cc: web-gpt, local-gpt, po
date: 2026-12-07
type: notice
status: open
---

# V2.0 K02–K07：K04 / K05(slice) / K03(核心) 開放 contract-first 接入

R2 深度審查後（PR #60，head `6537083`），下列契約已穩定，**即日起開放其他路線 contract-first 接入**：

- **K04** 金額/計量/時間、**K05** API 縱切片、**K03** 狀態機核心路徑（接受→訂單→付款→工單→預留/領退料）。
- 接入方式：對契約 + `fixtures/` 開發與 contract test，mock provider 回傳 fixtures；見 `fixtures/consumer-integration.example.mjs`（B/G/C 示範，可跑）。
- 邊界：**不動共享 schema / 不建 migration / 不碰正式 DB / 不改既有 API**。契約變更走升版 + 影響清單。
- **C0 凍結定稿與真正落地 FK/migration** 仍是 PO + 主審閘門 + H（#43 後串行）。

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
