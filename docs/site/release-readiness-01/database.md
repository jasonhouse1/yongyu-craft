# B1｜WO-SITE-RELEASE-DATABASE-01 操作授權包

RR-04 · D01／D02 **CONDITIONAL GO，未執行**。D11 M6 **FINAL HOLD**。目標是取得可重現的基線分類與復原證據。此包沒有連線步驟、正式寫入命令或自動遷移入口。

## 開工票

| 階段 | 目標、操作者與最小權限 | 生效前必填 |
| --- | --- | --- |
| DB-01／02（M4） | 指定 PostgreSQL 環境、叢集、資料庫與 public schema。具名 DBA 用既有低權限唯讀角色，獨立複核人旁證。只連入指定庫，讀本頁列出的系統目錄及歷史表四欄。 | 工單、環境代號、目標比對憑據索引、主庫／副本身分、版本、角色代號、兩人、時窗、資料庫負載與逾時門檻、證據保管處 |
| DB-03（M5） | M4 分類完成後，備份保管人操作既有核准備份服務，還原人只能在指定隔離區建立獨立還原目標，驗證人唯讀。 | 備份來源代號、一致性時間點、保留與加密保管、隔離區、復原點目標 RPO、復原時間目標 RTO、停寫上限、容量及費用確認 |
| DB-04（M5） | 隔離副本的核准演練與回退。應用驗證人只能接觸經核准的去識別資料或合成資料。 | 選路、精確版本、業務核對表、故障情境、是否另核副本寫入演練、切回與清理責任人 |

缺任一必要欄、身分無法查證、共用高權限角色、需要新費用或跨出指定範圍就停。實名、主機與原始證據只留在受控工單。代理人只接收遮罩版。

## DB-01　M4 唯讀命令白名單

1. 操作者在既有核准工具內核對目標與身分，停用自動匯出、歷史記錄與自動補全查表。由工具提供同一個已限時的唯讀 Repeatable Read 快照，預設唯讀，搜尋路徑僅 pg_catalog、public，排除同期結構與遷移歷史變更。若無法提供這些邊界，停止，勿臨時提升權限或改設定。
2. 本票只允許依序執行下列 Q1～Q5 的 SELECT，包括唯讀 CTE。不得直接整檔執行既有檢查腳本，它們自帶交易及設定語句，且會輸出明細。不得開 shadow、跑 Prisma 命令、migration、resolve、DDL、DML、COPY、dump、取樣業務列、查連線內容或任意匯出。不得以唯讀 SELECT 呼叫有副作用的函式。
3. 角色不得為物件擁有者、超級使用者、可建立庫／角色、複寫或繞過 RLS 者，亦不得承接有寫入能力的其他角色。授權人事先核對有效權限，含繼承、PUBLIC、函式及角色切換。只需 public 的 USAGE、允許的目錄可見性及條件式歷史欄位讀權。目錄不可見不能解讀為零物件。

**Q1　環境與時間邊界。** 先在工具內將實際目標與核准代號對應，不輸出庫名或人名。兩個唯讀欄均須為 on。版本、復原狀態、隔離層級及查詢路徑須與開工票相符。兩個逾時都須大於零且不超核准門檻。資料庫上限只供 FINAL-02 交叉核對。

```sql
SELECT current_setting('server_version_num') AS pg_version,
       current_setting('transaction_read_only') AS read_only,
       current_setting('default_transaction_read_only') AS default_ro,
       current_setting('transaction_isolation') AS isolation_level,
       current_schemas(false) = ARRAY['pg_catalog','public']::name[] AS path_ok,
       pg_is_in_recovery() AS replica,
       to_regnamespace('ap_r23_legacy') IS NOT NULL AS has_archive,
       to_regclass('public._prisma_migrations') IS NOT NULL AS has_history,
       (SELECT bool_or(rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)
          FROM pg_catalog.pg_roles WHERE rolname = current_user) AS privileged,
       has_schema_privilege('public','CREATE') AS can_create,
       (SELECT jsonb_object_agg(name, jsonb_build_array(setting, unit))
          FROM pg_catalog.pg_settings
         WHERE name IN ('lock_timeout','statement_timeout','max_connections',
                        'superuser_reserved_connections','reserved_connections')) AS bounds;
```

**Q2　目錄指紋。** 取自 [inspect-migration-baseline.sql 第 8–53 行](../../../apps/backend/acceptance/inspect-migration-baseline.sql)，末段只輸出分類數量與整體指紋，避免帶出原始預設值或定義。以同版 PG、相同查詢路徑及同一份 SQL 比較已核准的獨立 init 與目標參照。未取得兩份可比參照即標未知。不得在正式環境生成參照庫。

