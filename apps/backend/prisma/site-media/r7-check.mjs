// WO-H02-HERO-INTEGRATION-01 · I-C：h02-j＋r7 本機安裝預檢（PGlite：PostgreSQL 編成 WASM，記憶體內，不連任何資料庫）。
// 用法：node apps/backend/prisma/site-media/r7-check.mjs
// 性質：**預檢，不是驗收**。只證明兩條鏈＋接合層能在同一個資料庫依序安裝、安裝時自我檢查通過、權限矩陣與早期拒絕正確。
// PGlite 是單一連線，無法做跨程序／鎖競態／真 HTTP／WebAuthn；那些屬 I-D，在 CI 拋棄式 PG18／16 進行。
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";

const here = dirname(fileURLToPath(import.meta.url));
const idDir = join(here, "../staff-identity");
const require = createRequire(join(here, "../../package.json"));
let PGlite;
try {
  ({ PGlite } = await import(require.resolve("@electric-sql/pglite")));
} catch {
  const root = join(here, "../../../../node_modules/.pnpm/@electric-sql+pglite@0.4.3/node_modules/@electric-sql/pglite/dist/index.js");
  ({ PGlite } = await import("file:///" + root.split("\\").join("/")));
}
const db = new PGlite();
const results = [];
const ok = (n) => results.push(["PASS", n]);
const bad = (n, why) => results.push(["FAIL", n + (why ? `：${why}` : "")]);
const print = () => {
  for (const [s, n] of results) console.log(`${s} ${n}`);
  const f = results.filter((r) => r[0] === "FAIL").length;
  console.log(`r7 預檢（PGlite）：${results.length - f}/${results.length} PASS`);
};
const sql = (dir, f) => readFileSync(join(dir, f), "utf8");
async function step(name, fn) {
  try { await fn(); ok(name); } catch (e) { bad(name, e.message); print(); process.exit(1); }
}
async function as(role, q, params) {
  await db.exec(`RESET ROLE; RESET SESSION AUTHORIZATION; SET SESSION AUTHORIZATION ${role};`);
  try { return await db.query(q, params ?? []); } finally { await db.exec("RESET ROLE; RESET SESSION AUTHORIZATION;"); }
}
async function expectFail(name, role, q, params, match) {
  try { await as(role, q, params); bad(name, "應失敗卻成功"); }
  catch (e) { if (match && !match.test(`${e.message} ${e.code ?? ""}`)) bad(name, `錯誤不符：${e.message} ${e.code ?? ""}`); else ok(name); }
}

await db.exec(`SET TimeZone = 'UTC'`);
await step("IC-00 角色（H02＋Hero，入口角色 LOGIN NOINHERIT）", () => db.exec(`
  CREATE ROLE yy_identity_owner NOLOGIN;
  CREATE ROLE yy_identity_svc LOGIN NOINHERIT;
  CREATE ROLE yy_identity_keyread NOLOGIN;
  CREATE ROLE yy_app LOGIN NOINHERIT;
  CREATE ROLE yy_owner NOLOGIN;
  CREATE ROLE yy_media_publisher NOLOGIN NOINHERIT;
  CREATE ROLE yy_media_entry_publish LOGIN NOINHERIT;
  CREATE ROLE yy_media_entry_takedown LOGIN NOINHERIT;
  ALTER ROLE yy_media_entry_publish SET default_transaction_isolation = 'read committed';
  ALTER ROLE yy_media_entry_takedown SET default_transaction_isolation = 'read committed';
  CREATE SCHEMA identity AUTHORIZATION yy_identity_owner;
  REVOKE ALL ON SCHEMA identity FROM PUBLIC;
  GRANT USAGE ON SCHEMA public TO yy_app;
  GRANT CREATE, USAGE ON SCHEMA public TO yy_owner;
  GRANT yy_media_publisher TO yy_owner;
  GRANT CREATE ON SCHEMA public TO yy_media_publisher;
`));
await step("IC-01 H02 鏈 h02-b..i（凍結，未修改）以 yy_identity_owner 安裝", async () => {
  await db.exec(`SET ROLE yy_identity_owner; SELECT set_config('identity.deployment_env', 'ci', false);`);
  for (const f of ["h02-b.sql", "h02-c.sql", "h02-d.sql", "h02-e.sql", "h02-f.sql", "h02-g.sql", "h02-i.sql"]) await db.exec(sql(idDir, f));
  await db.exec("RESET ROLE;");
});
await step("IC-02 Hero 鏈 r4→r5→r6（凍結，未修改）以 yy_owner 安裝", async () => {
  await db.exec("RESET search_path; SET ROLE yy_owner;"); // h02-b..i 以 SET search_path = identity, pg_catalog 安裝，會殘留在同一連線
  for (const f of ["r4.sql", "r5.sql", "r6.sql"]) { try { await db.exec(sql(here, f)); } catch (e) { throw new Error(`${f}: ${e.message}`); } }
  await db.exec("RESET ROLE;");
});
await step("IC-03 h02-j 以 yy_identity_owner 安裝（安裝時自我檢查通過）", async () => {
  await db.exec("SET ROLE yy_identity_owner;");
  await db.exec(sql(idDir, "h02-j.sql"));
  await db.exec("RESET ROLE;");
});
await step("IC-04 r7-h02 以 yy_owner 安裝（安裝時自我檢查通過）", async () => {
  await db.exec("RESET search_path; SET ROLE yy_owner;"); // h02-b..i 以 SET search_path = identity, pg_catalog 安裝，會殘留在同一連線
  await db.exec(sql(here, "r7-h02.sql"));
  await db.exec("RESET ROLE; REVOKE CREATE ON SCHEMA public FROM yy_media_publisher;");
});
await db.exec(`INSERT INTO "site_media_settings" (id, environment) VALUES (true, 'ci') ON CONFLICT DO NOTHING`).catch(() => undefined);

