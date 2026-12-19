import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import pg from "pg";

const host = "127.0.0.1";
const port = 54329;
const role = "yy_r5_test";
const database = "yongyu_r5_acceptance";
const approval = "AP-R10-disposable-only";
const versionCheck = process.env.YY_VERSION_CHECK;
const capacity = process.env.YY_CAPACITY_CHECK;
const fix = process.env.YY_FIX_CHECK;
if (fix !== undefined && (!["RF01", "RF02", "RF03", "ALL"].includes(fix)
  || versionCheck !== undefined || capacity !== undefined)) throw Error("FIX_CHECK_INVALID");
if (capacity !== undefined && (capacity !== "RH3" || versionCheck !== undefined)) {
  throw Error("CAPACITY_CHECK_INVALID");
}
if (versionCheck !== undefined && !["baseline", "candidate"].includes(versionCheck)) {
  throw Error("VERSION_CHECK_INVALID");
}
const cwd = fileURLToPath(new URL("../", import.meta.url));

if (process.env.YY_APPROVED_LOCAL_PG !== approval || process.argv.length !== 3) {
  console.error("需要 AP-R10 核准開關及本機管理者連線檔路徑");
  process.exit(1);
}

const password = randomBytes(32).toString("hex");
let adminPassword;
function redact(output) {
  for (const value of [password, adminPassword, adminPassword && encodeURIComponent(adminPassword)]) {
    if (value) output = output.replaceAll(value, "[遮蔽]");
  }
  return output.replace(/postgres(?:ql)?:\/\/[^\s"'<>]+/gi, "[連線字串已遮蔽]");
}

function run(label, args, extraEnv) {
  const env = Object.fromEntries(
    ["Path", "SystemRoot", "ComSpec", "PATHEXT", "USERPROFILE", "APPDATA", "LOCALAPPDATA",
      "WINDIR", "ProgramFiles", "ProgramFiles(x86)"]
      .filter(name => process.env[name] !== undefined).map(name => [name, process.env[name]]),
  );
  env.CHECKPOINT_DISABLE = "1";
  env.PRISMA_HIDE_UPDATE_MESSAGE = "1";
  env.TEMP = fileURLToPath(new URL("../../../.hub", import.meta.url));
  env.TMP = env.TEMP;
  const start = performance.now();
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd, env: { ...env, ...extraEnv }, windowsHide: true });
    const stdout = [];
    const stderr = [];
    child.stdout.on("data", data => stdout.push(data));
    child.stderr.on("data", data => stderr.push(data));
    child.once("error", reject);
    child.once("close", code => {
      const output = Buffer.concat(stdout).toString("utf8");
      console.log(redact(output));
      console.error(redact(Buffer.concat(stderr).toString("utf8")));
      console.log(`耗時｜${label}｜${Math.round(performance.now() - start)} ms（子程序結束碼 ${code}）`);
      if (code === 0) resolve();
      else reject(Error("SUBPROCESS_FAILED"));
    });
  });
}

