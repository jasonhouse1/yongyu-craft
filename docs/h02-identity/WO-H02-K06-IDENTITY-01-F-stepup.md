# WO-H02-K06-IDENTITY-01 · H02-F：Step-up 儀式、可信操作意圖、雙人核准

- 分支：`feat/h02-k06-identity-mvp`（隔離 MVP；正式身分切換、migration、合併、部署、Draft PR 仍 HOLD）
- 依據：WEB-GPT 3f00a42 核定（issue #56 留言 7615519061）：D 補強 PASS、E 條件 PASS、授權單架構核准、GO H02-F～Z
- CI：`h02-identity-db`，run 48768388660（e031d20），PostgreSQL 18 與 16 皆通過

| 階段 | 結果（PG18／PG16） |
|---|---|
| H02-B 資料模型 | 93/93（新增 3 張表，每表 2 項存取檢查） |
| H02-C Passkey | 53/53 |
| H02-D Session | 41/41 |
| H02-E RBAC／CSRF／HTTP | 39/39 |
| **H02-F Step-up／雙人核准** | **46/46** |
| 服務單元測試 | 60/60 |
| 匯入圖守門（AST） | 違規 0 |
| SQL 基線（b..e 凍結） | 變動 0 |

## 1. 交付內容

| 檔案 | 內容 |
|---|---|
| `apps/backend/prisma/staff-identity/h02-f.sql` | 部署環境表、`op_digest_v1`、操作目錄、`op_intent`、授權單升級、`approval_request`、9 個新服務函式、E 段入口改明確授權單 id、安裝時權限矩陣 |
| `src/modules/staff-identity/step-up.service.ts` | 提出 → 讀回 → begin → finish（SimpleWebAuthn 驗簽）→ 授權單 id |
| `access.service.ts` | 所有敏感操作改帶 grantId；非敏感角色授予；雙人核准申請／清單／核准 |
| `session.service.ts` | 撤銷自己的 passkey 改帶 grantId（F-16） |
| `staff-identity.router.ts` | `/step-up/intents*`、`/approvals*`、`/staff/:id/roles`；E-F02／E-F04／E-F05 |
| `h02-f-acceptance.ts` | 真 PostgreSQL＋真 HTTP＋真 WebAuthn 儀式；**不以擁有者寫入授權單** |
| `h02-import-guard.mjs` | 改用 TypeScript AST（E-F06） |
| `h02-sql-baseline.json`／`.mjs` | 已驗收 SQL 的雜湊與變更紀錄（E-F07） |

## 2. 授權單設計（F-01～F-03）

**操作摘要 v1**：`sha256('yy-h02-op/v1' ‖ LF ‖ jsonb{intent, env, session, actor, action, target, params, request, version})`。

- jsonb 文字輸出是確定的：鍵排序、無重複鍵；參數只允許字串值，並先去除 null。
- 摘要只由資料庫計算，服務層既不計算也不接受摘要。
- `intent` 讓同一 session 重複同一操作時，每個意圖與挑戰綁定仍然唯一。
- `request`／`version` 是雙人核准申請的 id 與版本；申請內容另有 `content_digest`。

**流程（R6-F04 信任邊界）**：

1. 任何後台都可以 `POST /step-up/intents`，但這只是提出，本身不給任何權限。每個 session 最多 5 個未確認的意圖。
2. H02 確認頁 `GET /step-up/intents/:id` 從資料庫讀回動作、目標、目標顯示名與參數。只有提出該意圖的 session 看得到。核准類操作的參數取自資料庫中的原申請，提出者帶的參數會被忽略。
3. `begin` 建立 step_up 挑戰，綁定該意圖摘要，期限 ≤5 分鐘、只屬本人，並回傳本人有效的 passkey。
4. `finish`：服務以 SimpleWebAuthn 驗簽，然後由資料庫依序：
   - 原子消耗挑戰；
   - 在全部鎖取得之後，重驗 session、CSRF、意圖、passkey 擁有者、UV、計數器；
   - 確認意圖，並簽發恰好一張授權單（綁 session、意圖、passkey、挑戰，5 分鐘）。
5. 執行敏感操作時，請求本文要明確帶 `grantId`。資料庫在同一交易內用本次呼叫的實際參數重算摘要，比對一致後才消耗。

