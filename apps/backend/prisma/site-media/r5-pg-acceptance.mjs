// WO-HERO-SLOT-01 · G2-R5 R5-C／R5-D：SQL r5 候選（發布／撤下權限分離）真 PostgreSQL 驗收。
//
// 只在 CI 拋棄式 service container 執行；必須在 r4-check.mjs 之後（它建立叢集層級角色 yy_owner／yy_media_publisher／yy_app）。
// 用法：R4_DATABASE_URL=postgresql://<admin>@localhost:5432/yy_r4ci node apps/backend/prisma/site-media/r5-pg-acceptance.mjs
//
// - 另建拋棄式資料庫 yy_r5ci 安裝 r4.sql＋r5.sql；r4 驗收用的 yy_r4ci 不受影響（r4 保留為歷史基準）。
// - 每個角色用「自己的登入憑證」開獨立連線驗權限：yy_app、yy_media_entry_publish、yy_media_entry_takedown。
//   不以 owner／管理帳號模擬權限結果。管理連線只做安裝、建立測試鑰匙與觀察鎖等待；
//   鑰匙撤銷由 yy_owner 執行（yy_owner 依設計為 NOLOGIN，只能經管理連線 SET ROLE）。
// - 交易語意回歸：雙向撤銷競態以發布角色連線重跑；另驗證 REPEATABLE READ／SERIALIZABLE／
//   SET SESSION CHARACTERISTICS 覆寫下，入口一律拒絕（不依賴角色預設隔離等級）。
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(join(here, "../../package.json"));
const R4_DB = "yy_r4ci";
const R5_DB = "yy_r5ci";
// 只存在於拋棄式容器的一次性密碼
const PW = { yy_app: "r4ci-app-throwaway", yy_media_entry_publish: "r5ci-publish-throwaway", yy_media_entry_takedown: "r5ci-takedown-throwaway" };

const adminUrl = process.env.R4_DATABASE_URL;
if (!adminUrl) {
  console.error("需要 R4_DATABASE_URL（只在 CI 拋棄式 PostgreSQL 執行）");
  process.exit(2);
}
const base = new URL(adminUrl);
if (!["localhost", "127.0.0.1"].includes(base.hostname) || decodeURIComponent(base.pathname) !== "/" + R4_DB) {
  console.error(`R4_DATABASE_URL 只允許本機拋棄式測試資料庫（host=localhost、資料庫名＝${R4_DB}）`);
  process.exit(2);
}
const urlFor = (db, user, password) => {
  const x = new URL(adminUrl);
  x.pathname = "/" + db;
  if (user) {
    x.username = user;
    x.password = password;
  }
  return x.toString();
};

const { default: pg } = await import(require.resolve("pg"));
const results = [];
const check = (cond, n, why) => results.push([cond ? "PASS" : "FAIL", n + (!cond && why ? `：${why}` : "")]);
const clients = [];
async function connect(url) {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  clients.push(c);
  return c;
}
const errOf = async (p) => p.then(() => null, (e) => e);
const codeOf = (e) => (e ? `${e.code ?? ""} ${e.message}` : "OK");
const denied = (e) => e?.code === "42501";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function print() {
  for (const [s, n] of results) console.log(`${s} ${n}`);
  const fail = results.filter(([s]) => s === "FAIL").length;
  console.log(`\nr5 驗收：${results.length - fail}/${results.length} 通過`);
  return fail;
}

// ── 0. 安裝（管理連線）─────────────────────────────────────────────────────────
const root = await connect(adminUrl);
const v = (await root.query("SHOW server_version")).rows[0].server_version;
console.log(`真 PostgreSQL ${v}`);
for (const r of ["yy_owner", "yy_media_publisher", "yy_app"]) {
  if (!(await root.query(`SELECT 1 FROM pg_roles WHERE rolname=$1`, [r])).rowCount) {
    console.error(`缺角色 ${r}：請先執行 r4-check.mjs`);
    process.exit(1);
  }
}
await root.query(`DROP DATABASE IF EXISTS ${R5_DB}`);
await root.query(`CREATE DATABASE ${R5_DB}`);
for (const r of ["yy_media_entry_publish", "yy_media_entry_takedown"]) {
  if (!(await root.query(`SELECT 1 FROM pg_roles WHERE rolname=$1`, [r])).rowCount) {
    await root.query(`CREATE ROLE ${r} LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`);
  }
  await root.query(`ALTER ROLE ${r} PASSWORD '${PW[r]}'`);
  await root.query(`ALTER ROLE ${r} SET TimeZone = 'UTC'`);
  await root.query(`ALTER ROLE ${r} SET default_transaction_isolation = 'read committed'`);
}
await root.query(`ALTER ROLE yy_app PASSWORD '${PW.yy_app}'`);
await root.query(`ALTER ROLE yy_app SET TimeZone = 'UTC'`);

