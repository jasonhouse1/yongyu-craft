import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkRollback, checkUpgrade, prepareUpgrade } from "./migration-fixtures.mjs";
import { compareCatalog, fix, init, inspect, verifyHistory, verifyInit } from "./migration-baseline.mjs";

const file = process.argv[2];
if (process.env.YY_APPROVED_LOCAL_PG !== "AP-R23-disposable-only" || process.argv.length !== 3 ||
    !file || file.includes("://") || /(^|[\\/])\.env(?:\.|$)/i.test(file)) {
  console.error("需要 AP-R23 核准開關與一個本機管理連線檔路徑");
  process.exit(1);
}

// 在載入 pg 前移除 libpq 預設值。管理連線僅用於核對端點、建立和收回本次資源。
for (const key of Object.keys(process.env)) if (/^PG/i.test(key)) delete process.env[key];
const { default: pg } = await import("pg");
const endpoint = { host: "127.0.0.1", port: 54329, ssl: false, connectionTimeoutMillis: 5000 };
const cwd = fileURLToPath(new URL("../", import.meta.url));
const hub = fileURLToPath(new URL("../../../.hub/", import.meta.url));
const migrations = join(cwd, "prisma", "migrations");
const id = randomBytes(8).toString("hex");
const prefix = `yy_m3_${id}`;
const role = "yy_r5_test";
const databaseName = suffix => suffix === "fresh" ? "yongyu_r5_acceptance" : `${prefix}_${suffix}`;
const targets = ["fresh", "upgrade", "shadow", "control"];
const password = randomBytes(32).toString("hex");
const initDir = join(hub, prefix);
const created = [];
let admin, createdRole = false, createdDir = false, interrupted = false;
let stage = "檢查管理連線檔";
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => { interrupted = true; });

function step(label) {
  if (interrupted) throw Error("INTERRUPTED");
  stage = label;
  console.log(label);
}

function localClient(credentials) {
  const client = new pg.Client({ ...endpoint, ...credentials });
  // 閒置時斷線也不可讓 EventEmitter 直接輸出底層錯誤或跳過 finally。
  client.on("error", () => {
    console.error("本機驗收連線中斷");
    interrupted = true;
  });
  return client;
}

function connectAdmin() {
  const url = new URL(readFileSync(file, "utf8").trim());
  if (!["postgres:", "postgresql:"].includes(url.protocol) ||
      url.hostname !== endpoint.host || url.port !== String(endpoint.port) ||
      !url.username || !url.password || url.hash || url.pathname.length <= 1) {
    throw Error("ENDPOINT_REJECTED");
  }
  // 不傳遞 URL 的 query、原始字串或管理憑證給 Prisma。
  return localClient({
    user: decodeURIComponent(url.username), password: decodeURIComponent(url.password),
    database: decodeURIComponent(url.pathname.slice(1)),
  });
}

async function provision() {
  admin = connectAdmin();
  step("核對本機隔離端點與 PostgreSQL 18.7");
  await admin.connect();
  const { rows: [server] } = await admin.query(`
    SELECT host(inet_server_addr()) AS host, inet_server_port() AS port,
           current_setting('server_version_num') AS version`);
  assert.deepEqual(server, { host: endpoint.host, port: endpoint.port, version: "180007" });
  step(`建立一次性角色與四個空庫（${prefix}），C4-A 同名資源須不存在`);
  const existing = await admin.query(`
    SELECT 1 FROM pg_roles WHERE rolname = $1
    UNION ALL SELECT 1 FROM pg_database WHERE datname = ANY($2::text[])`, [role, targets.map(databaseName)]);
  assert.equal(existing.rowCount, 0);
  // 唯一固定的角色和 fresh 庫名沿用既有實庫測試的硬性檢查。撞名時 CREATE 必須失敗。
  await admin.query(`CREATE ROLE ${role} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE
    NOREPLICATION NOBYPASSRLS PASSWORD '${password}'`);
  createdRole = true;
  for (const suffix of targets) {
    const db = databaseName(suffix);
    await admin.query(`CREATE DATABASE ${db} OWNER ${role} TEMPLATE template0`);
    created.push(db);
    await admin.query(`REVOKE CONNECT ON DATABASE ${db} FROM PUBLIC`);
    await withDatabase(suffix, async client => {
      const tables = await client.query("SELECT 1 FROM pg_tables WHERE schemaname = 'public' LIMIT 1");
      assert.equal(tables.rowCount, 0);
    });
  }
}