**失敗政策**：

| 情況 | 處理 |
|---|---|
| 授權單與本次操作不符 | 拒絕（`step_up_mismatch`），不消耗任何授權單 |
| 授權單已過期 | 拒絕（`step_up_expired`），不消耗 |
| 授權單已用過 | 拒絕（`step_up_used`） |
| 授權單合法，但業務條件不符（例如對自己操作、敏感角色走直接授予） | 授權單燒掉，回 409 |
| 執行中發生例外 | 整筆交易回滾，授權單仍可使用（F-11 實測） |

**失效條件（F-06）**：

- 簽發授權單所用的 passkey 被撤銷，該授權單即失效（`step_up_stale`）。
- 所依賴的權限在簽發之後才被撤銷再授予，授權單也失效：資料庫要求「`granted_at` ≤ 授權單建立時間」的有效授予。
- 停權時 session 會被撤銷，授權單綁該 session，因此跟著失效；復權不會讓 session 復活。

## 3. 雙人核准

| 操作 | 制度 | 入口 |
|---|---|---|
| 非敏感角色授予 | 一位有權管理者＋step-up | `POST /staff/:id/roles` |
| 敏感角色授予 | 雙人核准 | `POST /approvals`（kind=role_grant）→ `POST /approvals/:id/approve` |
| 帳號復原 | 雙人核准 | kind=account_recovery |
| 停權員工復權 | 雙人核准 | kind=staff_reactivate |
| 離職員工復權 | 禁止（`offboarded_final`；h02-b 觸發器另有一道） | — |
| 本人撤銷 passkey | 綁該把 passkey 的單次授權單；不得撤銷最後一把 | `POST /credentials/:pk/revoke-own` |
| 初始管理者 | 只能離線 bootstrap；線上沒有任何入口 | — |

**流程**：

1. 申請者 A 以自己的 step-up 提出申請。申請內容不可變（目標、角色、理由、版本、環境、`content_digest`），期限 24 小時，同一內容不可同時有兩筆待核准。
2. 核准者 B 以自己的 step-up 確認原申請。B 的授權單綁定申請 id、版本與內容摘要。
3. 核准在同一交易內原子執行，並重新驗證：
   - B ≠ A，且 B ≠ 被授予者；
   - A 仍在職且仍有權限；
   - 申請未過期、未結案、內容摘要一致；
   - 目標狀態仍符合。
4. 執行結果：
   - 角色授予：保留 `granted_by`（A）與 `approved_by`（B），h02-b 觸發器再驗一次。
   - 帳號復原：撤銷目標全部 passkey 及其 session、其餘 session、未用邀請，再發新邀請。新邀請 token 只回傳給核准者一次，由 A 署名發出。
   - 復權：只改狀態，舊 session 保持撤銷。

申請者、核准者、被授予者是不同的員工 id，資料庫有 CHECK 與函式雙重檢查。這只能證明 id 不同；是不是不同自然人，仍要靠帳號建立與管理制度保證。

## 4. QA 對照（F-01～F-18）

