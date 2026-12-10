# WO-H02-K06-IDENTITY-01 · H02-A：既有 owner、K06 契約與分支衝突盤點

> 性質：唯讀盤點。未修改其他分支、worktree、PR 或 issue。
> 依據：WEB-GPT R6 裁定（issue #56 留言 7600206345）：「GO 唯讀 owner／契約／分支衝突盤點，確認唯一 owner、資源及隔離 worktree 後，按原授權進入隔離 MVP；有衝突先停止，不接管既有 owner。」
> 查核基準：origin/main `930473b`（盤點當下的最新 main）；契約分支 `docs/v2-domain-contracts`（PR #60）；所有遠端分支（40 條）、本機 worktree（15 個）、開啟中的 PR（12 個），以及 issue #34／#54／#56／#58。

## 1. 結論

| 問題 | 結論 |
|---|---|
| 是否已有人實作員工身分（Staff、Session、RBAC、Passkey）？ | **沒有。** 沒有任何遠端分支、本機 worktree 或開啟中的 PR 有員工帳號、員工 session、角色或 passkey 程式。main 的 Prisma schema 只有 `Member`（顧客），沒有 Staff 或 Role。 |
| H-02 是否有既有 owner？ | **沒有指定。** #54 把 H-02 列在 H 路線（平台、安全、整合）的子項，未勾選、未指派。#56 先前留言寫明「H 平台、私有身分端點及其他共享 owner，由 LOCAL GPT／PO 確認」，之後沒有其他指派。WEB-GPT R5／R6 裁定以 **WO-H02-K06-IDENTITY-01 指定 Local Claude 為單一執行者**（隔離 MVP 範圍）。 |
| 有沒有必須停下來的衝突？ | **沒有阻擋性衝突。** 有 4 項相鄰範圍（§3），都以「不碰對方檔案、只透過契約對接」處理。 |
| 隔離 worktree | 已建立：`worktrees/yongyu-craft-h02-identity`，分支 `feat/h02-k06-identity-mvp`，基於 origin/main `930473b`。 |

**判定**：可以依原授權進入 H02-B。若 PO 或 LOCAL GPT 認定 H-02 另有 owner，本分支立即停止並移交。

## 2. 現況事實（main 930473b）

| 項目 | 現況 | 位置 |
|---|---|---|
| 後台驗證 | 單一共用密鑰：請求標頭 `x-admin-key` 等於環境變數 `ADMIN_SECRET_KEY`；用一般字串比對，不是定時比對 | `apps/backend/src/shared/middleware/admin-auth.middleware.ts` |
| 使用共用密鑰的路由 | 詢價後台、作品後台、活動後台 | `modules/admin/admin-inquiries.controller.ts`、`admin-works.controller.ts`、`modules/campaign/admin-campaign.controller.ts` |
| 顧客驗證 | Bearer JWT（`shared/auth/jwt.ts`，PR #15 已強制要求 `JWT_SECRET`），bcryptjs 雜湊密碼，沒有角色 | `member-auth.middleware.ts`、`member-auth.controller.ts` |
| 資料模型 | Product、Work、WorkImage、Category、Inquiry、Order、Campaign、Member、Favorite、SnapshotSequence、OutboxEvent；**沒有任何員工、角色、session 表** | `apps/backend/prisma/schema.prisma` |
| 可用的依賴 | express 5、zod、pg、bcryptjs、jsonwebtoken、helmet、express-rate-limit；**沒有 WebAuthn 函式庫** | `apps/backend/package.json` |
| Hero 身分介面 | `IdentityResolver` 回傳 `TrustedIdentity { id, canPublishHero, canVerifyAsset }`；正式組裝目前恆為 null（回 503） | `feat/wo-hero-slot-01-image` 分支的 site-media 模組（不在 main） |

## 3. 相鄰範圍與處理方式

