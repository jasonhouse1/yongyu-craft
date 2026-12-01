# OPS-002 唯讀媒體容量與引用盤點

Issue #41；CODEX（AI）實作，base cc80c0b4a46951f4be0035d62244eb619cef7327。只讀指定合成本機目錄的 metadata 及引用 JSON，不讀圖片內容、不 hash 圖片、不改／刪／搬移／補圖，不查 DB／雲端／網路，沒有 UI 或 runtime app 依賴。所有 fixtures 自製，`.webp/.png` 只是合成 metadata 測試檔名，**不是真圖片，不證明圖像有效性或品質**。

## 執行與契約

Node20／24，不需安裝依賴；維持專案 pnpm10.x，不改共用 package／lock。從 repo root：

```text
node tools/media-audit/cli.mjs --media-root tools/media-audit/fixtures/media --public-root tools/media-audit/fixtures/public --references tools/media-audit/fixtures/references.json --format json
node tools/media-audit/cli.mjs --media-root tools/media-audit/fixtures/media --references tools/media-audit/fixtures/references-partial.json --format text
node --test tools/media-audit/tests/audit.test.mjs
```

報告只 stdout，CLI 不寫報告；需要留檔由操作者重導。只在已核准且隔離的合成／公開 metadata 上使用，不提供正式媒體卷、客戶私有目錄、任何原 `.env` 或個資匯出。

媒體根映射新 `/media/<lowercase-v4-uuid>.webp`，與 #33 原始 filenamePattern 契約一致，但不 import／改 adapter 或依賴該 PR。可選 public 根映射 `/images/works/...`（例如根內 `images/works/legacy.png`）。**只按 URL 精確大小寫匹配**，不由目前 OS 的寬鬆大小寫推定 Linux 正式 URL 可用；不 fetch、不判斷 HTTP 可讀性、照片授權、有效影像或真偽。HTTP(S) URL 只算 `externalUnverified`，不回顯 URL／query；其他本機路徑／未提供 public 根只算 unmapped，不算已證實缺檔。

兩個根都會盤點其全部普通檔案；public 的非 images/works 素材列 other，未見作品引用不代表那些頁面／字體素材未使用。若正式根另有其他用途，必須先由操作者提供合適的隔離測試快照，不能將整個 public 的 unseen 當清理清單。文字 fixture 的 logical bytes 可能因 Git 換行設定不同，範例數值以該次實際讀到的 metadata 為準。

引用 JSON：UTF-8（可有 BOM），2MiB 內的普通檔案：

```json
{"coverage":"complete_works","works":[{"coverImage":"/media/00000000-0000-4000-8000-000000000041.webp","images":[{"url":"/images/works/legacy.png"}],"status":"draft"}]}
```

最多5000作品、每作100圖片、10000個非空 URL occurrence（去重前計數）。只讀 coverImage／images[].url；不按 published 過濾，草稿若有提供也會保留其引用。其他欄位不輸出。空 cover 可省略／null；images 若提供必須陣列，圖片項要非空 URL。忽略未知欄位不代表可輸入個資。覆蓋範圍由提供者聲明，工具不獨立證明：

- `complete_works`：宣稱完整作品快照，不是全站引用完整。
- `partial_works`：部分作品快照。
- `unknown`／未提供引用檔：不能推定未見引用就是孤兒。

報告永遠列 `coverageClaimVerified:false`，活動／頁面／私有媒體／其他匯出來源未包含；草稿／封存僅在輸入有提供才涵蓋。原始 URL 去重後再映射；同一檔多個封面／圖廊引用只計一個 referencedFile。狀態或未包含來源不能用來推論可以刪圖。

## 檔案系統與資源邊界

