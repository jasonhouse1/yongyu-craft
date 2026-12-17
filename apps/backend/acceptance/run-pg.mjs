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

function run(command, extraEnv) {
  const env = Object.fromEntries(
    ["Path", "SystemRoot", "ComSpec", "PATHEXT", "USERPROFILE", "APPDATA", "LOCALAPPDATA"]
      .filter(name => process.env[name] !== undefined).map(name => [name, process.env[name]]),
  );
  env.CHECKPOINT_DISABLE = "1";
  env.PRISMA_HIDE_UPDATE_MESSAGE = "1";
  env.TEMP = fileURLToPath(new URL("../../../.hub", import.meta.url));
  env.TMP = env.TEMP;
  const start = performance.now();
  return new Promise((resolve, reject) => {
    const child = spawn(command, { cwd, env: { ...env, ...extraEnv }, shell: true, windowsHide: true });
    const chunks = [];
    child.stdout.on("data", data => chunks.push(data));
    child.stderr.on("data", data => chunks.push(data));
    child.once("error", reject);
    child.once("close", code => {
      console.log(redact(Buffer.concat(chunks).toString("utf8")));
      console.log(`子程序結果 ${code}，${Math.round(performance.now() - start)} ms`);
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

  stage = "既有 migration";
  await run("pnpm exec prisma migrate deploy --config acceptance/prisma.pg.config.ts", {
    DATABASE_URL: `postgresql://${role}:${password}@${host}:${port}/${database}`,
  });
  stage = "Vitest 實庫驗收";
  await run("pnpm exec vitest run -c acceptance/pg.config.ts", {
    YY_APPROVED_LOCAL_PG: approval, YY_R5_PG_PASSWORD: password,
  });
} catch (error) {
  const safeCode = /^[0-9A-Z_]+$/.test(error?.code ?? "") ? error.code : error?.name ?? "Error";
  console.error(`${stage}失敗（${safeCode}）`);
  process.exitCode = 1;
} finally {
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
  }
}