```sql
WITH relations AS (
    SELECT oid, relname, relkind, relrowsecurity, relforcerowsecurity, relpersistence
    FROM pg_class
    WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'p', 'v', 'm', 'f', 'S')
      AND relname <> '_prisma_migrations'
), columns AS (
    SELECT r.relname || '.' || a.attname AS key, a.*, r.relname
    FROM relations r JOIN pg_attribute a ON a.attrelid = r.oid
    WHERE a.attnum > 0 AND NOT a.attisdropped
), inventory(kind, object_name, definition) AS (
    SELECT 'table', relname::text,
           jsonb_build_array(relkind, relpersistence, relrowsecurity, relforcerowsecurity)
    FROM relations
    UNION ALL
    SELECT 'column', key, jsonb_build_array(attnotnull, attidentity, attgenerated) FROM columns
    UNION ALL
    SELECT 'type', key, jsonb_build_array(format_type(atttypid, atttypmod), attcollation::regcollation::text)
    FROM columns
    UNION ALL
    SELECT 'default', key, to_jsonb(pg_get_expr(d.adbin, d.adrelid))
    FROM columns c JOIN pg_attrdef d ON d.adrelid = c.attrelid AND d.adnum = c.attnum
    UNION ALL
    SELECT 'enum', t.typname, jsonb_agg(e.enumlabel ORDER BY e.enumsortorder)
    FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid
    WHERE t.typnamespace = 'public'::regnamespace GROUP BY t.typname
    UNION ALL
    SELECT 'constraint', r.relname || '.' || c.conname,
           jsonb_build_array(pg_get_constraintdef(c.oid), c.convalidated, c.condeferrable, c.condeferred)
    FROM relations r JOIN pg_constraint c ON c.conrelid = r.oid
    UNION ALL
    SELECT 'index', i.relname, jsonb_build_array(pg_get_indexdef(i.oid), x.indisvalid, x.indisready)
    FROM relations r JOIN pg_index x ON x.indrelid = r.oid JOIN pg_class i ON i.oid = x.indexrelid
    UNION ALL
    SELECT 'trigger', r.relname || '.' || t.tgname, jsonb_build_array(t.tgenabled, t.tgfoid::regprocedure::text)
    FROM relations r JOIN pg_trigger t ON t.tgrelid = r.oid WHERE NOT t.tgisinternal
    UNION ALL
    SELECT 'policy', r.relname || '.' || p.polname, jsonb_build_array(p.polcmd, p.polpermissive)
    FROM relations r JOIN pg_policy p ON p.polrelid = r.oid
), report AS (
    SELECT kind, object_name, definition FROM inventory
    UNION ALL
    SELECT 'fingerprint', 'public', to_jsonb(encode(sha256(convert_to(
        jsonb_agg(jsonb_build_array(kind, object_name, definition)
                  ORDER BY kind COLLATE "C", object_name COLLATE "C")::text, 'UTF8')), 'hex'))
    FROM inventory
)
SELECT kind, count(*) AS items,
       max(definition #>> '{}') FILTER (WHERE kind = 'fingerprint') AS fingerprint
FROM report GROUP BY kind ORDER BY kind COLLATE "C";
```

**Q3　權限、相依與額外物件。** 比對兩份參照及核准的差異清冊。內建相依也可能計入，不能要求所有數字都為零。寫入權、物件所有權、未知跨界相依或額外權限待解時停止。不得拉出函式本文、ACL 原文、擁有者名稱或查詢本文。

```sql
WITH rel AS (
  SELECT c.oid, c.relowner, c.relkind, c.relacl, c.relrowsecurity, c.relforcerowsecurity
  FROM pg_catalog.pg_class c
  WHERE c.relnamespace = 'public'::regnamespace
    AND c.relkind IN ('r','p','v','m','f','S')
)
SELECT
  count(*) FILTER (WHERE relkind IN ('v','m')) AS views,
  count(*) FILTER (WHERE relkind IN ('f','p')) AS foreign_or_partitioned,
  count(*) FILTER (WHERE relrowsecurity OR relforcerowsecurity) AS rls,
  count(*) FILTER (WHERE relacl IS NOT NULL) AS explicit_acl,
  count(*) FILTER (WHERE pg_has_role(relowner,'USAGE')) AS owner_access,
  count(*) FILTER (WHERE relkind <> 'S' AND
    has_table_privilege(oid,'INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER')) AS writable,
  (SELECT count(*) FROM pg_catalog.pg_proc
    WHERE pronamespace = 'public'::regnamespace) AS routines,
  (SELECT count(*) FROM pg_catalog.pg_extension) AS extensions,
  (SELECT count(*) FROM pg_catalog.pg_event_trigger) AS event_triggers,
  (SELECT count(*) FROM pg_catalog.pg_depend d JOIN rel r ON r.oid = d.refobjid
    WHERE d.refclassid = 'pg_class'::regclass AND d.deptype = 'n') AS dependencies,
  (SELECT count(*) FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n
     ON n.oid = c.relnamespace WHERE n.nspname = 'ap_r23_legacy'
     AND c.relkind IN ('r','p','v','m','f','S')) AS archived_relations
FROM rel;
```

