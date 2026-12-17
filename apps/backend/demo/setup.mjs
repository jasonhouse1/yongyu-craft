import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { backend, credentials, database, host, localEnv, pgPort, role, safeError } from "./config.mjs";
import { client, demoClient, lockDemo } from "./database.mjs";
import { seed } from "./fixtures.mjs";

const marker = "YY demonstration 2026-12-18, synthetic data only";
const config = "acceptance/prisma.pg.config.ts";
const rebuild = process.argv[3] === "--rebuild";
let stage = "參數";
let admin;
let db;
try {
  if (!process.argv[2] || process.argv.length > 4 || (process.argv[3] && !rebuild)) throw Error("USAGE");
  for (const key of Object.keys(process.env)) if (key.toUpperCase().startsWith("PG")) delete process.env[key];
  stage = "本機管理連線";
  const url = new URL(readFileSync(process.argv[2], "utf8").trim());
  if (!["postgres:", "postgresql:"].includes(url.protocol) || url.hostname !== host || url.port !== String(pgPort)
    || !url.username || !url.password || url.pathname.length <= 1 || url.search || url.hash) {
    throw Error("ADMIN_ENDPOINT_REJECTED");
  }
  admin = client({ user: decodeURIComponent(url.username), password: decodeURIComponent(url.password),
    database: decodeURIComponent(url.pathname.slice(1)) });
  await admin.connect();
  const { rows: [server] } = await admin.query(`
    SELECT host(inet_server_addr()) AS host, inet_server_port() AS port,
           current_setting('listen_addresses') AS addresses, current_setting('server_version') AS version
  `);
  if (server.host !== host || server.port !== pgPort
    || !server.addresses.split(",").every(address => [host, "::1"].includes(address.trim()))) {
    throw Error("PG_NOT_LOOPBACK_ONLY");
  }
  console.log("本機 PostgreSQL " + server.version + "，監聽 " + server.addresses + ":" + pgPort);
  stage = "展示角色與資料庫";
  await admin.query("SELECT pg_advisory_lock(1218, 7)");
  const { rows: [existing] } = await admin.query(`
    SELECT EXISTS (SELECT FROM pg_roles WHERE rolname = $1) AS role,
      EXISTS (SELECT FROM pg_database WHERE datname = $2) AS db,
      (SELECT pg_get_userbyid(datdba) = $1 AND shobj_description(oid, 'pg_database') = $3
         FROM pg_database WHERE datname = $2) AS owned
  `, [role, database, marker]);
  if (existing.db && !existing.owned) throw Error("DEMO_OWNERSHIP_REJECTED");
  const secret = credentials(!existing.role && !existing.db);
  if (!existing.role) {
    await admin.query(`CREATE ROLE ${role} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD '${secret.dbPassword}'`);
  }
  if (!existing.db) {
    await admin.query(`CREATE DATABASE ${database} OWNER ${role} TEMPLATE template0`);
    await admin.query(`REVOKE CONNECT ON DATABASE ${database} FROM PUBLIC`);
    await admin.query(`COMMENT ON DATABASE ${database} IS '${marker}'`);
  }
  // Prisma 將展示庫的無時區欄位解讀為 UTC，讓 PostgreSQL 預設值也遵循同一基準。
  await admin.query(`ALTER DATABASE ${database} SET timezone TO 'UTC'`);

  stage = "鎖定展示庫";
  db = demoClient(secret.dbPassword);
  await db.connect();
  await lockDemo(db);
  const { rows: [{ tables }] } = await db.query("SELECT count(*)::int AS tables FROM pg_tables WHERE schemaname = 'public'");
  if (tables > 0 && !rebuild) throw Error("USE_REBUILD_TO_REPLACE");

  stage = "產生 Prisma Client 與暫存 DDL";
  function prisma(args) {
    const result = spawnSync(process.execPath, ["node_modules/prisma/build/index.js", ...args, "--config", config],
      { cwd: backend, env: localEnv(), encoding: "utf8", windowsHide: true, timeout: 120000 });
    if (result.status !== 0) throw Error("PRISMA_" + args[0].toUpperCase() + "_FAILED");
    return result.stdout;
  }
  prisma(["generate"]);
  const ddl = prisma(["migrate", "diff", "--from-empty", "--to-schema", "prisma/schema.prisma", "--script"]);
  if (!ddl.includes('CREATE TABLE "works"') && !ddl.includes('CREATE TABLE "public"."works"')) throw Error("DDL_REJECTED");

  stage = "交易內建表及寫入測試資料";
  await db.query("BEGIN");
  if (tables > 0) {
    const backup = "demo_backup_" + Date.now();
    await db.query(`ALTER SCHEMA public RENAME TO ${backup}; CREATE SCHEMA public AUTHORIZATION ${role}`);
  }
  await db.query(ddl);
  await seed(db, secret.password);
  const result = await db.query("SELECT (SELECT count(*) FROM works) AS works, (SELECT count(*) FROM inquiries) AS inquiries, (SELECT count(*) FROM members) AS members");
  await db.query("COMMIT");
  console.log("展示庫就緒", result.rows[0]);
} catch (error) {
  console.error(stage + "失敗（" + safeError(error) + "）");
  process.exitCode = 1;
} finally {
  await db?.end().catch(() => {});
  await admin?.end().catch(() => {});
}
