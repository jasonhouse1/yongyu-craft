# K06 — 權限與個資

> **鐵則**：不得以 email/編號相同直接授權查詢；逐筆所有權；內部成本/備註/他客資料零洩漏。

## 1. 角色 × 資源 × 操作矩陣（候選）

| 資源 | 訪客 guest | 會員 member（**限本人**） | 客服/業務 staff | 管理 admin |
|---|---|---|---|---|
| 公開 Work / 分類 / Gold Pulse 參考 | 讀 | 讀 | 讀 | 讀寫 |
| Inquiry 提交 | 建立 | 建立 | 讀寫全部 | 讀寫全部 |
| Inquiry 查看 | ❌（不得憑 email/編號） | 本人關聯 | 全部 | 全部 |
| Quote / QuoteVersion | ❌ | 讀本人、確認版本 | 建立/送出/改版 | 全部 |
| Order / OrderLine | ❌ | 讀本人 | 建立(來源+稽核)/取消 | 全部 |
| Payment 紀錄 | ❌ | 讀本人摘要（不含內部） | 記錄(人工確認) | 全部 |
| WorkOrder 進度 | ❌ | 讀本人對客里程碑 | — | D 角色寫 |
| 成本 / 內部備註 / 其他客戶 | ❌ | ❌ | 依職能 | 依職能 |
| 庫存 / 批次 / 成本 | ❌ | ❌ | 唯讀(部分) | E 角色寫 |
| 私有媒體（設計稿/證書原檔） | ❌ | 本人逐筆授權 | 依職能 | 全部 |

- **拒絕路徑必測**：越權、跨客戶、過期憑證、匿名取他人資料 → 403/404（不洩漏存在性時用 404）。

## 2. 逐筆所有權

- member 一切查詢綁 `memberId → Customer.memberId`；資源一律 `WHERE customerId = <本人>`。
- 不提供「以 email/訂單編號」匿名查件（除非 PO 另訂具驗證的安全流程，P04）。

## 3. 欄位遮罩

- public/member DTO 投影時剔除：`cost*`、`internalNote`、`adminNote`、其他 customerId 的資料、未發布內容、私有媒體 URL。
- 遮罩在 **service/DTO 層**強制（非只前端隱藏）；feature flag 以 server 強制（不只藏導覽）。

## 4. 認證底層（依 H-02；本包不改碼）

- Member：既有 passwordHash + verify/reset token；session/JWT 由 H-02。
- admin：現有 `admin_key`（header/cookie）→ H-02 規劃個人帳號 + 最小權限 + 撤銷，`admin_key` 相容/退役；本包 K06 以「角色」描述，不綁死 admin_key。
- 參考既有 #15（JWT fallback 移除 fail-closed）、#37（詢價明細隱私）；不得讓 #13 dev 限流例外進正式。

## 5. 個資與保留（待 PO P04）

- Customer↔Member 關聯/合併＝人工流程（`CustomerMergeLog` 稽核），不自動 email 合併。
- 資料保留/刪除/匯出：候選「可見資料匯出 + 刪除申請」（B-06），實際保留期與可刪範圍待 PO。
- 稽核：管理操作與跨客戶存取記 audit（遮罩個資）；通知/日誌不含明文 PII。

## 6. 測試（對應 T01）

- 新客/會員關聯歸屬、匿名取他人資料拒絕、過期憑證、角色矩陣每格的允許/拒絕——合成 fixtures 覆蓋（`fixtures/`）。
