# WO-H02-K06-IDENTITY-01 · H02-Z：完整安全驗收與停止送審

- 分支：`feat/h02-k06-identity-mvp`（隔離 MVP，**本工作令到此停止，等待 WEB-GPT／PO 審查**）
- 最終 CI：`h02-identity-db` run 48771923130（程式 f6b96bd），PostgreSQL 18 與 16 全綠
- 仍 HOLD：Draft PR、Hero D 段、Hero 整合（R6-F01～F03）、正式身分切換、migration、main 合併、部署、新服務與費用

## 1. 總驗收（真 PostgreSQL 18／16，每個角色各自登入）

| 階段 | 範圍 | 驗收 |
|---|---|---|
| A | 盤點、相鄰範圍、決策 D1～D4 | 文件 |
| B | 資料模型、守門觸發器、權限矩陣 | 97/97 |
| C | Passkey 註冊與登入（SimpleWebAuthn、軟體驗證器） | 53/53 |
| D | Session、登出、停權、撤銷、併發 | 41/41 |
| E | RBAC、CSRF、線上管理、HTTP 防護 | 39/39 |
| F | Step-up 儀式、可信操作意圖、雙人核准、E 段殘餘 E-F01～F07 | 46/46 |
| G | 服務權杖、公鑰單一來源、稽核去敏 B-F07 | 31/31 |
| — | 服務層單元測試 | 71/71 |
| — | 匯入圖守門（TypeScript AST；正式組裝不掛載 H02） | 違規 0 |
| — | SQL 基線（已驗收的 b..e 不得改動） | 變動 0 |

合計：真資料庫 307 項，單元測試 71 項。全部使用合成資料，只在 CI 拋棄式資料庫上執行。

## 2. 停止送審前的自我檢查（本輪實際執行）

| 檢查 | 結果 |
|---|---|
| 分支相對 main 的改動範圍 | 只有以下路徑：<br>- `apps/backend/prisma/staff-identity/`<br>- `apps/backend/src/modules/staff-identity/`<br>- `docs/h02-identity/`<br>- `.github/workflows/h02-identity-db.yml`<br>- `apps/backend/package.json`（只新增 D1 核准的 `@simplewebauthn/server` 13.3.3）<br>- `pnpm-lock.yaml` |
| 禁止修改的範圍 | 都沒有碰：<br>- K06 契約與 PR #60<br>- 顧客 member-auth、`shared/auth`<br>- `admin-auth.middleware`、既有後台路由<br>- `server.ts` 與正式組裝<br>- Prisma schema 與 migrations<br>- 詢價模組 |
| 秘密掃描（分支新增內容） | 沒有私鑰、雲端 DB 連線字串、API token、Telegram token。只有 CI 拋棄式容器的測試密碼（`h02ci-*-throwaway`） |
| 正式資料庫／Railway | 本工作令全程沒有連線 |

## 3. 安全性質總表（每一項都有負例驗收）

| 性質 | 機制 | 驗收 |
|---|---|---|
| 身分只來自 session，請求內容偽造無效 | 服務只把 token 的雜湊交給 DB；DB 從 session 推導員工 | E、D |
| 預設拒絕，admin 不等於任意權限 | 角色權限表；admin 只有讀稽核 | B、E |
| 敏感操作必須是本人當下的意圖 | 提出 → H02 確認頁從 DB 讀回 → passkey 斷言綁操作摘要 → 單次授權單 | F-01～F-05 |
| 授權單不可挪用、重放、復活 | 明確指定授權單 id；摘要綁 intent、env、session、actor、action、target、params；權限或 passkey 變動後失效 | F-03、F-04、F-06 |
| 雙人核准不可繞過 | 申請內容不可變＋內容摘要；核准者、申請者、被授予者三方不同；同交易重驗 | F-07～F-14 |
| 發布與撤下分權 | 不同角色、不同 aud；權杖不可互換 | G-04 |
| 一次確認只換一張權杖 | 同一交易內消耗授權單並寫入 jti；併發時只有一個成功 | G-01、G-02、G-06 |
| 簽發私鑰不在 DB、不在後台 | 公鑰單一來源；DB 比對服務帶入的公鑰 | G-07～G-10 |
| 稽核不洩漏秘密 | 目標正規化＋細節白名單守門；全表掃描 | F、G-13 |
| 不可竄改 | 稽核、授權單、意圖、申請、權杖、鑰匙皆有 UPDATE／DELETE／TRUNCATE 守門，連擁有者也受限 | B、E-10、G-11 |
| 併發與鎖序 | 全域鎖序；真雙連線交錯測試；lock_timeout | D、E、F-05 |
| 服務帳號最小權限 | 沒有任何表權限；只能執行 26 個 SECURITY DEFINER 函式；安裝時自我檢查矩陣 | B、C50、E-11、G 安裝 |

## 4. 殘餘風險（送審時請裁定）

| 編號 | 風險 | 現況 | 建議 |
|---|---|---|---|
| Z-R1 | WebAuthn 驗簽在服務層，DB 只能相信 svc 的結論 | 與登入相同的信任模型。svc 被攻破時可以冒用「已驗證」，但仍受 session、授權單、權限、稽核約束 | 正式部署時讓 H02 獨立部署、最小相依；svc 憑證走密鑰管理 |
| Z-R2 | 限流存在記憶體中 | 單一實例有效 | 多實例前改用共享儲存（正式接入必修） |
| Z-R3 | 「不同自然人」只能以不同員工 id 強制 | 文件已註明 | 帳號建立制度（離線 bootstrap＋雙人核准）配套 |
| Z-R4 | 簽發私鑰的部署與輪替程序尚未建立 | 測試只在程序記憶體中產生 | 屬正式切換（HOLD）；需要密鑰管理決策 |
| Z-R5 | 入口程序尚未接上權杖驗證與 jti 消耗 | 驗證函式與規則已由 H02 提供並測試 | Hero 整合 R6-F01（HOLD） |
| Z-R6 | 實體 passkey 裝置未驗收（CI 使用軟體驗證器） | SimpleWebAuthn 走真驗簽路徑 | 正式切換前用實機（手機／安全金鑰）走一次 |
| Z-R7 | 已簽出的權杖最多仍有 60 秒效期 | 這是 R6 §3.4 接受的窗口 | 維持 |

## 5. 送審請求

請 WEB-GPT 工程總監暨資安／DB Owner／QA 審查：

1. H02-F 與 H02-G 的實作，以及 E-F01～F07 的結案。
2. §4 殘餘風險的裁定。
3. 後續解除 HOLD 的順序。建議順序：
   1. Draft PR（等董事長確認 Railway PR 環境）；
   2. Hero 整合 R6-F01～F03；
   3. 正式切換、密鑰管理與實機 passkey；
   4. migration 與合併。

本地 Claude 在審查結果出來前**不再推進任何工程**。