async function withDatabase(suffix, action) {
  const database = databaseName(suffix);
  assert.ok(created.includes(database));
  const client = localClient({ database, user: role, password });
  try {
    await client.connect();
    const { rows: [identity] } = await client.query("SELECT current_database() AS db, current_user AS role");
    assert.deepEqual(identity, { db: database, role });
    return await action(client);
  } finally {
    await client.end();
  }
}

async function runNode(args, extraEnv, { capture = false, keepUserDirs = false, timeout = 240_000 } = {}) {
  const env = Object.fromEntries(["PATH", "SystemRoot", "ComSpec", "PATHEXT", "WINDIR", "ProgramFiles", "ProgramFiles(x86)"]
    .filter(key => process.env[key]).map(key => [key, process.env[key]]));
  Object.assign(env, {
    TEMP: hub, TMP: hub, TMPDIR: hub, HOME: hub,
    CHECKPOINT_DISABLE: "1", PRISMA_HIDE_UPDATE_MESSAGE: "1", PRISMA_ENGINES_MIRROR: "http://127.0.0.1:1",
    NEXT_TELEMETRY_DISABLED: "1", ...extraEnv,
  });
  // 只有 MG-06 會透過 C4-A 啟動 Edge，沿用 run-pg.mjs 的 Windows 使用者目錄。
  for (const key of ["USERPROFILE", "APPDATA", "LOCALAPPDATA"]) {
    env[key] = keepUserDirs && process.env[key] ? process.env[key] : hub;
  }
  // 原始輸出可能含連線、SQL 或資料，僅回報階段與結束碼。密碼不進命令列。
  const output = [];
  const code = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, {
      cwd, env, stdio: ["ignore", capture ? "pipe" : "ignore", "ignore"], windowsHide: true, timeout,
    });
    child.stdout?.on("data", chunk => output.push(chunk));
    child.once("error", reject);
    child.once("close", resolve);
  });
  if (code === 2 && args.includes("--exit-code")) {
    console.error("SCHEMA_DRIFT（Prisma exit 2）");
    process.exitCode = 2;
  }
  if (code !== 0) {
    console.error(code === null ? "子程序逾時或中斷" : `子程序 exit ${code}`);
    throw Error("SUBPROCESS_FAILED");
  }
  console.log("子程序 exit 0");
  return Buffer.concat(output).toString("utf8");
}

function prisma(target, ...args) {
  return runNode(["node_modules/prisma/build/index.js", "migrate", ...args, "--config", "acceptance/prisma.rebuild.config.ts"],
    { YY_M3_ID: id, YY_M3_PASSWORD: password, YY_M3_TARGET: target }, { capture: args.includes("--script") });
}

async function checkResult(target, reference) {
  step(`MG-03／MG-05 核對 ${target} 的完整歷史、逐項結構及實庫 diff`);
  const names = readdirSync(migrations, { withFileTypes: true })
    .filter(entry => entry.isDirectory()).map(entry => entry.name).sort();
  const actual = await withDatabase(target, client => inspect(client, names, target === "upgrade"));
  compareCatalog(actual, reference);
  await prisma(target, "diff", "--from-config-datasource", "--to-schema", "prisma/schema.prisma", "--exit-code");
}

