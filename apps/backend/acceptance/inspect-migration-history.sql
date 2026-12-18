-- 僅在 inspect-migration-baseline.sql 回報 has_history = true 時查核。
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '15s';
SELECT migration_name, checksum, finished_at IS NOT NULL AND rolled_back_at IS NULL AS ok
FROM public._prisma_migrations ORDER BY migration_name COLLATE "C";
COMMIT;
