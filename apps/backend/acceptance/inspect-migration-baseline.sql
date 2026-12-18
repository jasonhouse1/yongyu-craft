-- MG-05 / MG-08. M3 在一次性庫使用。既有環境僅供另核的 M4 唯讀角色執行。
-- 僅輸出結構，不讀業務列、連線資訊或 migration 日誌。
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL search_path = pg_catalog, public;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '15s';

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
SELECT kind, object_name, definition FROM report
ORDER BY kind COLLATE "C", object_name COLLATE "C";

SELECT current_setting('server_version_num') AS version,
       to_regclass('public._prisma_migrations') IS NOT NULL AS has_history,
       to_regnamespace('ap_r23_legacy') IS NOT NULL AS has_archive;
COMMIT;