async function rebuild() {
  step("MG-02 A 路空庫依序套用全部 migration");
  await prisma("fresh", "deploy");
  step("MG-03 在獨立 shadow 庫重播全部 migration 並比對 schema");
  await prisma("fresh", "diff", "--from-migrations", "prisma/migrations",
    "--to-schema", "prisma/schema.prisma", "--exit-code");

  step("MG-05 只在獨立 control 空庫套用現行模型 DDL，取得逐項比對基準");
  const ddl = await prisma("fresh", "diff", "--from-empty", "--to-schema", "prisma/schema.prisma", "--script");
  assert.ok(ddl.includes('CREATE TABLE "works"') && ddl.includes('CREATE TABLE "outbox_events"'));
  const reference = await withDatabase("control", async client => {
    await client.query(ddl);
    return inspect(client, []);
  });
  await checkResult("fresh", reference);

  step("MG-04 B 路以原始 init 副本建立舊庫");
  mkdirSync(initDir);
  createdDir = true;
  mkdirSync(join(initDir, init));
  for (const name of ["migration_lock.toml", join(init, "migration.sql")]) {
    copyFileSync(join(migrations, name), join(initDir, name));
  }
  await prisma("init", "deploy");
  step("MG-04／MG-07 在 7 張舊表放入合成資料，注入中途失敗並核對完整回滾");
  const sql = readFileSync(join(migrations, fix, "migration.sql"), "utf8");
  const before = await withDatabase("upgrade", async client => {
    const original = await inspect(client, [init]);
    const rows = await prepareUpgrade(client);
    await checkRollback(client, rows, sql);
    compareCatalog(await inspect(client, [init]), original);
    return rows;
  });
  step("MG-04 B 路從舊庫套用後續 migration");
  await prisma("upgrade", "deploy");
  step("MG-04／MG-07 驗證重播被拒、全部舊值與快照外鍵保留及新詢價預設值");
  await withDatabase("upgrade", client => checkUpgrade(client, before, sql));
  await checkResult("upgrade", reference);

  step("MG-08 嚴格核對既有結構及歷史，拒絕缺欄與錯誤 checksum，不自動登記基線");
  await withDatabase("control", async client => {
    await client.query('ALTER TABLE public.inquiries DROP COLUMN "adminNote"');
    const partial = await inspect(client, []);
    assert.throws(() => compareCatalog(partial, reference), /SCHEMA_DRIFT/);
  });
  assert.throws(() => verifyHistory([{ migration_name: init, checksum: "0".repeat(64), ok: true }], [init]),
    /HISTORY_MISMATCH/);

  step("MG-06 在 A 路重建庫跑 C4-A，驗證詢價、作品、會員、收藏與本機通知");
  // 涵蓋 300 秒長案例、45 秒舊結構案例，以及 Vitest 啟動與收尾。
  await runNode(["node_modules/vitest/vitest.mjs", "run", "-c", "acceptance/pg.config.ts"], {
    YY_APPROVED_LOCAL_PG: "AP-R10-disposable-only", YY_R5_PG_PASSWORD: password,
  }, { keepUserDirs: true, timeout: 420_000 });
  // 避免套件被整體跳過、或誤在另一個庫跑而得到成功結束碼。
  await withDatabase("fresh", async client => {
    const { rows: [result] } = await client.query(`
      SELECT (SELECT count(*) FROM inquiries) >= 105 AND EXISTS (SELECT FROM members)
        AND EXISTS (SELECT FROM works WHERE status = 'archived')
        AND EXISTS (SELECT FROM outbox_events WHERE status = 'processed') AS exercised`);
    assert.equal(result.exercised, true);
  });
  verifyInit();
}

async function cleanup() {
  console.log("MG-09 回收本次資源並核對");
  // 逐項收回，單一失敗仍嘗試其他資源。絕不清除先前就存在的同名物件。
  const failed = [];
  async function attempt(name, action) {
    try { await action(); } catch { failed.push(name); }
  }
  for (const database of created) {
    await attempt(database, () => admin.query(`DROP DATABASE ${database}`));
  }
  if (createdRole) {
    await attempt(role, () => admin.query(`DROP ROLE ${role}`));
    await attempt("清理後核對", async () => {
      const result = await admin.query(`
        SELECT 1 FROM pg_roles WHERE rolname = $1
        UNION ALL SELECT 1 FROM pg_database WHERE datname = ANY($2::text[])`, [role, created]);
      assert.equal(result.rowCount, 0);
    });
  }
  if (createdDir) {
    await attempt("init 副本", () => {
      for (const name of ["migration_lock.toml", join(init, "migration.sql")]) {
        try { unlinkSync(join(initDir, name)); } catch (e) { if (e.code !== "ENOENT") throw e; }
      }
      rmdirSync(join(initDir, init));
      rmdirSync(initDir);
    });
  }
  await admin?.end().catch(() => {});
  if (failed.length) {
    console.error("清理未完成，請環境負責人核對", failed.join("、"));
    process.exitCode = 1;
  } else if (createdRole) {
    console.log("已確認本次資料庫及角色均不存在，暫存副本已清理");
  }
}

try {
  step("MG-01 核對 init 原文及雜湊");
  verifyInit();
  step("檢查管理連線檔");
  await provision();
  await rebuild();
} catch (error) {
  const code = ["SCHEMA_DRIFT", "HISTORY_MISMATCH", "DATA_MAPPING_REQUIRED"].includes(error?.message)
    ? error.message : /^[A-Z0-9_]{3,24}$/.test(error?.code ?? "") ? error.code : "FAILED";
  console.error(`${stage}失敗（${code}）`);
  process.exitCode ||= 1;
} finally {
  await cleanup();
}
if (interrupted) process.exitCode = 1;
if (!process.exitCode) console.log("MG-01～09 自動檢查通過。MG-10 須由 Claude 非作者記錄版本、執行及清理證據。");