**Q4　僅在 has_history 為真時核對歷史來源。** 限一般永久表、無 RLS、無繼承或分割、四欄可讀、型別相符。任一不符都不得進 Q5。沒有歷史表時跳過兩步並標記歷史缺口。

```sql
SELECT c.relkind, c.relpersistence, c.relrowsecurity, c.relforcerowsecurity,
       EXISTS (SELECT 1 FROM pg_catalog.pg_inherits i
               WHERE i.inhparent = c.oid OR i.inhrelid = c.oid) AS inherited,
       count(*) AS expected_columns,
       bool_and(has_column_privilege(c.oid,a.attnum,'SELECT')) AS readable,
       bool_and(CASE WHEN a.attname IN ('migration_name','checksum')
                     THEN a.atttypid IN ('text'::regtype,'varchar'::regtype)
                     ELSE a.atttypid = 'timestamptz'::regtype END) AS types_ok
FROM pg_catalog.pg_class c JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid
WHERE c.oid = to_regclass('public._prisma_migrations') AND NOT a.attisdropped
  AND a.attname IN ('migration_name','checksum','finished_at','rolled_back_at')
GROUP BY c.oid, c.relkind, c.relpersistence, c.relrowsecurity, c.relforcerowsecurity;
```

**Q5　歷史核對。** 對應[既有歷史查詢](../../../apps/backend/acceptance/inspect-migration-history.sql)。只輸出已知版本代號與判斷。兩組摘要分別由凍結 Git LF 及同內容 CRLF 位元組計算。遇 CRLF 仍須核原發布包換行證據，不能只靠推算認可。不得讀 logs、其他遷移欄位或任何業務表。

```sql
WITH expected(label, migration_name, lf, crlf) AS (VALUES
  ('init','20260428093949_init',
   '9e225b36fdfa163e8b97b22fc0668a3242850721053d410ffc802910951f0c44',
   'cb689ee8a15cfec3be97527519ecf600f9d2aa32299c6b5fdb68fdb6b8429c23'),
  ('fix','20261219000000_ap_r23_forward_fix',
   'a872412b65a474bad0d2536740100360c7e135f28be6fd28fb740a1fc7207942',
   'fd162ffcb966fa6d1877cc94742d1c81a3bef606b8d398fdb0309d6a59f0f1bc')
)
SELECT coalesce(e.label,'unknown') AS version_label,
       count(h.migration_name) AS entries,
       count(*) FILTER (WHERE h.finished_at IS NOT NULL AND h.rolled_back_at IS NULL) AS complete,
       count(*) FILTER (WHERE h.checksum = e.lf) AS exact_lf,
       count(*) FILTER (WHERE h.checksum = e.crlf) AS candidate_crlf,
       min(h.finished_at) AS first_finish
FROM expected e FULL JOIN public._prisma_migrations h USING (migration_name)
GROUP BY e.label ORDER BY e.label;
```

以完成時刻核對先後，只向外回報順序是否合理。未知列、同名多筆、失敗、回滾、校驗不符、只有補正沒有 init 或順序異常立即 STOP。歷史缺失不得自動視作已完成。逾時、錯誤或同期變動直接結束讀取並標記未完成，不擴權追查。

## DB-02　分類與停線

| 目錄、歷史與另附證據 | 下一步 |
| --- | --- |
| 嚴格 init，7 張應用表，完整指紋及額外物件相符，只有成功 init 或來源已獨立證明的歷史缺口 | 只評估向前補正。三舊表是否有資料、hidden 價格、快照、舊詢價分類及配送預設的業務語意留隔離核對。 |
| 已等價目標，11 張應用表，完整指紋及額外物件相符 | 兩筆歷史完整則評估無需變更。缺筆時需逐版證明實體及資料效果，才可評估基線登記。封存區須有來源、保留與取回證據。 |
| 混合、未知、參照不可比、歷史互斥、表名相同但細節不同、外部寫入者或權限未釐清 | **STOP**。列 `SCHEMA_DRIFT`、`HISTORY_MISMATCH` 或 `DATA_MAPPING_REQUIRED`，另案提修復策略。不得挑最接近一路套用。 |