let admin;
let createdRole = false;
let createdDatabase = false;
let stage = "連線檔格式";
try {
  const url = new URL(readFileSync(process.argv[2], "utf8").trim());
  if (!["postgres:", "postgresql:"].includes(url.protocol) ||
      url.hostname !== host || url.port !== String(port) ||
      !url.username || !url.password || url.hash || url.pathname.length <= 1) {
    throw Error("ENDPOINT_REJECTED");
  }
  adminPassword = decodeURIComponent(url.password);
  // 唯一資料來源是核准檔。只取必需欄位，忽略 URL 參數與 PG 環境設定。
  for (const name of Object.keys(process.env)) if (name.startsWith("PG")) delete process.env[name];
  admin = new pg.Client({
    host, port, user: decodeURIComponent(url.username), password: adminPassword,
    database: decodeURIComponent(url.pathname.slice(1)), ssl: false, connectionTimeoutMillis: 3000,
  });
  stage = "本機管理連線及版本";
  await admin.connect();
  const { rows: [guard] } = await admin.query(
    "SELECT host(inet_server_addr()) AS host, inet_server_port() AS port, current_setting('server_version_num') AS version",
  );
  if (guard.host !== host || guard.port !== port || guard.version !== "180007") throw Error("SERVER_REJECTED");
  if ((await admin.query("SELECT 1 FROM pg_roles WHERE rolname = $1 UNION ALL SELECT 1 FROM pg_database WHERE datname = $2",
    [role, database])).rowCount !== 0) throw Error("EXISTING_DISPOSABLE_NAMES");

  console.log("隔離端點及 PostgreSQL 18.7 已核對");
  stage = "建立一次性角色與資料庫";
  await admin.query(`CREATE ROLE ${role} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD '${password}'`);
  createdRole = true;
  await admin.query(`CREATE DATABASE ${database} OWNER ${role} TEMPLATE template0`);
  createdDatabase = true;
  await admin.query(`REVOKE CONNECT ON DATABASE ${database} FROM PUBLIC`);

  stage = "產生及套用現行 schema DDL";
  const ddlFile = fileURLToPath(new URL("../../../.hub/c4a.sql", import.meta.url));
  await run("DDL 產生", ["node_modules/prisma/build/index.js", "migrate", "diff", "--config", "acceptance/prisma.pg.config.ts",
    "--from-empty", "--to-schema", "prisma/schema.prisma", "--script", "--output", ddlFile], {});
  const ddl = readFileSync(ddlFile, "utf8");
  if (!ddl.includes('CREATE TABLE "works"') || !ddl.includes('CREATE TABLE "outbox_events"')) {
    throw Error("DDL_SCHEMA_REJECTED");
  }
  const provisioner = new pg.Client({
    host, port, database, user: role, password, ssl: false, connectionTimeoutMillis: 3000,
  });
  try {
    await provisioner.connect();
    const { rows: [target] } = await provisioner.query("SELECT current_database() AS db, current_user AS role");
    if (target.db !== database || target.role !== role) throw Error("DDL_TARGET_REJECTED");
    const start = performance.now();
    await provisioner.query("BEGIN");
    await provisioner.query(ddl);
    await provisioner.query("COMMIT");
    const { rows: [tables] } = await provisioner.query(
      "SELECT count(*)::int AS count FROM pg_tables WHERE schemaname = 'public'",
    );
    console.log(`耗時｜DDL 套用與核對｜${Math.round(performance.now() - start)} ms（建立 ${tables.count} 張表）`);
  } finally {
    await provisioner.end();
  }

  stage = "Vitest 實庫驗收";
  await run(stage, ["node_modules/vitest/vitest.mjs", "run", "-c", "acceptance/pg.config.ts",
    ...(fix ? ["-t", "FIX01 發布"] : capacity ? ["-t", "RH3"] : [])], {
    ...(fix && { YY_FIX_CHECK: fix }),
    ...(capacity && { YY_CAPACITY_CHECK: capacity }),
    YY_APPROVED_LOCAL_PG: approval, YY_R5_PG_PASSWORD: password,
    ...(versionCheck && { YY_VERSION_CHECK: versionCheck }),
  });
} catch (error) {
  const safeCode = /^[0-9A-Z_]+$/.test(error?.code ?? "") ? error.code : (/^[A-Z_]+$/.test(error?.message ?? "") ? error.message : error?.name ?? "Error");
  console.error(`${stage}失敗（${safeCode}）`);
  process.exitCode = 1;
} finally {
  const cleanupStart = performance.now();
  try {
    if (createdDatabase) await admin.query(`DROP DATABASE ${database}`);
    if (createdRole) await admin.query(`DROP ROLE ${role}`);
    if (createdRole) {
      const remaining = await admin.query(
        "SELECT 1 FROM pg_roles WHERE rolname = $1 UNION ALL SELECT 1 FROM pg_database WHERE datname = $2",
        [role, database],
      );
      if (remaining.rowCount !== 0) throw Error("CLEANUP_INCOMPLETE");
      console.log("已核對一次性資料庫及角色均不存在");
    }
  } catch {
    console.error("清理一次性資料庫或角色失敗，需由環境負責人檢查");
    process.exitCode = 1;
  } finally {
    await admin?.end().catch(() => {});
    console.log(`耗時｜資料庫及角色清理｜${Math.round(performance.now() - cleanupStart)} ms`);
  }
}