// ── 權限矩陣（以實際 NOINHERIT 登入角色呼叫）──
const claims = JSON.stringify({ jti: "0123456789abcdef0123456789abcdef", iss: "h02-identity", aud: "media-publish-service",
  op: "publish", env: "ci", sub: "user:stf_AAAAAAAAAAAAAAAA", sid: "0".repeat(64), req: "0".repeat(64), iat: 1, exp: 61, authAt: 1 });
const pub = `SELECT * FROM site_media_entry_v7_publish('h02-test-key', 'x', $1::jsonb, 'home.hero', 'v1', 0, 0, '{}'::jsonb, 'apr1')`;
await expectFail("IC-10 舊獨立消耗 site_media_consume_entry_token：發布入口角色已無 EXECUTE", "yy_media_entry_publish",
  `SELECT site_media_consume_entry_token('{}'::jsonb)`, [], /permission denied/);
await expectFail("IC-11 舊業務入口 site_media_publish：發布入口角色已無 EXECUTE", "yy_media_entry_publish",
  `SELECT * FROM site_media_publish('home.hero', 'v1', 0, 0, '{}'::jsonb, 'a', 'b', 'user:x')`, [], /permission denied/);
await expectFail("IC-12 舊業務入口 site_media_takedown：撤下入口角色已無 EXECUTE", "yy_media_entry_takedown",
  `SELECT * FROM site_media_takedown('home.hero', 0, 'a', 'user:x', 'r')`, [], /permission denied/);
await expectFail("IC-13 內部前段 site_media_entry_v7_begin：入口角色不可直接呼叫", "yy_media_entry_publish",
  `SELECT * FROM site_media_entry_v7_begin('publish', 'k', 'x', '{}'::jsonb, 's', '{}'::jsonb)`, [], /permission denied/);
await expectFail("IC-14 identity.entry_token_check_v1：入口角色不可直接呼叫", "yy_media_entry_publish",
  `SELECT * FROM identity.entry_token_check_v1('k', 'x', '{}'::jsonb, 'publish', 'a', 't', '{}'::jsonb)`, [], /permission denied/);
await expectFail("IC-15 yy_app 不可呼叫 v7 發布入口", "yy_app", pub, [claims], /permission denied/);
await expectFail("IC-16 撤下入口角色不可呼叫 v7 發布入口", "yy_media_entry_takedown", pub, [claims], /permission denied/);
await expectFail("IC-17 發布入口角色不可呼叫 v7 撤下入口", "yy_media_entry_publish",
  `SELECT * FROM site_media_entry_v7_takedown('k', 'x', $1::jsonb, 'home.hero', 0, 'r')`, [claims], /permission denied/);
await expectFail("IC-18 入口角色不可直接讀 site_media_entry_executions", "yy_media_entry_publish",
  `SELECT * FROM site_media_entry_executions`, [], /permission denied/);

// ── 早期拒絕（交易整筆回滾、jti 未消耗）──
await expectFail("IC-21 未設 statement_timeout → H02 txn_guard 拒絕", "yy_media_entry_publish", pub, [claims], /statement_timeout/);
await db.exec(`SET statement_timeout = '5s'`); // 部署設定同 yy_identity_svc（有界等待）
await expectFail("IC-20 無合法簽發紀錄的 jti → P0403 not_issued", "yy_media_entry_publish", pub, [claims], /not_issued/);
await expectFail("IC-22 環境不符 → P0403", "yy_media_entry_publish", pub, [claims.replace('"env":"ci"', '"env":"prod"')], /environment|P0403/);
await expectFail("IC-23 takedown 理由超過 250 字 → P0422（H02 params 1000 位元組上限）", "yy_media_entry_takedown",
  `SELECT * FROM site_media_entry_v7_takedown('k', 'x', $1::jsonb, 'home.hero', 0, repeat('理', 251))`, [claims], /250|P0422/);
{
  const r = await as("yy_media_entry_publish", `SELECT * FROM site_media_entry_status($1)`, ["0123456789abcdef0123456789abcdef"]);
  if (r.rows.length === 1 && r.rows[0].state === "not_consumed") ok("IC-30 回應遺失查詢：失敗交易未消耗 jti（not_consumed）");
  else bad("IC-30 回應遺失查詢", JSON.stringify(r.rows));
  await db.exec("RESET ROLE; RESET SESSION AUTHORIZATION;");
  await db.exec("RESET ROLE; SET SESSION AUTHORIZATION postgres;"); // PGlite：RESET SESSION AUTHORIZATION 在此未回到 postgres（工具怪癖），改明確切回
  const who = (await db.query("SELECT current_user AS u, session_user AS s")).rows[0];
  console.log(`（統計查詢身分：${who.u}/${who.s}）`);
  const u = await db.query(`SELECT count(*)::int AS n FROM site_media_entry_token_uses`).catch((e) => ({ rows: [{ n: "ERR " + e.message }] }));
  if (u.rows[0].n === 0) ok("IC-31 所有失敗呼叫零副作用（token_uses 0 列）"); else bad("IC-31 零副作用", `token_uses=${u.rows[0].n}`);
}
print();
process.exit(results.some((r) => r[0] === "FAIL") ? 1 : 0);
