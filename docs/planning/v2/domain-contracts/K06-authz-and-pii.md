# K06 — 權限與個資

> **R1 補修**：legacy email 授權路徑的退場/相容策略、細分角色最小權限、父子資源授權、人工連結/合併證據與撤銷稽核、預設拒絕、負面案例。
> **鐵則**：不得以 email/編號相同直接授權或自動回填；逐筆所有權；內部成本/備註/他客資料零洩漏。

## 0. Legacy 缺口（P0-2，實證，本 docs PR 不改碼）

- `apps/backend/src/modules/member/member-profile.controller.ts:148-162` 的 `GET /inquiries` 目前 `where: { email: (req).member.email }`——**以 JWT email 直接查詢詢價**，與新契約（逐筆所有權、禁 email 授權）**相反**。
- #37（公開明細隱私）**不等於**此會員路徑已修。
- **退場/相容策略**（H/C/B 協調另案，非本 PR 改碼）：
  1. 新 `Customer.memberId` 經**明確授權證據**連結後，查詢改 `WHERE inquiry.customerId = <本人 customer>`。
  2. 未經證實歸屬的歷史 Inquiry **不自動回填、不回舊資料**（預設拒絕）；提供人工驗證連結流程（附證據、稽核）。
  3. 過渡期：legacy endpoint 標記 deprecated，回應**僅限已證實連結**的資料；無連結→空集合/403，不以 email 比對。
  4. 實際改碼由 H-02/C/B 落地，本契約只定目標行為與負面案例。

## 1. 角色（細分，最小權限）

| 角色 | 範圍 | 明確不可 |
|---|---|---|
| guest | 公開 Work/分類/Gold Pulse 參考；提交 Inquiry | 查任何既有件（含憑 email/編號） |
| member | **僅本人**經授權資料 | 他人資料、內部成本/備註、admin 欄位 |
| staff_sales（C） | 指派或全部客戶之 CRM/報價/訂單（依指派政策 P04） | 庫存成本寫入、admin 系統設定、私有設計稿非職務範圍 |
| staff_workshop（D） | 工單/工序/品檢/交付、設計稿 | 改訂單價、付款紀錄、客戶合併 |
| staff_inventory（E） | 庫存/批次/異動/成本 | 改訂單、報價、客戶資料 |
| admin | 系統設定、角色指派、跨模組 | 仍受欄位遮罩（如不必要不批量匯出客資，操作入稽核） |

- **最小權限**：staff 不是「全部客戶 + 全部欄位」；按職能限資源與欄位。admin 非「全部私有媒體任意存取」；敏感存取逐筆授權 + 稽核。

## 2. 逐筆所有權與父子資源

- **授權由 session 推導，不信任任何傳入 flag（A4）**：決策依 `authenticated ∧ verified ∧ active session ∧ principalCustomerId` 比對資源 owner；**不得**以請求帶的 `linkedToActor`/email/編號當依據（guest 帶假 flag、換信箱同 email 一律拒）。
- member 一切查詢綁 `memberId → 已驗證連結的 Customer → 資源 customerId`，資源 `WHERE customerId=<本人>`。公開資產（已發布 Work/分類/Gold Pulse）guest 可讀；私有**預設拒絕**。
- **父子資源授權**：存取 OrderLine/WorkOrder 進度/Certificate/MediaAsset 時，**逐層驗 parent 所有權**（OrderLine→Order→Customer；Certificate→InventoryItem→（對客授權）；MediaAssetRef→ref 對象→所有權）。不可只驗葉節點。
- **預設拒絕**：授權表無明確 allow → deny；不以「存在即可見」。

## 3. 角色 × 資源 × 操作矩陣（候選）

| 資源 | guest | member(限本人) | staff_sales | staff_workshop | staff_inventory | admin |
|---|---|---|---|---|---|---|
| 公開 Work/分類/Gold Pulse | R | R | R | R | R | RW |
| Inquiry 提交 | C | C | RW | — | — | RW |
| Inquiry 查看 | ❌ | 本人(經證實連結) | 指派/全部 | — | — | 全部 |
| Quote/Version | ❌ | R 本人、確認版本 | CRUD | — | — | 全部 |
| Order/OrderLine | ❌ | R 本人 | 建立(來源+稽核)/取消 | R(履約相關) | — | 全部 |
| Payment 紀錄 | ❌ | R 本人摘要(無內部) | 記錄(人工確認) | — | — | 全部 |
| WorkOrder 進度 | ❌ | R 本人對客里程碑 | R | **RW** | R(料) | 全部 |
| 庫存/批次/成本 | ❌ | ❌ | R(可用量, 無成本) | R(料需求) | **RW** | R |
| 私有媒體(設計稿/證書原檔) | ❌ | 本人逐筆授權 | 職務相關 | 職務相關 | 職務相關 | 逐筆+稽核 |
| 成本/內部備註/他客資料 | ❌ | ❌ | 依職能(遮罩) | 依職能 | 依職能 | 稽核 |

- **拒絕路徑必測**：越權、跨客戶、匿名取他人、過期/撤銷憑證 → 403/404（不洩漏存在性用 404）。

## 4. 客戶連結/合併（人工 + 證據 + 稽核，P04）

- Customer↔Member 連結＝**人工核准 + 針對案件的證據流程**，記 `CustomerMergeLog`/`CustomerLinkLog`（who/when/evidence）。
- **`verified_email + self_confirm` 不足以證明歷史詢價/訂單歸屬**（A4）：歷史單據需**個案核准**（比對聯絡紀錄/單據證據），未達證據門檻者**人工處理、不自動認領**。
- **撤銷**：連結可撤銷（換信箱/盜用申訴）；撤銷後**立即止見**，稽核留痕。
- **不自動回填**：未證實的歷史關聯不自動綁定。

## 5. 欄位遮罩（service/DTO 層強制）

- public/member DTO 剔除：`cost*`、`internalNote`、`adminNote`、他 customerId 資料、未發布內容、私有媒體 URL。
- feature flag 以 server 強制（不只藏導覽）；遮罩不可只在前端。

## 6. 個資保留（待 PO P04）

- 保留/刪除/匯出：候選「可見資料匯出 + 刪除申請」（B-06），實際保留期與可刪範圍待 PO。
- audit 遮罩 PII；通知/日誌不含明文 PII。

## 7. 負面案例（對應 T01，fixture 覆蓋）

- 已登入會員取**本人**件 → allow。
- 已登入會員以**相同 email** 取他人/未連結件 → **deny（404）**。
- 未驗證/未連結會員取歷史件 → deny。
- 換信箱後舊 email 的歷史件 → 不自動可見（需重新證實連結）。
- 已撤銷連結 → 立即 deny。
- 父資源不屬本人但子資源直連 → deny（逐層驗）。