| 編號 | 驗收項目 |
|---|---|
| F-01 | 完整儀式簽發。下列情況不簽發，且挑戰被燒掉、不能補簽：<br>- 未註冊的驗證器<br>- 使用者未驗證（UV=false）<br>- 外站 origin<br>- 計數器倒退 |
| F-02 | 意圖只限提出它的 session（同一員工的另一 session 也不行）；甲操作的挑戰不能確認乙操作 |
| F-03 | 改角色參數、目標或動作 → `step_up_mismatch`，且不消耗授權單；敏感角色不能單人直接授予 |
| F-04 | 過期拒絕（`step_up_expired`）；重放拒絕（`step_up_used`）；已確認的意圖不能再簽第二張 |
| F-05 | 兩連線真交錯：第二筆在同步點等待，第一筆提交後被拒；同一授權單 3 個並行 HTTP 請求，恰好 1 個成功 |
| F-06 | 撤銷權限再授予、撤銷確認用的 passkey → `step_up_stale` |
| F-07 | 申請授予自己敏感角色、直接授予自己非敏感角色，都拒絕 |
| F-08 | 申請者核准自己的申請、核准者核准授予自己的申請，都拒絕 |
| F-09 | 確認頁顯示資料庫中的原申請內容（提出者帶入的參數被忽略）；申請內容連擁有者也不能改；甲申請的核准授權單不能用在乙申請 |
| F-10 | 申請者在核准前失去權限 → `requester_ineligible` |
| F-11 | 以臨時觸發器讓執行失敗 → 整筆回滾（申請仍待核准、授權單未消耗、角色未授予、無成功稽核）；移除觸發器後，同一授權單可成功核准 |
| F-12 | 帳號復原不能單人完成：<br>- 直接重發邀請被拒<br>- 申請者沒有核准權<br>- 同時持有兩種角色的人也不能核准自己的申請 |
| F-13 | 復原後舊 passkey 全撤、舊 session 失效、舊邀請作廢；新邀請可綁新 passkey 並登入 |
| F-14 | 復權需雙人核准；舊 session 不會復活；離職員工不得復權 |
| F-15 | 服務帳號：<br>- 不能寫授予表<br>- 不能呼叫離線函式與 `offline_context`<br><br>HTTP 沒有 bootstrap 入口 |
| F-16 | 下列情況都拒絕：<br>- 沒有授權單<br>- 授權單綁的是別把 passkey<br>- 重放<br>- 撤銷最後一把 |
| F-17 | 只提出、未經確認的意圖不能當授權單用；`yy_app` 不能提出或確認；服務帳號不能直接寫授權單或確認意圖；本次所有授權單數＝passkey 確認成功的稽核數 |
| F-18 | PostgreSQL 18／16 完整回歸，B～F 全部通過 |

D／E 段的授權單改由 `simulatedGrant`（擁有者寫入）提供，只用於隔離測試「消耗」機制。F 段簽發流程的證據全部來自 `h02-f-acceptance.ts` 的真實儀式。

## 5. E 段殘餘項（E-F01～E-F07）

| 編號 | 處理 |
|---|---|
| E-F01 | `passkey_challenge_burn` 必須帶原流程的 binding（邀請雜湊／預登入雜湊）；step-up 失敗改用 `step_up_abort`，只燒該 session 該意圖的挑戰。驗收：別的流程燒不掉，原瀏覽器仍可完成登入 |
| E-F02 | `Cache-Control: no-store` 改為第一個 middleware。驗收：外站 Origin（403）、壞 JSON（400）、超過 16KB（413）的回應都不可快取，錯誤訊息也不洩細節 |
| E-F03 | `requireStaffPermission` 註明只是前置檢查，不是跨模組寫入的原子授權；各模組要在自己的交易內重驗，或消耗授權單（見 §6） |
| E-F04 | 登入時另設 `__Host-yy_staff_csrf`（可讀、Secure、SameSite=Strict、Path=/），重新整理後由同源腳本讀回並放進標頭；只有 Cookie 沒有標頭時拒絕；資料庫仍比對 session 的雜湊；登出時清除 |
| E-F05 | 以來源位址為單位的固定視窗限流，驗證儀式額度較小，超過回 429 並附 Retry-After；本文上限 16KB。目前存在記憶體中，多實例部署前要換成共享儲存（正式接入前必做） |
| E-F06 | 匯入守門改用 TypeScript AST：涵蓋副作用匯入、re-export、`import =`、`import()`、`require()`、`import type`；非字面量的動態匯入直接判為違規；每次執行先跑 9 項自我測試 |
| E-F07 | `h02-sql-baseline.json` 記錄 b..e 在 3f00a42 驗收時的雜湊（LF 正規化）與每次變更；CI 會驗證這些檔案未被修改。F 段對既有物件的修改一律寫在 h02-f.sql |

## 6. 已知限制與移交

- 只有身分模組自身的操作接上授權單。內容類敏感操作（`content.hero.publish`／`takedown`／`asset.verify`）要等 Hero 發布服務整合（R6-F01～F05）時，比照本設計在同一交易內消耗授權單；`rbac_authorize` 一律拒絕敏感權限。
- 限流目前存在記憶體中（見 E-F05）。路由仍未掛到正式 `server.ts`。
- WebAuthn 驗簽在服務層進行，資料庫只能相信服務帳號的驗證結果（與登入相同）。因此服務帳號連線與部署邊界屬於 H02-G／Z 的範圍。
- 下一步：H02-G，服務權杖、公鑰來源、稽核去敏（B-F07）。