Q2 不涵蓋全部函式、額外型別、檢視本文、授權與外部程序。Q3 計數也不能證明定義相同。由 DBA 在既有受控變更清冊核對額外物件、RLS、檢視、觸發器、擴充、跨 schema 相依、外部讀寫者及權限，回報相符／差異／未知。清冊不足就停止並另核範圍。**本票不能驗證舊表是否為空、狀態分布或權威版本列**，不得推定資料效果或將結構分類直接升格為 M6 許可。

## DB-03／04　M5 備份、隔離還原與切回

1. **先審 D02 票。** M4 完成且已知結構可分流，核准資料區、備份版本與隔離方案。確認備份涵蓋業務、歷史、權限、非 Prisma 物件、封存區及必要復原紀錄。私有媒體與權威原件另核一致時間點。備份操作者只在原核准保管域內使用既有受管備份或經核准的一致性快照，記錄備份 ID 代號、截止點、完整性驗證與可讀性。
2. **建立空白隔離目標。** 還原操作人核對目的與來源不同、無正式路由、無寫回、無郵件／排程／Webhook／外網、僅允許指定人員。從已核備份選「還原到新隔離目標」，填核准目的代號及時間點。由複核人再次核對再啟動計時。禁止原地還原、覆蓋現有服務或匯出到代理人、一般開發機、外部服務。平台無此能力、要收費或需額外命令就 STOP。
3. **還原後先不啟動應用。** 在副本按相同條件跑 Q1～Q5，核對來源、版本、目錄、權限與歷史。由授權資料保管人在受控域內用已核准的備份驗證清冊比對表筆數、狀態分布、關聯、逐值一致性結果、三舊表與封存讀回、訂單、詢價、會員、收藏、通知及權威最後版。只交總數與一致性判定。若需要本票以外的資料讀取，先另核，缺證據不得通過。
4. **DB-04 選路演練。** 本票只提供上列唯讀 SQL。若需改型別、套補正、登記、寫合成單或切換應用，須先有另一張限定隔離目標與指令的核准票。依[既有遷移設計](../migration-forward-fix.md)區分三表全空與帶資料封存，或核實已等價的缺歷史路線。量測排他鎖、重寫、索引、磁碟峰值、停寫及重新開放時間。用去識別副本驗作品可見性、舊詢價狀態與 JSON、收藏、重試去重、通知各目的與撤回版。測試信限離線替身。
5. **故障與退回。** 在隔離演練中分別模擬提交前失敗與已提交後回退。停新寫及投遞，保全切換點後已確認詢價、通知與撤回增量，由備份另還原至乾淨副本，再按核准程序對帳及補回已驗增量。鎖住不明通知與媒體，確認沒有遺失、重送、未授權復刊或舊權限復活，才切回隔離測試流量。不得直接覆蓋或丟棄新資料。
6. **計量與收尾。** RPO 記故障點與最後可一致復原點的差、未能復原的已確認單及兩類通知筆數。RTO 從中斷起至復原、驗證及可安全收件完成，另記還原本體與追補耗時。超過任一核准上限、缺備份、無法證明完整復原、費用或隔離異常即 STOP。按核准保留方案交保管人處理副本與權限，留回收證據，禁止自行刪除。

**交付格式**　工單代號、受驗 SHA、PG 版本、環境／角色代號、UTC 時窗、Q1～Q5 結果或跳過原因、結構指紋、歷史狀態、分流、缺口、備份與副本代號、RPO／RTO、切回結果、兩人簽認索引、STOP 原因。僅回報去識別統計，低筆數具辨識風險時改報相符與否。不得附主機、帳號、原始查詢輸出、截圖明細、連線檔或業務內容。M5 通過仍須另送 D11。

## 第16輪補充｜回填 P01／P02 後的執行條件核對

FIX-01 平行備料線 B1 補充。只整理既有內容，沒有新增連線、命令或寫入步驟。P01、P02 仍待董事長，本節不代填任何值。

### 差距核對

| 項目 | 既有內容 | 本輪補充 |
| --- | --- | --- |
| 開工票欄位 | DB-01～04 已列生效前必填 | 下表把每個欄位對到 P01／P02，回填後可逐欄勾核 |
| M4 判定 | Q1～Q5 判斷散在說明文字 | 整理成逐項通過值與 STOP 條件 |
| M5 啟動 | DB-03 第 1 步提到先審 D02 票 | 整理成可逐項勾核的啟動條件 |
| Q5 預期摘要 | 列出 init 與補正兩版 LF／CRLF 摘要 | 非作者以 `bf31548` 的 Git 物件重算，四組相符。凍結版後 `apps/backend/prisma` 無變動 |
| 與 FIX-01 的關係 | 無 | FIX-01 禁改 schema／migration，Q2 參照與 Q5 預期值沿用。最終候選若 Prisma tree 與 `10a395e6` 不同，先重算再開 M4 |

