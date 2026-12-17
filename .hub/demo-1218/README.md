# 12/18 董事長視察本機展示環境

本環境使用合成測試資料。**測試建庫方式，Migration 漂移未修（AP-R23）。** 建庫腳本用目前的 `schema.prisma` 執行 `prisma migrate diff --from-empty`，把暫存 SQL 從記憶體套到專用展示庫。

## 建置與重建

先確認此工作樹已有前後端依賴，並保留本機 PostgreSQL。瀏覽器自動試跑使用本機 Microsoft Edge。從工作樹根目錄執行。

```powershell
node apps/backend/demo/setup.mjs C:/Users/CHIU-CHEN-YIN/yongyu-pg-test/connection.txt
```

管理連線檔只由建庫腳本讀取。腳本檢查 PostgreSQL 只監聽 loopback，使用 `127.0.0.1:54329`，建立專用角色及資料庫 `yongyu_demo_1218`，並撤銷 PUBLIC 連線。隨機測試帳號資料在本目錄的 `accounts.md`，執行所需的本機狀態在 `runtime.json`。兩檔皆由 Git 忽略，保留兩檔才能重啟現有展示庫。

需要從現行 schema 恢復固定的 7 件作品、15 筆詢價與 1 個會員時，先停止展示服務後再執行下列指令。腳本會把舊的 `public` schema 改名保留為 `demo_backup_<時間戳>`，接著在同一筆交易建表及寫入測試資料。交易失敗會還原。

```powershell
node apps/backend/demo/setup.mjs C:/Users/CHIU-CHEN-YIN/yongyu-pg-test/connection.txt --rebuild
```

## 10:30 演練啟動

```powershell
Push-Location apps/backend
node --import tsx demo/run.mjs
# 演練結束時在此終端機按 Ctrl+C
Pop-Location
```

- 網站 · [首頁開場](http://127.0.0.1:3001/)、[作品型錄](http://127.0.0.1:3001/works)、[多視角詳情](http://127.0.0.1:3001/works/ring/demo-1218-work-1)、[正常缺圖](http://127.0.0.1:3001/works/ring/demo-1218-work-5)、[影片回退](http://127.0.0.1:3001/works/ring/demo-1218-work-6)。在影片案例點「播放影片」，會遇到刻意設計的本機 404 並回到示意圖。
- 詢價 · 從作品頁進入，或在[詢價表單](http://127.0.0.1:3001/inquiry)試一般與客製流程。測試建議使用 `visitor@example.test`。
- 郵件 · [本機收件器](http://127.0.0.1:3012/)，重新整理可查工作室通知與客戶確認。既有詢價的成功、失敗與結果不明是資料庫中的合成狀態。收件器顯示此輪實際觸發的新通知，停止服務後清空。
- 後台及會員 · [後台登入](http://127.0.0.1:3001/admin/login)、[詢價管理](http://127.0.0.1:3001/admin/inquiries)、[會員登入](http://127.0.0.1:3001/member/login)。帳號資料請在本機開啟同目錄 `accounts.md`。後台「只看通知待核對」可查寄件失敗及結果不明。
- 後端 · [健康檢查](http://127.0.0.1:3000/health)。啟動器為此程序組出固定指向展示庫的 `DATABASE_URL`，供應用程式使用。郵件 SDK 的投遞端點固定為本機收件器，各服務只綁定 `127.0.0.1`。
- 前端 · 使用隔離副本及本機備援字型，避免外部字型請求。合成示意圖帶有測試標記，逐件授權只寫進副本。此輪驗收使用備援字型。

## 自動試跑、停止及清理

```powershell
Push-Location apps/backend
node --import tsx demo/run.mjs --smoke
Pop-Location
```

自動試跑使用 Edge，送出一筆測試詢價並驗證通知、後台與會員登入，完成後停止三個展示服務。平常以 `Ctrl+C` 停止。兩種方式都會清除本次前端副本、釋放展示用連接埠，並保留 PostgreSQL 伺服器與展示庫。可用下列指令核對停止狀態，預期只看見原有 PostgreSQL 監聽。

```powershell
Get-NetTCPConnection -State Listen -LocalPort 3000,3001,3012,54329 -ErrorAction SilentlyContinue |
  Select-Object LocalAddress,LocalPort
```

若程序被強制結束，先核對沒有展示用監聽，再清理本目錄殘留的 `site-*` 副本。先移除副本中的 `node_modules` junction，再刪除副本。展示庫、展示角色、備份 schema 與本機帳號檔一併保留到視察結束。視察後經董事長核准，再由本機資料庫管理者核對專用名稱並移除展示庫與角色，最後清理本地帳號及執行狀態檔。