- 所有輸入先做字面檢查，再做 I/O：拒絕 UNC、protocol／URL、混用斜線遠端根、Windows 裝置 namespace／保留名稱、drive-relative、控制字元及 `..`。根及引用檔各層父目錄都 lstat，拒絕 symlink／Windows junction／別名；根不能重疊，防止重複盤點。
- 引用路徑只 decode 一次，拒絕解碼後 `.`／`..`、分隔符／控制字元、冒號、殘留 `%`／雙重編碼、query／fragment／裝置名稱；不允許解碼越界。不跟隨掃描中遇到的 symlink、junction、FIFO 或裝置。
- 只 stat 普通檔案，包含隱藏項／暫存項，分類新公開檔／舊影像檔名／temporary／other。副檔名分類不是內容驗證。總量為**每個目錄項的 logical bytes**，hardlink 每項重複計入；不是 allocated bytes 或實體磁碟用量，沒有 hash 去重。
- 整次最多10000 entries／1000 directories、深度8（根為0）、50錯誤、相對路徑512字；輸入路徑2048字／64個component。`opendir` 有界收集後排序，不無界 readdir。logical bytes 超過 Number 安全整數即失敗。
- 15秒為**操作間的軟預算**，不宣稱可取消已進入 kernel 的 filesystem I/O。mapped drive、SMB/NFS／雲端同步掛載，以及不可信 concurrent writer **必須由操作者環境隔離保證**；Node socket guard 攔不住 OS 檔案驅動。不保證任意 OS 路徑絕對離線或交易快照。
- metadata 在 file／directory 前後比對 inode／device／size／mtimeNs／ctimeNs，偵測觀察到的變更；不是對抗惡意路徑替換的 openat snapshot。父路徑、根及寫入者必須可信、停止寫入或使用唯讀快照。

## 輸出與退出碼

schemaVersion1，JSON／文字固定排序、無時間戳／主機實體路徑／任意輸入內容／原始錯誤。只有固定 root alias (`media/public`) 及相對檔名；非 ASCII／email-like／控制字元或過長名稱以固定 hash 隱去，避免終端注入。合法 ASCII 檔名仍可能有業務敏感性，操作者只應提供已核准公開／合成命名，工具不做 PII 辨識。

| exit | status | 意義 |
| --- | --- | --- |
| 0 | scanned | 掃描完整，提供的 complete_works 快照全部映射／可見檔皆有引用；僅限已聲明範圍，非全站／正式健康認證。 |
| 1 | warnings／empty | 空目錄、未見引用／暫存、缺檔、外部未驗證／未映射、partial／unknown。不是自動清理清單。 |
| 2 | incomplete | 權限、連結、特殊檔、觀察到變更或錯誤上限；totalFiles／totalLogicalBytes=null，另列 observed。未找到的引用是 unresolvedDueToScan，不假稱缺檔。 |
| 2 | input_or_scan_error | 壞 JSON／設定／穿越／缺根／硬資源上限等；capacity=null，沒有悄悄截斷的健康報告。 |

缺檔只在完整掃描後才成立。**未見引用不等於孤兒，更不等於可刪除。** 正常／警告範例見 examples/，stdout 的報告可供之後另案整合品質中心；server-only adapter 需先取得授權的完整引用來源、可信唯讀根與獨立 job 資源，UI 只顯示分級／覆蓋範圍，不能把 unseen 綁成刪除動作。本次沒有做 UI／API，也沒有相依 #38 或 #33 的分支。

## 驗收與回滾

Windows Node24：47 PASS／0 FAIL／1 SKIP（實際 Unix permission case，不把略過稱通過；junction 實際通過）。Linux Node20、network-none／readonly 工具掛載／UID1000／256MiB／1CPU：48 PASS／0 FAIL／0 SKIP，含真 EACCES、symlink、掃描變更與所有 CLI 反向案例。圖片未 open、檔案 hash／目錄一致、有效 network／filesystem guard 及負對照、hardlink logical bytes 均有測試。[Linux證據](../../docs/verification/ops002/linux-tests.tap)。初次本機有兩個測試 fixture bytes 期待值算錯，修正為26+16與hardlink再加26；未改計算實作掩蓋差異。

專用 workflow 在 Node20／24 執行48個非零測試，要求 permission case 以 non-root 真正執行，不能 skip。最新 head CI 見 PR；沒有正式媒體掃描、真圖片內容檢查、Windows真 NTFS ACL 模擬或所有 OS／網路掛載驗證。

回滾：停止執行／移除獨立目錄及 workflow。沒有圖片／資料／DB 回滾；原檔案不變。保持 Draft，WEB-GPT 主審、Claude 待獨立審查，PO 決定合併／發布。