const admin = await connect(urlFor(R5_DB));
await admin.query(`SET TimeZone = 'UTC'`);
await admin.query(`GRANT CREATE, USAGE ON SCHEMA public TO yy_owner`);
await admin.query(`GRANT CREATE ON SCHEMA public TO yy_media_publisher`);
try {
  await admin.query("SET ROLE yy_owner");
  await admin.query(readFileSync(join(here, "r4.sql"), "utf8"));
  check(true, "R5-00 r4.sql（歷史基準，未修改）以 yy_owner 安裝");
  await admin.query(readFileSync(join(here, "r5.sql"), "utf8"));
  check(true, "R5-00 r5.sql 以 yy_owner 安裝，安裝時自我檢查通過");
} catch (e) {
  check(false, "R5-00 安裝", e.message);
  print();
  process.exit(1);
} finally {
  await admin.query("RESET ROLE");
  await admin.query(`REVOKE CREATE ON SCHEMA public FROM yy_media_publisher`);
}
await admin.query(`SET ROLE yy_owner`);
await admin.query(`INSERT INTO "site_media_settings"(environment) VALUES ('ci-r5')`);
for (const k of ["key-r5", "key-r5-c1", "key-r5-c2"]) {
  await admin.query(`INSERT INTO "site_media_approval_keys"("keyId","publicKey","activatedAt") VALUES ($1,'MCowBQYDK2VwAyEA',(now() AT TIME ZONE 'UTC') - interval '1 hour')`, [k]);
}
await admin.query(`RESET ROLE`);

const app = await connect(urlFor(R5_DB, "yy_app", PW.yy_app));
const pub = await connect(urlFor(R5_DB, "yy_media_entry_publish", PW.yy_media_entry_publish));
const tdn = await connect(urlFor(R5_DB, "yy_media_entry_takedown", PW.yy_media_entry_takedown));