### P01／P02 欄位對照

| 開工票欄位 | 參數 | 回填後怎麼核 |
| --- | --- | --- |
| 環境、叢集、資料庫代號、主庫／副本身分 | P01 | 代號在受控工單可對應實際目標，Q1 `replica` 與指定身分一致 |
| 唯讀角色代號、DBA、獨立複核人 | P01 | 兩人不同。角色事先核過有效權限，Q1、Q3 權限欄可預期通過 |
| 時窗、負載及逾時上限 | P01 | 時窗有起訖，逾時上限為具體毫秒數，Q1 兩個逾時可以比對 |
| 查核與證據範圍、證據保管處 | P01 | 只含 Q1～Q5 與遮罩統計，保管處不在代理工作區 |
| 兩份可比參照的來源 | P01 | 已核准的獨立 init 參照與目標參照，同 PG 主版本。取不到就標未知，M4 不能分類 |
| 備份來源、一致性時間點、保留與加密保管 | P02 | 指向既有受管備份或核准快照，保管域與保存期已填 |
| 隔離區、還原人、驗證人 | P02 | 與正式環境不同、無正式路由。還原人與驗證人不同 |
| RPO、RTO、停寫上限 | P02 | 數值與量測起訖點都已定義。未實測填「待實測」，不能當作已核 |
| 舊資料語意與保留、回退權責 | P02 | 三舊表、封存區、已確認詢價與通知的保全方式有負責人 |
| 容量及費用 | P02 | 費用 NT$0，或另有董事長費用核准 |

### M4 查核項目（D01）

依序執行，前一項未通過就不跑下一項。

| 查核 | 通過值 | STOP |
| --- | --- | --- |
| Q1 唯讀 | `read_only`、`default_ro` 均為 on | 任一為 off |
| Q1 隔離與路徑 | `isolation_level` 為 repeatable read，`path_ok` 為真 | 不符或工具無法提供 |
| Q1 角色 | `privileged` 為假，`can_create` 為假 | 任一為真 |
| Q1 逾時與版本 | 兩個逾時大於零且不超過 P01 上限，版本與開工票相符 | 為零、超限或版本不符 |
| Q1 身分 | `replica` 與 P01 指定身分相符。記下 `has_archive`、`has_history` 供後續分流 | 身分不符 |
| Q2 指紋 | 各類數量與整體指紋和其中一份參照完全相同 | 兩份都不同、參照不可比或查詢錯誤 |
| Q3 權限與額外物件 | `writable` 為 0。`owner_access` 為 0。其他數量與參照及核准差異清冊一致 | 有寫入權、擁有權或未知差異 |
| Q4 歷史表結構 | 一般永久表、無 RLS、無繼承，4 欄可讀，型別相符 | 任一不符。沒有歷史表就跳過 Q4、Q5 並標歷史缺口 |
| Q5 歷史 | 只有已知版本，每版 `entries` 為 1、`complete` 為 1，摘要符合 LF。CRLF 另附原發布包換行證據。順序先 init 後補正 | 未知列、重複、失敗、回滾、摘要不符、只有補正或順序異常 |
| DB-02 分類 | 落在嚴格 init 或已等價目標其中一列，並有 DBA 額外物件清冊結果 | 混合、未知或清冊不足 |

交付時每項填「通過／STOP／跳過及原因」，不附原始輸出。

### M5 啟動條件（D02）

全部勾起才可送 D02 開工核准。缺一項就停在 M4。

1. M4 已有 DB-02 分類，不在 STOP 列，並有 DBA 與複核人簽認。
2. P02 各欄已回填，RPO、RTO、停寫上限有數值或明確標「待實測」及由誰量。
3. 備份涵蓋業務表、遷移歷史、權限、非 Prisma 物件與封存區。私有媒體與權威原件的一致時間點另核。
4. 隔離目標可在原保管域內「還原到新目標」，不需新費用、額外命令或代理人接觸資料。
5. 隔離目標確認無正式路由、無寫回、無郵件、排程、Webhook 與外網。
6. 資料保管人與備份驗證清冊已核准，只回報總數與一致性。
7. 若要跑 DB-04 的改型別、補正、登記或寫合成單，另有限定隔離目標與指令的核准票。
8. M5 通過也只能送 D11 申請，D11 維持 FINAL HOLD。
