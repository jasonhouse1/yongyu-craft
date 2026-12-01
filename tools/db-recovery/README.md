# DB-001 隔離重建與復原演練

只測新建虛構庫，不接受 URL、DB 名稱或正式備份輸入。Node >=20、Docker；pnpm 10.34.9 僅在測試 image 安裝既有 backend frozen lock 依賴，不改共享依賴。

```text
node --test tools/db-recovery/core.test.mjs
docker build -f tools/db-recovery/Dockerfile -t yongyu-db001-recovery:test .
node tools/db-recovery/run.mjs
```

先清除執行環境中的 DATABASE_URL／DIRECT_URL／SHADOW_DATABASE_URL／PGHOST／PGSERVICE／PGSERVICEFILE，不讀取或複製原工作樹 `.env`。偵測到 root 或 backend `.env` 即拒絕；無需安裝本機 PostgreSQL 或執行 app server。Docker context 必須是本機 Unix socket／Windows named pipe，拒絕遠端 transport。

映像以既有可用的官方 PostgreSQL 18.4 **digest** 固定版本，這是演練目標，不推定正式版本；Node20 及 Prisma7.10.1 的 schema engine 在建置時預先安裝。執行期自己的 internal network 無外連、不公開任何埠；Prisma 在同一容器內連 127.0.0.1，沒有 host DB URL。512MiB／1CPU／128PIDs、唯讀 image、PGDATA 256MiB tmpfs，generated client 另為自己的 tmpfs。不 mount 主機目錄／Docker socket／原工作樹或正式卷。

四個固定新庫：原始 migration baseline、候選空庫、還原空庫、損壞備份負向庫。同一個全新 PostgreSQL instance 內分離 DB，**不是跨主機災難復原**；不需要 shadow DB，因 diff 直接比較該測試 DB 與 schema。隨機 ownership label 綁定本次容器／network；每次 SQL／Prisma 與清理前檢查身分，只清自己的資源。不移除 image／其他容器或卷。正常及錯誤路徑都 finally 清理；主機突然斷電／強制 kill 則須操作者依該次唯一 label 核對後清理，不能用廣泛 prune。

結果只寫本工具 ignored `artifacts/`：安全結構化報告、無資料的 schema diff、候選空庫 SQL。dump 在記憶體 pipe 內，**不存檔、不提交、不上傳**；報告不含憑證、完整連線字串、主機實體路徑、原始 subprocess log 或資料內容，只有 schema、count／摘要與測量。

| exit | 意義 |
| --- | --- |
| 0 | 原始既有 migration 重建與 schema diff 皆成功，且其他驗證成功 |
| 2 | 工具完成，但原始 migration 重建 BLOCKED／drift；候選驗證另列，不能叫 main PASS |
| 1 | 工具／隔離／驗證／清理發生未解問題；不得當成已證明 schema 缺口 |

專用 CI 的 `Actual migration rebuild (fails on schema drift)` 不使用 continue-on-error：若原始重建 BLOCKED，它就保持失敗。兩個 guard-test job 變綠，只代表 12 項工具護欄測試通過。報告與 GitHub Summary 分列原始重建與候選；不能把測試捕捉到錯誤算成產品成功。

完整缺口、候選 baseline／forward-only 方案、安全發布與回滾門見 [DB-001.md](../../docs/DB-001.md)。候選參考 SQL 只可供另行審查及全新 scratch DB，**不是正式 migration**，不可拿去 baseline／resolve／套用既有環境。