try {
// ── 1. 角色屬性、成員關係、連線身分 ───────────────────────────────────────────
for (const [c, name] of [[app, "yy_app"], [pub, "yy_media_entry_publish"], [tdn, "yy_media_entry_takedown"]]) {
  const r = (await c.query(`SELECT current_user u, session_user s, current_setting('TimeZone') tz, current_setting('default_transaction_isolation') iso`)).rows[0];
  check(r.u === name && r.s === name, `R5-01 ${name} 以自己的登入憑證連線（current_user＝session_user＝${name}）`, `${r.s}/${r.u}`);
  check(r.tz === "UTC", `R5-01 ${name} 時區 UTC`, r.tz);
  if (name !== "yy_app") check(r.iso === "read committed", `R5-01 ${name} 預設隔離等級 READ COMMITTED`, r.iso);
}
{
  const attrs = (await admin.query(
    `SELECT rolname, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb, rolinherit, rolcanlogin FROM pg_roles WHERE rolname IN ('yy_media_entry_publish','yy_media_entry_takedown')`,
  )).rows;
  check(
    attrs.length === 2 && attrs.every((a) => !a.rolsuper && !a.rolbypassrls && !a.rolcreaterole && !a.rolcreatedb && !a.rolinherit && a.rolcanlogin),
    "R5-02 兩入口角色：可登入、非 superuser、無 BYPASSRLS／CREATEROLE／CREATEDB、NOINHERIT",
    JSON.stringify(attrs),
  );
  const roles = ["yy_owner", "yy_media_publisher", "yy_app", "yy_media_entry_publish", "yy_media_entry_takedown"];
  const bad = [];
  for (const a of roles) for (const b of roles) {
    if (a === b || (a === "yy_owner" && b === "yy_media_publisher")) continue; // 安裝用：owner 可移轉函式擁有權給 publisher（r4 既有）
    if ((await admin.query(`SELECT pg_has_role($1,$2,'MEMBER') m`, [a, b])).rows[0].m) bad.push(`${a}∈${b}`);
  }
  check(bad.length === 0, "R5-02 入口角色、yy_app、owner、publisher 之間無多餘成員關係", bad.join(", "));
}

// ── 共用資料（以 yy_app 建素材與版本；與 r4 驗收相同手法）─────────────────────────
let seq = 0;
async function prepare(slot, n) {
  await app.query(`SELECT site_media_ensure_slot($1)`, [slot]);
  const out = [];
  for (let i = 0; i < n; i++) {
    seq++;
    const id = `${slot}-a${seq}`;
    const hash = (seq.toString(16).padStart(4, "0") + "e".repeat(60)).slice(0, 64);
    await app.query(
      `INSERT INTO "media_assets"(id,"storageKey","fileHash","mimeType","byteSize",width,height,"hasAlpha","createdBy")
       VALUES ($1,$2,$3,'image/webp',100,1600,1000,true,'admin-key:request:r5')`, [id, `${id}.webp`, hash]);
    await app.query(`UPDATE "media_assets" SET provenance='verified',"provenanceRef"='WO-R5',"verifiedBy"='user:qa',"verifiedAt"=now() WHERE id=$1`, [id]);
    out.push({ id: `${slot}-v${seq}`, assetId: id, assetHash: hash, contentHash: ("c" + seq.toString(16)).padEnd(64, "0") });
  }
  return out;
}
async function insertVersion(slot, ver, rev, status) {
  await app.query(
    `INSERT INTO "site_media_versions"(id,"slotKey",revision,"assetId","assetHash","contractVersion",alt,metadata,"contentHash",status,"createdBy")
     VALUES ($1,$2,$3,$4,$5,'hero-slot/v1','鑽戒','{"cx":0.5}',$6,$7,'admin-key:request:r5')`,
    [ver.id, slot, rev, ver.assetId, ver.assetHash, ver.contentHash, status]);
}
function approval(action, slot, target, contentHash, generation, keyId = "key-r5") {
  return JSON.stringify({
    action, slotKey: slot, targetVersionId: target, contentHash, generation, environment: "ci-r5", keyId,
    nonce: "r5-" + Math.random().toString(36).slice(2).padEnd(16, "x"), approver: "gpt-director", decisionRef: "WO-HERO-R5",
    issuedAt: new Date(Date.now() - 60e3).toISOString(), expiresAt: new Date(Date.now() + 86400e3).toISOString(),
    signature: "A".repeat(86) + "==",
  });
}
let idn = 0;
const nid = (p) => `${p}-${++idn}`;
const slotRow = async (slot) => (await admin.query(`SELECT * FROM "site_media_slots" WHERE "slotKey"=$1`, [slot])).rows[0];
const publish = (c, slot, ver, s, appr) =>
  c.query(`SELECT * FROM site_media_publish($1,$2,$3,$4,$5::jsonb,$6,$7,'user:director-delegate')`,
    [slot, ver.id, s.lockVersion, s.publishGeneration, appr ?? approval("publish", slot, ver.id, ver.contentHash, s.publishGeneration), nid("ap"), nid("au")]);
const rollback = (c, slot, src, s, appr) =>
  c.query(`SELECT * FROM site_media_rollback($1,$2,$3,$4,$5::jsonb,$6,$7,$8,'user:director-delegate')`,
    [slot, src.id, s.lockVersion, s.publishGeneration, appr ?? approval("rollback", slot, src.id, src.contentHash, s.publishGeneration), nid("ap"), nid("cp"), nid("au")]);
const takedown = (c, slot, s) =>
  c.query(`SELECT * FROM site_media_takedown($1,$2,$3,'user:director-delegate','錯圖緊急撤下')`, [slot, s.lockVersion, nid("au")]);
const nonceCount = async (appr) => (await admin.query(`SELECT count(*)::int n FROM "site_media_approvals" WHERE nonce=$1`, [JSON.parse(appr).nonce])).rows[0].n;

// ── 2. 權限矩陣（各角色自己的連線）──────────────────────────────────────────────
const slot = "r5.matrix";
const [m1, m2] = await prepare(slot, 2);
await insertVersion(slot, m1, 1, "submitted");
{
  const s = await slotRow(slot);
  for (const [name, call] of [
    ["publish", () => publish(app, slot, m1, s)],
    ["rollback", () => rollback(app, slot, m1, s)],
    ["takedown", () => takedown(app, slot, s)],
  ]) {
    const e = await errOf(call());
    check(denied(e), `R5-10 yy_app 不能呼叫 ${name} 入口（permission denied）`, codeOf(e));
  }
  check((await errOf(app.query(`SELECT site_media_ensure_slot('r5.other')`))) === null, "R5-10 yy_app 仍可 ensure_slot");
  check((await errOf(app.query(`SELECT * FROM site_media_read_published($1)`, [slot]))) === null, "R5-10 yy_app 仍可 read_published");
  const e = await errOf(takedown(pub, slot, s));
  check(denied(e), "R5-13 發布角色不能撤下（permission denied）", codeOf(e));
}
{
  const s = await slotRow(slot);
  const e = await errOf(publish(pub, slot, m1, s));
  check(e === null, "R5-11 發布角色以自己的連線發布成功", codeOf(e));
  const after = await slotRow(slot);
  check(after.publishedVersionId === m1.id && after.publishGeneration === s.publishGeneration + 1, "R5-11 發布後指標與世代正確");
}
{
  await insertVersion(slot, m2, 2, "submitted");
  let s = await slotRow(slot);
  const e1 = await errOf(publish(pub, slot, m2, s));
  check(e1 === null, "R5-12 發布角色發布第二版", codeOf(e1));
  s = await slotRow(slot);
  for (const [name, call] of [["publish", () => publish(tdn, slot, m2, s)], ["rollback", () => rollback(tdn, slot, m1, s)]]) {
    const e = await errOf(call());
    check(denied(e), `R5-15 撤下角色不能呼叫 ${name}（permission denied）`, codeOf(e));
  }
  const e2 = await errOf(rollback(pub, slot, m1, s));
  check(e2 === null, "R5-12 發布角色回退到第一版成功", codeOf(e2));
  s = await slotRow(slot);
  const e3 = await errOf(takedown(tdn, slot, s));
  check(e3 === null, "R5-14 撤下角色以自己的連線撤下成功", codeOf(e3));
  const fin = await slotRow(slot);
  check(fin.publishedVersionId === null && fin.publishGeneration === s.publishGeneration + 1, "R5-14 撤下後無發布版本、世代推進");
}
for (const [c, name] of [[pub, "發布角色"], [tdn, "撤下角色"]]) {
  const probes = [
    ["鑰匙撤銷入口", `SELECT site_media_set_key_status('key-r5','revoke')`],
    ["核定檢查內部函式", `SELECT site_media_check_approval('{}'::jsonb,'publish','x','x','x',0)`],
    ["ensure_slot", `SELECT site_media_ensure_slot('r5.x')`],
    ["改公鑰表", `UPDATE "site_media_approval_keys" SET "revokedAt"=NULL`],
    ["新增公鑰", `INSERT INTO "site_media_approval_keys"("keyId","publicKey","activatedAt") VALUES ('evil','x',now())`],
    ["直接改版位", `UPDATE "site_media_slots" SET "publishedVersionId"=NULL`],
    ["直接新增版本", `INSERT INTO "site_media_versions"(id) VALUES ('evil')`],
    ["寫核定紀錄", `INSERT INTO "site_media_approvals"(id) VALUES ('evil')`],
    ["讀公鑰表", `SELECT * FROM "site_media_approval_keys"`],
  ];
  for (const [what, sql] of probes) {
    const e = await errOf(c.query(sql));
    check(denied(e), `R5-16 ${name}不能${what}`, codeOf(e));
  }
  for (const target of ["yy_media_publisher", "yy_owner", "yy_app", name === "發布角色" ? "yy_media_entry_takedown" : "yy_media_entry_publish"]) {
    const e = await errOf(c.query(`SET ROLE ${target}`));
    check(e !== null, `R5-16 ${name}不能 SET ROLE ${target}`, codeOf(e));
  }
}
{
  const e = await errOf(tdn.query(`SELECT * FROM "site_media_settings"`));
  check(denied(e), "R5-17 撤下角色讀不到環境設定（最小權限）", codeOf(e));
  for (const target of ["yy_media_entry_publish", "yy_media_entry_takedown"]) {
    const e2 = await errOf(app.query(`SET ROLE ${target}`));
    check(e2 !== null, `R5-18 yy_app 不能 SET ROLE ${target}`, codeOf(e2));
  }
}

// ── 3. 撤銷交易語意回歸（以發布角色連線）────────────────────────────────────────
async function waitsOnLock(pid) {
  for (let i = 0; i < 60; i++) {
    await sleep(100);
    const w = await admin.query(`SELECT wait_event_type FROM pg_stat_activity WHERE pid=$1`, [pid]);
    if (w.rows[0]?.wait_event_type === "Lock") return true;
  }
  return false;
}
const owner = await connect(urlFor(R5_DB));
await owner.query(`SET ROLE yy_owner`);
{
  // (c1) 撤銷交易先持鑰匙鎖 → 發布等待 → 撤銷提交 → 發布 P0403，世代不動、nonce 未消耗
  const s1 = "r5.c1";
  const [x] = await prepare(s1, 1);
  await insertVersion(s1, x, 1, "submitted");
  const s = await slotRow(s1);
  const appr = approval("publish", s1, x.id, x.contentHash, s.publishGeneration, "key-r5-c1");
  await owner.query("BEGIN");
  await owner.query(`SELECT site_media_set_key_status('key-r5-c1','revoke')`);
  const pubPid = (await pub.query(`SELECT pg_backend_pid() p`)).rows[0].p;
  const pending = errOf(publish(pub, s1, x, s, appr));
  check(await waitsOnLock(pubPid), "R5-20 撤銷未提交時，發布角色的發布在鑰匙鎖上真實等待");
  await owner.query("COMMIT");
  const e = await pending;
  check(e?.code === "P0403", "R5-20 撤銷提交後，等待中的發布被拒（P0403）", codeOf(e));
  const after = await slotRow(s1);
  check(after.publishGeneration === s.publishGeneration && after.publishedVersionId === null, "R5-20 世代未推進、未發布");
  check((await nonceCount(appr)) === 0, "R5-20 核定 nonce 未被消耗");
}
{
  // (c2) 發布交易先持共享鎖未提交 → 撤銷等待 → 發布提交 → 撤銷完成 → 公開讀取回報 keyRevoked
  const s2 = "r5.c2";
  const [x] = await prepare(s2, 1);
  await insertVersion(s2, x, 1, "submitted");
  const s = await slotRow(s2);
  await pub.query("BEGIN");
  const e0 = await errOf(publish(pub, s2, x, s, approval("publish", s2, x.id, x.contentHash, s.publishGeneration, "key-r5-c2")));
  check(e0 === null, "R5-21 發布交易（未提交）取得共享鑰匙鎖", codeOf(e0));
  const ownerPid = (await owner.query(`SELECT pg_backend_pid() p`)).rows[0].p;
  const revoking = errOf(owner.query(`SELECT site_media_set_key_status('key-r5-c2','revoke')`));
  check(await waitsOnLock(ownerPid), "R5-21 撤銷在發布交易提交前真實等待");
  await pub.query("COMMIT");
  const e1 = await revoking;
  check(e1 === null, "R5-21 發布提交後撤銷完成", codeOf(e1));
  const rp = (await app.query(`SELECT "versionId","keyRevoked" FROM site_media_read_published($1)`, [s2])).rows[0];
  check(rp?.versionId === x.id && rp?.keyRevoked === true, "R5-21 公開讀取回報 keyRevoked=true（失去公開展示資格）", JSON.stringify(rp));
}
{
  // (c3) 撤銷後新核定一律拒絕（READ COMMITTED）
  const s3 = "r5.c3";
  const [x] = await prepare(s3, 1);
  await insertVersion(s3, x, 1, "submitted");
  const s = await slotRow(s3);
  const e = await errOf(publish(pub, s3, x, s, approval("publish", s3, x.id, x.contentHash, s.publishGeneration, "key-r5-c1")));
  check(e?.code === "P0403", "R5-22 已撤銷鑰匙的新核定被拒（P0403）", codeOf(e));
}

// ── 4. 實際交易隔離等級：不依賴角色預設 ───────────────────────────────────────
{
  const s4 = "r5.iso";
  const [x, y] = await prepare(s4, 2);
  await insertVersion(s4, x, 1, "submitted");
  const s = await slotRow(s4);
  for (const level of ["REPEATABLE READ", "SERIALIZABLE"]) {
    const appr = approval("publish", s4, x.id, x.contentHash, s.publishGeneration);
    await pub.query(`BEGIN ISOLATION LEVEL ${level}`);
    await pub.query(`SELECT 1`); // 先取快照（攻擊情境：快照早於撤銷提交）
    const e = await errOf(publish(pub, s4, x, s, appr));
    await pub.query("ROLLBACK");
    check(e?.code === "P0403" && /READ COMMITTED/.test(e.message), `R5-23 ${level} 交易中發布被拒（P0403，要求 READ COMMITTED）`, codeOf(e));
    check((await nonceCount(appr)) === 0, `R5-23 ${level} 被拒時 nonce 未消耗`);
  }
  await pub.query(`SET SESSION CHARACTERISTICS AS TRANSACTION ISOLATION LEVEL REPEATABLE READ`);
  const e2 = await errOf(publish(pub, s4, x, s));
  check(e2?.code === "P0403", "R5-24 以 SET SESSION CHARACTERISTICS 覆寫角色預設後，發布仍被拒", codeOf(e2));
  await pub.query(`SET SESSION CHARACTERISTICS AS TRANSACTION ISOLATION LEVEL READ COMMITTED`);
  // 回退同樣受守門：先合法發布 x，再發布 y，於 RR 下回退到 x 應被拒
  check((await errOf(publish(pub, s4, x, await slotRow(s4)))) === null, "R5-25 前置：READ COMMITTED 下正常發布");
  await insertVersion(s4, y, 2, "submitted");
  check((await errOf(publish(pub, s4, y, await slotRow(s4)))) === null, "R5-25 前置：發布第二版");
  const sr = await slotRow(s4);
  await pub.query(`BEGIN ISOLATION LEVEL REPEATABLE READ`);
  const e3 = await errOf(rollback(pub, s4, x, sr));
  await pub.query("ROLLBACK");
  check(e3?.code === "P0403", "R5-25 REPEATABLE READ 交易中回退被拒（P0403）", codeOf(e3));
  const e4 = await errOf(rollback(pub, s4, x, sr));
  check(e4 === null, "R5-25 READ COMMITTED 下回退成功（守門不誤擋）", codeOf(e4));
}

// ── 5. 發布角色的暫存表遮蔽攻擊（search_path 已把 pg_temp 放最後）──────────────────
{
  const s5 = "r5.temp";
  const [x] = await prepare(s5, 1);
  await insertVersion(s5, x, 1, "submitted");
  const s = await slotRow(s5);
  await pub.query("BEGIN");
  const e = await errOf((async () => {
    await pub.query(`CREATE TEMP TABLE "site_media_approval_keys"("keyId" text, "publicKey" text, "activatedAt" timestamp(3), "retiredAt" timestamp(3), "revokedAt" timestamp(3)) ON COMMIT DROP`);
    await pub.query(`INSERT INTO pg_temp."site_media_approval_keys" VALUES ('forged','x',now() - interval '1 day',NULL,NULL)`);
    await pub.query(`GRANT ALL ON pg_temp."site_media_approval_keys" TO PUBLIC`);
    await publish(pub, s5, x, s, approval("publish", s5, x.id, x.contentHash, s.publishGeneration, "forged"));
  })());
  await pub.query("ROLLBACK");
  check(e?.code === "P0403", "R5-30 發布角色以暫存表偽造公鑰，入口仍讀正式表而拒絕", codeOf(e));
}

} catch (e) {
  check(false, "R5-99 未預期例外（後續項目未執行）", codeOf(e));
}
for (const c of clients.reverse()) await c.end().catch(() => undefined);
const root2 = new pg.Client({ connectionString: adminUrl });
await root2.connect();
await root2.query(`DROP DATABASE IF EXISTS ${R5_DB} WITH (FORCE)`).catch(() => undefined);
await root2.end();
process.exit(print() ? 1 : 0);
