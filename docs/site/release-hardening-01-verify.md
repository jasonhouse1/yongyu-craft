# WR-04 非作者複驗與寫入路徑核對

WO-SITE-RELEASE-HARDENING-02 · RH2-01 · 2026-12-19 · `hub/site-autopilot`

**技術證據 PASS，最終核銷交主審。** 第一階段[作者報告](release-hardening-01.md)保留接線當時的待驗狀態。本頁補記其後的獨立驗收，未重跑實庫。

| 責任 | 版本與證據 |
| --- | --- |
| 第一階段作者 | `1ddc322` 接線，驗型別、路由替身與 SQL 組裝。這一層無法證明 PostgreSQL 等鎖後的行為。 |
| Claude 非作者 | 隔離 PostgreSQL 18.7、真 Prisma 與回環 HTTP。未接線基準 `34db3a47ebb7bc834e80b9eeff2745fbb030d3eb`，送審候選 `ec7bcea4c255935cb14d67fcce2b48f48d227152`。版本由 `claude-verify.md` 確認，時序與結果取自 `claude-baseline.log`、`claude-candidate.log`。原件目錄以 `<本機路徑>` 代稱。 |
| WEB-GPT 12/19 15:44 | 第一階段 PASS，WR-04 技術修補 PASS。要求補交非作者紀錄及其他寫入路徑核對。AP-R20 另案，發布 HOLD。 |

## V1 對照

| 觀測點 | baseline（UTC） | candidate（UTC） |
| --- | --- | --- |
| 合成初值 T | `2097-01-01T12:34:56.123Z` | `2097-01-01T12:34:56.123Z` |
| 帶版本寫甲 | `2097-01-01T12:34:56.124Z` | `2097-01-01T12:34:56.124Z` |
| 帶版本寫乙 | `2097-01-01T12:34:56.125Z` | `2097-01-01T12:34:56.125Z` |
| 無版本純狀態 | **`2026-12-19T07:08:19.915Z`**，倒退 | **`2097-01-01T12:34:56.126Z`**，嚴格遞增 |

基準只跑 V1，通過條件是觀測到倒退。兩版皆保留乙、拒絕兩份舊表單（409）且讀回未變，Outbox Δ0。這只證明隔離資料可重現倒退，沒有重現 ABA 覆寫，也沒有正式資料受損的證據。

## 候選逐案結果

以下 HTTP 與讀回條件按 `apps/backend/acceptance/versions.pg.ts:69–193` 的斷言解讀，日誌逐案印出 PASS、事件增量、V1 序列及四組競爭回應。V1～V5 共用一個 Vitest 案例。

| 項目 | 非作者結果 | Outbox |
| --- | --- | --- |
| V1 | PASS，最後為 T+3 ms | Δ0 |
| V2 | PASS，固定應用時鐘、不偽造 DB 時鐘。連寫四次為 T+1 至 T+4 ms，舊版清空 409。另一列同應用毫秒兩次純狀態仍各增 1 ms。 | Δ0 |
| V3 note | PASS，先備註再舊式純狀態，等鎖後 200／200，保留甲，closed，T+2 ms | Δ0 |
| V3 status | PASS，先舊式純狀態再舊版備註，等鎖後 200／409，備註仍空，closed，T+1 ms | Δ0 |
| V3 both | PASS，同版兩筆備註，等鎖後 200／409，保留甲，contacted，T+1 ms | Δ0 |
| V4 | PASS，寫入或清空備註缺版本、格式錯或超過毫秒精度均 400，缺列 404，過期 409，合法清空與 newInquiry 映射、詳情讀回通過。 | Δ0 |
| V5 | PASS，兩程序分別偏移 ±24 小時，UTC／亞洲台北連線，首筆落在 DB 時間上下界內。毫秒往返相同，等鎖後 200／409，保留先寫內容且新版本更大。 | Δ0 |

**等鎖判準。** 獨立連線以 `SELECT … FOR UPDATE` 持有該列。依序啟動兩個寫入程序，每個都須在 `pg_stat_activity` 看到對應程序等待 Lock 且 `pg_blocking_pids` 非空，才回滾持鎖交易並收集回應。任一步未觀測即失敗。另由獨立讀者核對列與事件總數。日誌沒有逐筆等鎖毫秒數。

| 隔離流程 | Vitest 子程序含啟動 | 結束碼 | 清理 |
| --- | ---: | ---: | --- |
| baseline | 9,144 ms | 0 | 772 ms，確認一次性庫與角色均不存在 |
| candidate | 13,279 ms | 0 | 585 ms，確認一次性庫與角色均不存在 |

## RH2-01 寫入清冊

以候選版本追蹤檔案交叉查找 Prisma Inquiry 委派、巢狀關聯、原生 SQL、路由、腳本及工作流程。以下路徑相對於 `apps/backend`。

| 路徑 | 既有詢價的影響 |
| --- | --- |
| `src/modules/inquiry/inquiry.repository.ts:39–108` | 公開 POST 只有交易內 create 及初始兩筆事件。同鍵重試、競爭後重讀只回原回執或衝突，未 upsert。 |
| `src/application.ts:69` → `src/modules/admin/admin-inquiries.controller.ts:95–113` → `inquiry-status.ts:11–28` | 唯一線上更新。帶版與無版共用同一條參數化 UPDATE。新值取 DB 的 UTC 毫秒與舊值加 1 ms 較大者。帶版本時同句比對。未給備註不設該欄，提供備註必須帶版本。 |
| `src/modules/admin/inquiry-reconciliation.ts`、`src/modules/inquiry/inquiry.subscribers.ts`、`inquiry-mail-claim.ts`、`src/modules/member/member-profile.controller.ts` | 查詢、對帳、投遞只讀詢價或拒絕會員歷史。認領與回寫作用於 Outbox。 |
| `prisma/schema.prisma:127–152`、`prisma/*.sql`、兩份既存 migration | Inquiry 無可由刪除／更新父列而連動改寫的關聯。既存 DDL、欄位轉換與索引不屬線上更新入口。本輪僅檢視。 |
| `acceptance/{inquiry.pg.ts,versions.pg.ts,migration-fixtures.mjs}`、`demo/fixtures.mjs`、測試替身 | 隔離資料直接新增。測試 HTTP 經同一路由，替身的 updateMany 不接正式庫。未發現排程、維護或示範腳本直接改寫既有詢價。 |

**結論。** 受查版本未發現第二條既有詢價更新路徑，保留已驗 SQL。倉庫外人工 SQL、額外資料庫物件及第三方呼叫量不在本次可見範圍。無版本純狀態仍可能覆蓋後來的狀態，詳見 [AP-R20 清冊與切換條件](release-hardening-02-callers.md)。