| # | 相鄰範圍 | owner／狀態 | 與 H02 的交集 | 處理方式 |
|---|---|---|---|---|
| N1 | **K06 權限與個資契約**（PR #60，Draft） | 本地 Claude 交付；W0-02 已 PASS，K06-L1 原則由 PO 在 2026-12-07 核定 LOCAL-FREEZE | 角色清單（guest、member、staff_sales、staff_workshop、staff_inventory、admin）、「授權由 session 推導」、預設拒絕、admin 不是任意存取、拒絕路徑以 404 不洩漏存在性 | H02 **遵守、不修改** K06。K06 缺少內容管理角色（content_editor、content_publisher）與 `content.hero.*` 權限，改以「K06 增補提案」放在本分支文件中，送 WEB-GPT／PO 核定後再升版，不直接改 PR #60 |
| N2 | **顧客身分與詢價隱私**（#34 SEC-002、PR #37 `fix/codex-inquiry-privacy`；本機 `sec002-auth-integration` detached worktree 有未提交的 member-auth 修改） | Codex | `member-auth.*`、`shared/auth/jwt.ts`、`tests/inquiry-privacy.test.ts` | H02 **不碰**顧客驗證的任何檔案。員工與顧客完全隔離：不同的表、cookie 名稱、id 前綴（`user:` 與 member id）、middleware。不讀、不改 sec002 worktree |
| N3 | **後台共用密鑰路由**（詢價、作品、活動後台） | 各自原 owner（#27 後台設計系統、admin-shell、admin-works-archive 等） | 未來退役 `x-admin-key` | MVP **不改** `admin-auth.middleware.ts` 與任何既有後台路由。退役依 R5-E §5.5 的四步驟，屬正式切換（HOLD） |
| N4 | **Hero site-media 身分對接**（`feat/wo-hero-slot-01-image`） | 本人 | `TrustedIdentity` 需要新增 `canTakedown`、`mfaFresh`；服務權杖由 H02 簽發 | H02 只提供 resolver 與權杖簽發的**介面與測試**，不在 H02 分支修改 site-media。對接在兩個分支都完成後另開整合工作 |

其他 PR 與分支（#14、#24、#27、#38、#39、#43、#50、#53、#62、#64、codex 各分支、V2 前台分支）與身分無交集。

## 4. H02 MVP 的範圍與資源

**範圍（依工作令 H02-B～H02-Z）**
- 只用合成資料；資料表以 SQL 候選檔和拋棄式 PostgreSQL CI 驗收，與 Hero 的 r4～r6 相同模式。
- 不建立 Prisma migration、不改 main 的 schema、不接正式身分或客資、不改功能旗標。

**模組位置**：`apps/backend/src/modules/staff-identity/`，獨立 router，**不掛到** `src/server.ts` 的正式組裝。另加匯入圖守門：正式組裝不得引用此模組，直到正式切換獲核准。

**CI**：新增獨立 workflow，用 GitHub 免費 runner 加 PostgreSQL service container（PG18 與 PG16），與 hero-r4-db 相同。不需要新服務，也不產生費用。

**本機資源**：一次只跑一個重程序；不在本機開資料庫（沒有 Docker）。真 DB 驗收全在 CI。

## 5. 需要 WEB-GPT／PO 決定的事項（附預設建議；未回覆前依預設進行）

| # | 決策 | 預設建議 | 理由 |
|---|---|---|---|
| D1 | Passkey 驗證用什麼實作 | 在**本分支** `apps/backend/package.json` 加入 `@simplewebauthn/server`（MIT 授權，社群廣泛使用；只加在後端，lockfile 依 worktree 加依賴的正確流程處理） | 自己寫 CBOR／COSE 解析與 attestation 驗證，出錯的風險遠高於引入成熟函式庫。若不准新增依賴，就改用 `node:crypto` 只支援 ES256＋EdDSA、attestation=none，並把範圍縮小寫明 |
| D2 | 身分資料表放在哪 | 與業務表同一個 PostgreSQL，但另建 schema `identity`，由獨立角色 `yy_identity` 擁有；一般後台角色 yy_app 只得到受控函式的 EXECUTE | 呼應 R6 裁定的「H02 獨立信任邊界」；正式是否拆成獨立資料庫，屬部署決策（HOLD） |
| D3 | 單人情境的 bootstrap | 第一位管理者由離線指令建立（需同時持有 DB owner 憑證與一次性 bootstrap 密語，用後即失效）。線上沒有任何自我提權路徑 | 依 R5 裁定「單人情境只准離線 bootstrap 規格」 |
| D4 | K06 增補 | 新增角色 content_editor、content_publisher，與權限 `content.hero.edit`、`content.hero.asset.read`、`content.hero.asset.verify`、`content.hero.publish`、`content.hero.takedown`、`identity.role.grant`、`identity.role.approve` | 對應 R5-E §5.4；須經核定才能升版 K06 |

## 6. 下一步

**H02-B**：身分資料模型的 SQL 候選、獨立角色、安裝時自我檢查，以及 PG18／PG16 CI 骨架。
