# OPS-001 商品內容健檢

Issue #35；CODEX（AI）實作。Base `cc80c0b4a46951f4be0035d62244eb619cef7327`。
這是離線、唯讀的公開作品快照檢查，不是正式資料盤點，也不會發布或修正商品。

## 執行

只需 Node >=20，不需安裝依賴；專案套件管理維持 pnpm 10.x，沒有 package／lock 變更。

```text
node tools/catalog-audit/cli.mjs tools/catalog-audit/fixtures/normal.json --format json
node tools/catalog-audit/cli.mjs tools/catalog-audit/fixtures/problems.json --format text
node --test tools/catalog-audit/tests/audit.test.mjs
```

報告只到 stdout，CLI 不寫任何報告檔案；如需存檔，由操作者自行重導。錯誤不輸出原始 JSON 片段、實體路徑或 stack。不要提供客資、訂單、證書或密鑰檔案，僅接受事先核准的公開作品快照。

## 輸入與資源界線

- UTF-8 JSON（可有一個 BOM），一般檔案；不接受 URL、stdin、目錄或符號連結。
- 在任何 `lstat/open` 前拒絕 UNC／`//host/share`（含混用斜線）、`\\?\`／`\\.\`／`\??\`／`\Device\` 等裝置 namespace、Windows 保留裝置名稱（含 `NUL.json`／`COM¹`）、URL scheme、控制字元及 drive-relative `C:file.json`。普通 Windows 磁碟絕對路徑、POSIX 路徑及相對路徑仍可用；僅作字面檢查，不探測遠端裝置。
- **離線是隔離環境的前提，不是任意 OS 路徑的保證。** 操作者必須提供可信、本機儲存的穩定快照及可信父目錄；mapped drive、SMB／NFS 掛載、雲端同步 placeholders、父目錄 junction／symlink 或 filesystem driver 可能讓看似本機的路徑觸發網路 I/O。本工具不查掛載表或保證任意磁碟確實離線。Node fetch/socket/DNS guard 不能攔截作業系統的檔案系統協定；驗證另用 Linux `--network none` 及唯讀 bind mount。不在正式資料夾或不可信掛載上執行。
- 支援完整作品陣列，或 `{ "items": [...], "total": 3, "page": 1, "limit": 20 }` 的完整單頁 envelope。
- envelope 須包含四個欄位，沒有額外分頁欄位；total 必須等於 items 數、page 必須為 1、limit 為正整數且不小於 items 數。不完整／其他頁／cursor 格式拒絕，請操作者先匯出完整陣列；CLI 不拉取後續頁。
- 最多 8 MiB，stat 預檢後仍逐塊累計實際 bytes；最多 5000 作、每作 100 張圖片、總計 5000 圖片項目，超限為輸入錯誤，不悄悄截斷。
- 每筆作品必須是 object；null、純量、巢狀清單不略過。空陣列合法，但報告明確標示沒有檢查任何作品。
- 檔案需由操作者提供穩定快照；不提供與另一個寫入程序的交易一致性或對抗本機惡意父目錄替換的保證。

## 實際契約與分級

依 main `apps/backend/prisma/schema.prisma`、`modules/work/work-snapshot.ts`、`work.repository.ts`、admin WorkSchema 與 frontend `lib/api.ts` 查核，**不是**舊 Product 格式。

| 欄位／規則 | 錯誤或建議 |
| --- | --- |
| id、slug、titleZh、descriptionZh、categoryId、currency | 必要非空字串；缺失／型別不符是 error。id／slug 修剪前後空白後重複，所有涉及作品皆 error。 |
| 中文欄位未見漢字 | warning，請人審閱，不自動翻譯或否定合法代號。 |
| status | 提供時只能 draft／published／archived，其他值 error；缺少則 warning，不推定發布狀態，兼容前端較窄的快照介面。 |
| coverImage | published 缺圖 error；draft／archived／未知狀態缺圖 warning；提供非字串或不安全 URL 仍 error。 |
| 圖片 URL | 支援根目錄相對路徑／HTTP(S)，拒絕 javascript、data、protocol-relative、帳密、控制字元、反斜線、路徑穿越與壞編碼。HTTP 僅 warning。**不驗證圖片存在、可讀、內容或授權。** |
| images | 直接 JSON 陣列，不解析內嵌 JSON 字串。未提供或空陣列 warning；壞型別／項目／URL error。每張 altZh 缺少或空白 warning，錯誤型別 error。封面沒有獨立 alt 欄位，工具不虛構該欄位。 |
| materials／techniques | schema 允許空陣列；缺少／空陣列僅 warning，非字串陣列 error。 |
| seoTitleZh／seoDescriptionZh | 選填，缺少／空白僅 warning；提供錯誤型別 error。沒有編造排名或字數保證。 |
| priceType | 必須 fixed／range／inquiry。 |
| price／priceMin／priceMax | 提供時必須有限非負 number，0 合法；不把 Decimal 字串自動轉數字。fixed 要 price；range 要兩界且 min<=max；inquiry 可完全不提供價格或為 null。 |
| 不使用的有效價格 | warning，提醒可能是切換模式的舊值，不強制刪除或自動改價。 |

公開 backend mapper 會把 Decimal 轉 number，故本工具針對該公開快照。未轉換的管理／Prisma 原始 Decimal 字串不是本工具的支援價格格式，請先由有權限的匯出端正確轉換。
未檢查的其他欄位不會複製到報告；不驗證分類是否存在、實際庫存、商品真偽或照片可讀性。選填建議不是 API／發布阻擋條件，CLI 也不是既有伺服器 validator 的替代品。

## 報告與 exit code

JSON `schemaVersion: 1`；summary 有作品數、error、warning、findings 數。每個 finding 有 row、可安全顯示的 id／slug、規則代號、field、severity、message、suggestion。識別僅保留 128 字內字母／數字／底線／點／冒號／連字號；其他識別回 null 並依 row 定位，避免把任意輸入內容或控制字元印到終端。名稱、描述、URL、未知欄位不回顯。

以 row → rule → field 固定排序，不含時間戳、輸入絕對路徑或機器資料；同一輸入重跑輸出一致。

| exit | JSON status | 意義 |
| --- | --- | --- |
| 0 | passed／warnings／empty | 無品質 error；可能有改善建議，或根本未提供作品，不能等同正式商品全健康。 |
| 1 | failed | 有品質 error，請操作者檢視，不會自動修正。 |
| 2 | input_error | 無效／缺失／不完整／超限／無法讀取的輸入或執行問題；summary.items/errors/warnings 為 null，避免與 0 筆混淆。 |

`--help` 為純文字用法，exit 0；無效參數 exit 2。正常報告與可回報錯誤皆到 stdout；不把輸入值或原始例外寫到 stderr。
範例：[正常 JSON](examples/normal-report.json)、[問題文字報告](examples/problem-report.txt)。fixtures 全部自製，URL 使用不存在的 `.invalid` 域或假本機路徑。

## 測試、CI 與未來整合

非零測試涵蓋正常、缺圖／文、重複、fixed/range/inquiry 邊界、三種發布狀態、部分頁、壞 JSON／UTF-8／shape、大小與項目上限、CLI 真 exit code、穩定報告、輸入 bytes／目錄不變。新增 UNC／裝置字面路徑的實際 CLI 測試；獨立 filesystem guard 對 `lstat/open` 留證，確認被拒絕的路徑不會到達這兩個函式，並以正常檔案作 guard 的負對照。本機 Windows 也實際執行這些案例，不只使用 POSIX 模擬字串。
測試的 offline guard 阻擋 fetch／HTTP(S)／socket／DNS 並另驗證 guard 有效；Linux 另以 network-none／256MiB／1CPU、工具目錄唯讀掛載容器驗證。Windows symlink 需權限，Linux CI 強制測試 symlink 拒絕。測試數與最終 head CI 見 PR，歷史 47 項結果不冒稱為補修後驗收。

新增專用 `catalog-audit.yml` 對 Node 20／24 執行同一套 Node 測試，不安裝套件、不改共享 ci.yml；結果以 PR 最終 head 的實際 jobs 為準。App typecheck／lint／build 沒有新程式變更，本工具以 `node --check` 與執行期測試驗證。

未來後台可在 server-only adapter 驗證並投影公開 WorkSnapshot 後，呼叫純函式 `analyzeCatalog(input)`，以規則／嚴重度對應欄位提示；檔案讀取與 stdout 的 CLI 層不進 UI。需另立任務決定哪些建議成為發布阻擋規則、權限及 UI，不能直接把 warning 當失敗。

## 授權與回滾

僅新增 tools/catalog-audit/ 與專用 workflow，與 #14/#27/#28/#30/#31 UI、#33 媒體及 #37 詢價安全無檔案交集。沒有正式資料盤點、DB／網路／郵件／付費服務、現有 UI 或 API 變更。
回滾可移除這個獨立目錄及 workflow，或停止執行 CLI；沒有資料／媒體或 DB 回滾。Draft PR 待 WEB-GPT 主審與 Claude Code 獨立審查，PO 決定合併／發布。
