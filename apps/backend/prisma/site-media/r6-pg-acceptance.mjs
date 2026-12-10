// WO-HERO-SLOT-01 · G2-R6-ENTRY：SQL r6 候選（發布服務唯讀契約＋服務權杖一次性消耗）真 PostgreSQL 驗收。
//
// 只在 CI 拋棄式 service container 執行；必須在 r4-check.mjs 之後（它建立叢集層級角色）。
// 用法：R4_DATABASE_URL=postgresql://<admin>@localhost:5432/yy_r4ci node apps/backend/prisma/site-media/r6-pg-acceptance.mjs
//
// - 另建拋棄式資料庫 yy_r6ci，依序安裝 r4.sql（歷史基準）→ r5.sql（候選）→ r6.sql；r4、r5 不修改。
// - 每個角色用自己的登入憑證開獨立連線驗權限；管理連線只做安裝、建鑰匙與觀察。
// - 驗：函式屬性與權限矩陣、公鑰介面欄位與時間、發布候選、回退歷史證據、唯讀、暫存表劫持、
//   權杖重放（跨連線／併發／入口失敗回滾）、權杖欄位負例、權杖紀錄不可改寫。
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(join(here, "../../package.json"));
const R4_DB = "yy_r4ci";
const R6_DB = "yy_r6ci";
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
  console.log(`\nr6 驗收：${results.length - fail}/${results.length} 通過`);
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
await root.query(`DROP DATABASE IF EXISTS ${R6_DB}`);
await root.query(`CREATE DATABASE ${R6_DB}`);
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

const admin = await connect(urlFor(R6_DB));
await admin.query(`SET TimeZone = 'UTC'`);
await admin.query(`GRANT CREATE, USAGE ON SCHEMA public TO yy_owner`);
await admin.query(`GRANT CREATE ON SCHEMA public TO yy_media_publisher`);
try {
  await admin.query("SET ROLE yy_owner");
  await admin.query(readFileSync(join(here, "r4.sql"), "utf8"));
  check(true, "R6-00 r4.sql（歷史基準，未修改）以 yy_owner 安裝");
  await admin.query(readFileSync(join(here, "r5.sql"), "utf8"));
  check(true, "R6-00 r5.sql（候選，未修改）以 yy_owner 安裝");
  await admin.query(readFileSync(join(here, "r6.sql"), "utf8"));
  check(true, "R6-00 r6.sql 以 yy_owner 安裝，安裝時自我檢查通過");
} catch (e) {
  check(false, "R6-00 安裝", e.message);
  print();
  process.exit(1);
} finally {
  await admin.query("RESET ROLE");
  await admin.query(`REVOKE CREATE ON SCHEMA public FROM yy_media_publisher`);
}
await admin.query(`SET ROLE yy_owner`);
await admin.query(`INSERT INTO "site_media_settings"(environment) VALUES ('ci-r6')`);
for (const k of ["key-r6", "key-r6-old"]) {
  await admin.query(`INSERT INTO "site_media_approval_keys"("keyId","publicKey","activatedAt") VALUES ($1,'MCowBQYDK2VwAyEA',(now() AT TIME ZONE 'UTC') - interval '1 hour')`, [k]);
}
await admin.query(`RESET ROLE`);

const app = await connect(urlFor(R6_DB, "yy_app", PW.yy_app));
const pub = await connect(urlFor(R6_DB, "yy_media_entry_publish", PW.yy_media_entry_publish));
const tdn = await connect(urlFor(R6_DB, "yy_media_entry_takedown", PW.yy_media_entry_takedown));
const owner = await connect(urlFor(R6_DB));
await owner.query(`SET ROLE yy_owner`);

try {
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
       VALUES ($1,$2,$3,'image/webp',100,1600,1000,true,'admin-key:request:r6')`, [id, `${id}.webp`, hash]);
    await app.query(`UPDATE "media_assets" SET provenance='verified',"provenanceRef"='WO-R6',"verifiedBy"='user:qa',"verifiedAt"=now() WHERE id=$1`, [id]);
    out.push({ id: `${slot}-v${seq}`, assetId: id, assetHash: hash, contentHash: ("c" + seq.toString(16)).padEnd(64, "0") });
  }
  return out;
}
async function insertVersion(slot, ver, rev, status) {
  await app.query(
    `INSERT INTO "site_media_versions"(id,"slotKey",revision,"assetId","assetHash","contractVersion",alt,metadata,"contentHash",status,"createdBy")
     VALUES ($1,$2,$3,$4,$5,'hero-slot/v1','鑽戒','{"cx":0.5}',$6,$7,'admin-key:request:r6')`,
    [ver.id, slot, rev, ver.assetId, ver.assetHash, ver.contentHash, status]);
}
function approval(action, slot, target, contentHash, generation, keyId = "key-r6") {
  return JSON.stringify({
    action, slotKey: slot, targetVersionId: target, contentHash, generation, environment: "ci-r6", keyId,
    nonce: "r6-" + Math.random().toString(36).slice(2).padEnd(16, "x"), approver: "gpt-director", decisionRef: "WO-HERO-R6",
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

const fnSig = {
  keys: "site_media_read_approval_keys(text[])",
  cand: "site_media_read_publish_candidate(text,text)",
  evid: "site_media_read_rollback_evidence(text,text)",
  tok: "site_media_consume_entry_token(jsonb)",
};
const cols = async (c, sql, params) => (await c.query(sql, params)).fields.map((f) => f.name);
const sha = (s) => createHash("sha256").update(s).digest("hex");
let tokn = 0;
function token(op, over = {}) {
  const pubSide = op !== "takedown";
  return JSON.stringify({
    jti: `r6tok-${Date.now().toString(36)}-${++tokn}`.padEnd(16, "x"),
    issuer: "h02-identity", audience: pubSide ? "media-publish-service" : "media-takedown-service",
    operation: op, environment: "ci-r6", sessionHash: sha("session-" + tokn), requestDigest: sha("request-" + tokn),
    subject: "user:director-delegate", expiresAt: new Date(Date.now() + 60e3).toISOString(), ...over,
  });
}
const consume = (c, t) => c.query(`SELECT site_media_consume_entry_token($1::jsonb)`, [t]);

// ── 1. 函式屬性與權限矩陣（各角色自己的連線）──────────────────────────────────────
{
  const rows = (await admin.query(
    `SELECT p.oid::regprocedure::text sig, p.prosecdef, p.provolatile, pg_get_userbyid(p.proowner) owner, p.proconfig
       FROM pg_proc p WHERE p.oid = ANY($1::regprocedure[])`, [Object.values(fnSig)])).rows;
  check(rows.length === 4, "R6-01 四個 r6 函式皆已安裝", String(rows.length));
  for (const r of rows) {
    check(r.prosecdef && r.owner === "yy_media_publisher", `R6-01 ${r.sig} 為 SECURITY DEFINER、擁有者 yy_media_publisher`, `${r.prosecdef}/${r.owner}`);
    check((r.proconfig ?? []).includes("search_path=pg_catalog, public, pg_temp"), `R6-01 ${r.sig} 固定 search_path（pg_temp 最後）`, JSON.stringify(r.proconfig));
    if (!r.sig.startsWith("site_media_consume")) check(r.provolatile === "s", `R6-01 ${r.sig} 為 STABLE（唯讀）`, r.provolatile);
  }
  const pub0 = (await admin.query(
    `SELECT count(*)::int n FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x
      WHERE p.oid = ANY($1::regprocedure[]) AND x.grantee = 0`, [Object.values(fnSig)])).rows[0].n;
  check(pub0 === 0, "R6-02 PUBLIC 對 r6 函式沒有 EXECUTE", String(pub0));
}
const probeSql = {
  keys: [`SELECT * FROM site_media_read_approval_keys()`, []],
  cand: [`SELECT * FROM site_media_read_publish_candidate('r6.none','none')`, []],
  evid: [`SELECT * FROM site_media_read_rollback_evidence('r6.none','none')`, []],
};
for (const [k, [sql]] of Object.entries(probeSql)) {
  check((await errOf(pub.query(sql))) === null, `R6-02 發布角色可呼叫 ${fnSig[k]}`);
  for (const [c, name] of [[app, "yy_app"], [tdn, "撤下角色"]]) {
    const e = await errOf(c.query(sql));
    check(denied(e), `R6-02 ${name}不能呼叫 ${fnSig[k]}（permission denied）`, codeOf(e));
  }
}
{
  const e = await errOf(consume(app, token("publish")));
  check(denied(e), "R6-02 yy_app 不能消耗服務權杖（permission denied）", codeOf(e));
}
for (const [c, name] of [[pub, "發布角色"], [tdn, "撤下角色"]]) {
  for (const t of ["site_media_approval_keys", "site_media_approvals", "media_assets", "site_media_audit", "site_media_entry_token_uses"]) {
    const e = await errOf(c.query(`SELECT 1 FROM "${t}" LIMIT 1`));
    check(denied(e), `R6-03 ${name}仍不能直接讀 ${t}（不為新服務重新開放內部表）`, codeOf(e));
  }
  const e = await errOf(c.query(`INSERT INTO "site_media_entry_token_uses"(jti) VALUES ('evil-evil-evil-evil')`));
  check(denied(e), `R6-03 ${name}不能直接寫權杖表`, codeOf(e));
}
{
  const e = await errOf(app.query(`SELECT 1 FROM "site_media_entry_token_uses" LIMIT 1`));
  check(denied(e), "R6-03 yy_app 不能讀權杖表", codeOf(e));
}

// ── 2. 公鑰唯讀介面：欄位、時間、狀態變化 ─────────────────────────────────────────
{
  const names = await cols(pub, `SELECT * FROM site_media_read_approval_keys()`);
  check(JSON.stringify(names) === JSON.stringify(["keyId", "algorithm", "publicKey", "activatedAt", "retiredAt", "revokedAt"]),
    "R6-10 公鑰介面欄位＝keyId／algorithm／publicKey／activatedAt／retiredAt／revokedAt", names.join(","));
  const truth = (await admin.query(`SELECT "keyId","activatedAt" FROM "site_media_approval_keys" ORDER BY "keyId"`)).rows;
  const got = (await pub.query(`SELECT * FROM site_media_read_approval_keys()`)).rows;
  check(got.length === truth.length && got.every((r, i) => r.keyId === truth[i].keyId), "R6-10 回傳全部鑰匙（含狀態），排序固定", `${got.length}/${truth.length}`);
  // 管理連線時區為 UTC，表內 timestamp(3) 即 UTC；介面回 timestamptz，絕對時間必須相同
  check(got.every((r, i) => r.activatedAt.getTime() === truth[i].activatedAt.getTime()), "R6-11 activatedAt 為正確的絕對時間（UTC）");
  await pub.query(`SET TimeZone = 'Asia/Taipei'`);
  const tz = (await pub.query(`SELECT "activatedAt" FROM site_media_read_approval_keys(ARRAY['key-r6'])`)).rows[0];
  await pub.query(`SET TimeZone = 'UTC'`);
  check(tz?.activatedAt.getTime() === truth.find((t) => t.keyId === "key-r6").activatedAt.getTime(), "R6-11 呼叫端改時區不影響絕對時間");
  const one = (await pub.query(`SELECT "keyId" FROM site_media_read_approval_keys(ARRAY['key-r6-old','nope'])`)).rows;
  check(one.length === 1 && one[0].keyId === "key-r6-old", "R6-12 以 keyId 篩選，未知鑰匙不回列", JSON.stringify(one));
}

// ── 3. 發布候選：只回唯一 submitted 候選，素材事實與真值一致 ─────────────────────────
const slotA = "r6.pub";
const [a1, a2, a3, a4] = await prepare(slotA, 4);
await insertVersion(slotA, a1, 1, "submitted");
{
  const r = (await pub.query(`SELECT * FROM site_media_read_publish_candidate($1,$2)`, [slotA, a1.id])).rows;
  const t = (await admin.query(`SELECT "storageKey","fileHash","byteSize" FROM "media_assets" WHERE id=$1`, [a1.assetId])).rows[0];
  const s = await slotRow(slotA);
  check(r.length === 1 && r[0].storageKey === t.storageKey && r[0].fileHash === t.fileHash && r[0].assetHash === a1.assetHash
    && r[0].contentHash === a1.contentHash && r[0].provenance === "verified" && r[0].byteSize === t.byteSize,
    "R6-20 候選回傳素材私有位置、檔案雜湊、版本雜湊、provenance（與真值一致）", JSON.stringify(r[0]));
  check(r[0]?.lockVersion === s.lockVersion && r[0]?.publishGeneration === s.publishGeneration, "R6-20 候選附帶目前鎖版本與世代");
  check((await pub.query(`SELECT 1 FROM site_media_read_publish_candidate($1,$2)`, ["r6.other", a1.id])).rowCount === 0, "R6-21 其他版位查同一版本 → 0 列");
  check((await pub.query(`SELECT 1 FROM site_media_read_publish_candidate($1,$2)`, [slotA, "nope"])).rowCount === 0, "R6-21 不存在的版本 → 0 列");
  // 服務流程：讀候選 → 消耗權杖 → 發布，同一交易
  await pub.query("BEGIN");
  const e = await errOf((async () => {
    await consume(pub, token("publish"));
    await publish(pub, slotA, a1, { lockVersion: r[0].lockVersion, publishGeneration: r[0].publishGeneration });
  })());
  await pub.query(e ? "ROLLBACK" : "COMMIT");
  check(e === null, "R6-22 同一交易：讀候選 → 消耗權杖 → 發布成功", codeOf(e));
  check((await pub.query(`SELECT 1 FROM site_media_read_publish_candidate($1,$2)`, [slotA, a1.id])).rowCount === 0, "R6-21 已發布的版本不再是候選 → 0 列");
}

// ── 4. 回退歷史證據 ───────────────────────────────────────────────────────────────
{
  await insertVersion(slotA, a2, 2, "submitted");
  const s = await slotRow(slotA);
  const pa = approval("publish", slotA, a2.id, a2.contentHash, s.publishGeneration);
  check((await errOf(publish(pub, slotA, a2, s, pa))) === null, "R6-30 前置：發布第二版（第一版轉 superseded）");
  const ev = (await pub.query(`SELECT * FROM site_media_read_rollback_evidence($1,$2)`, [slotA, a1.id])).rows;
  const truth = (await admin.query(
    `SELECT ap.nonce, ap.signature, ap."keyId" FROM "site_media_audit" au JOIN "site_media_approvals" ap ON ap.id=au."approvalId"
      WHERE au."toVersionId"=$1 AND au.action='published'`, [a1.id])).rows[0];
  check(ev.length === 1 && ev[0].eventAction === "published" && ev[0].approval.nonce === truth.nonce
    && ev[0].approval.signature === truth.signature && ev[0].approval.targetVersionId === a1.id && ev[0].approval.action === "publish",
    "R6-30 superseded 版本回傳當初發布的核定全文（nonce／簽章／目標與稽核一致）", JSON.stringify(ev[0]?.approval));
  check(ev[0]?.keyId === truth.keyId && typeof ev[0]?.publicKey === "string" && ev[0]?.keyRevokedAt === null && ev[0]?.keyRetiredAt === null,
    "R6-30 同一快照回傳簽章鑰匙與其狀態");
  check(ev[0]?.storageKey === `${a1.assetId}.webp` && ev[0]?.fileHash === a1.assetHash, "R6-30 回傳素材私有位置與雜湊（回退前重算用）");
  check((await pub.query(`SELECT 1 FROM site_media_read_rollback_evidence($1,$2)`, [slotA, a2.id])).rowCount === 0, "R6-31 目前發布中的版本不是回退來源 → 0 列");
  check((await pub.query(`SELECT 1 FROM site_media_read_rollback_evidence($1,$2)`, ["r6.other", a1.id])).rowCount === 0, "R6-31 其他版位 → 0 列");
  // 回退後，複本再被取代時，證據為 rolled_back 事件與回退核定
  const s2 = await slotRow(slotA);
  const ra = approval("rollback", slotA, a1.id, a1.contentHash, s2.publishGeneration);
  check((await errOf(rollback(pub, slotA, a1, s2, ra))) === null, "R6-32 前置：回退到第一版（建立複本）");
  const copy = (await slotRow(slotA)).publishedVersionId;
  await insertVersion(slotA, a3, 4, "submitted");
  check((await errOf(publish(pub, slotA, a3, await slotRow(slotA)))) === null, "R6-32 前置：發布第三版（複本轉 superseded）");
  const ev2 = (await pub.query(`SELECT * FROM site_media_read_rollback_evidence($1,$2)`, [slotA, copy])).rows;
  check(ev2.length === 1 && ev2[0].eventAction === "rolled_back" && ev2[0].approval.action === "rollback"
    && ev2[0].approval.targetVersionId === a1.id && ev2[0].rollbackSourceVersionId === a1.id && ev2[0].approval.nonce === JSON.parse(ra).nonce,
    "R6-32 回退複本的證據為 rolled_back 事件＋回退核定（目標＝原始來源）", JSON.stringify(ev2[0]?.approval));
  // 鑰匙退役後：歷史證據仍可取得（退役鑰匙可驗歷史），並帶 retiredAt 供服務判斷 issuedAt < retiredAt
  await owner.query(`SELECT site_media_set_key_status('key-r6','retire')`);
  const ev3 = (await pub.query(`SELECT "keyRetiredAt","keyRevokedAt","approval" FROM site_media_read_rollback_evidence($1,$2)`, [slotA, a1.id])).rows;
  check(ev3.length === 1 && ev3[0].keyRetiredAt instanceof Date && ev3[0].keyRevokedAt === null
    && new Date(ev3[0].approval.issuedAt) < ev3[0].keyRetiredAt, "R6-33 鑰匙退役後歷史證據仍在，retiredAt 晚於核定簽發時間（歷史規則可驗）");
  const kr = (await pub.query(`SELECT "retiredAt" FROM site_media_read_approval_keys(ARRAY['key-r6'])`)).rows[0];
  check(kr?.retiredAt instanceof Date, "R6-33 公鑰介面即時反映退役時間");
  await owner.query(`SELECT site_media_set_key_status('key-r6','revoke')`);
  const ev4 = (await pub.query(`SELECT "keyRevokedAt" FROM site_media_read_rollback_evidence($1,$2)`, [slotA, a1.id])).rows;
  check(ev4.length === 1 && ev4[0].keyRevokedAt instanceof Date, "R6-34 鑰匙撤銷後證據帶 revokedAt（服務必須拒絕以此證據回退）");
}

await insertVersion(slotA, a4, 5, "draft");
check((await pub.query(`SELECT 1 FROM site_media_read_publish_candidate($1,$2)`, [slotA, a4.id])).rowCount === 0, "R6-21 草稿不是候選 → 0 列");

// ── 5. 唯讀與劫持負例 ─────────────────────────────────────────────────────────────
{
  await pub.query("BEGIN READ ONLY");
  const e = await errOf((async () => {
    await pub.query(`SELECT * FROM site_media_read_approval_keys()`);
    await pub.query(`SELECT * FROM site_media_read_publish_candidate($1,$2)`, [slotA, a3.id]);
    await pub.query(`SELECT * FROM site_media_read_rollback_evidence($1,$2)`, [slotA, a1.id]);
  })());
  await pub.query("ROLLBACK");
  check(e === null, "R6-40 三個讀取函式可在 READ ONLY 交易執行（不寫入）", codeOf(e));
  await pub.query("BEGIN");
  const e2 = await errOf((async () => {
    await pub.query(`CREATE TEMP TABLE "site_media_approval_keys"("keyId" text, "algorithm" text, "publicKey" text, "activatedAt" timestamp(3), "retiredAt" timestamp(3), "revokedAt" timestamp(3)) ON COMMIT DROP`);
    await pub.query(`INSERT INTO pg_temp."site_media_approval_keys" VALUES ('forged','ed25519','x',now() - interval '1 day',NULL,NULL)`);
    return (await pub.query(`SELECT "keyId" FROM site_media_read_approval_keys()`)).rows.map((r) => r.keyId);
  })().then((ids) => { if (ids.includes("forged")) throw new Error("forged key returned"); }));
  await pub.query("ROLLBACK");
  check(e2 === null, "R6-41 暫存表偽造公鑰不影響公鑰介面（pg_temp 在 search_path 最後）", codeOf(e2));
}

// ── 6. 服務權杖一次性消耗 ─────────────────────────────────────────────────────────
{
  const t = token("publish");
  check((await errOf(consume(pub, t))) === null, "R6-50 發布角色消耗 publish 權杖");
  const e = await errOf(consume(pub, t));
  check(e?.code === "P0403" && /replay/.test(e.message), "R6-50 同一 jti 第二次消耗被拒（重放，P0403）", codeOf(e));
  // 另一條連線（模擬另一個實例／重啟後的程序）同樣擋下：去重是 DB 持久狀態，不是程序記憶體
  const pub2 = await connect(urlFor(R6_DB, "yy_media_entry_publish", PW.yy_media_entry_publish));
  const e2 = await errOf(consume(pub2, t));
  check(e2?.code === "P0403" && /replay/.test(e2.message), "R6-51 另一連線（另一實例）重放同一 jti 被拒", codeOf(e2));
  // 兩條連線同時消耗同一新 jti：恰好一個成功
  const t2 = token("rollback");
  await pub.query("BEGIN");
  await pub2.query("BEGIN");
  await consume(pub, t2);
  const racing = errOf(consume(pub2, t2));
  await sleep(300);
  await pub.query("COMMIT");
  const e3 = await racing;
  await pub2.query("ROLLBACK");
  check(e3?.code === "P0403", "R6-52 兩實例併發消耗同一 jti：先提交者成功、另一者被拒（原子）", codeOf(e3));
  // 入口失敗 → 整筆回滾 → 權杖未被消耗，可在時效內重試
  const t3 = token("publish");
  await pub.query("BEGIN");
  await consume(pub, t3);
  await errOf(publish(pub, slotA, a3, { lockVersion: -1, publishGeneration: -1 }));
  await pub.query("ROLLBACK");
  check((await errOf(consume(pub, t3))) === null, "R6-53 入口失敗整筆回滾時權杖未被消耗（可重試）");
  const n = (await admin.query(`SELECT count(*)::int n FROM "site_media_entry_token_uses" WHERE jti=$1`, [JSON.parse(t3).jti])).rows[0].n;
  check(n === 1, "R6-53 重試成功後只有一筆消耗紀錄", String(n));
}
{
  const bad = [
    ["撤下權杖給發布角色", pub, token("takedown", { audience: "media-publish-service" })],
    ["發布權杖給撤下角色", tdn, token("publish", { audience: "media-takedown-service" })],
    ["簽發方不是 H02", pub, token("publish", { issuer: "backend" })],
    ["接收方是撤下服務", pub, token("publish", { audience: "media-takedown-service" })],
    ["環境不符", pub, token("publish", { environment: "production" })],
    ["已過期", pub, token("publish", { expiresAt: new Date(Date.now() - 1e3).toISOString() })],
    ["時效過長（10 分鐘）", pub, token("publish", { expiresAt: new Date(Date.now() + 600e3).toISOString() })],
    ["jti 格式不符", pub, token("publish", { jti: "short" })],
    ["subject 不是個人身分", pub, token("publish", { subject: "admin-key:shared" })],
    ["缺 requestDigest", pub, token("publish", { requestDigest: undefined })],
  ];
  for (const [what, c, t] of bad) {
    const e = await errOf(consume(c, t));
    check(e?.code === "P0403", `R6-54 ${what} → 拒絕（P0403）`, codeOf(e));
  }
  check((await errOf(consume(tdn, token("takedown")))) === null, "R6-55 撤下角色消耗 takedown 權杖");
}
{
  for (const [what, sql] of [
    ["UPDATE", `UPDATE "site_media_entry_token_uses" SET subject='user:x'`],
    ["刪除未過期紀錄", `DELETE FROM "site_media_entry_token_uses"`],
    ["TRUNCATE", `TRUNCATE "site_media_entry_token_uses"`],
  ]) {
    const e = await errOf(owner.query(sql));
    check(e !== null, `R6-56 權杖紀錄不可${what}（連表擁有者也不行）`, codeOf(e));
  }
}
} catch (e) {
  check(false, "R6-99 未預期例外（後續項目未執行）", codeOf(e));
}
for (const c of clients.reverse()) await c.end().catch(() => undefined);
const root2 = new pg.Client({ connectionString: adminUrl });
await root2.connect();
await root2.query(`DROP DATABASE IF EXISTS ${R6_DB} WITH (FORCE)`).catch(() => undefined);
await root2.end();
process.exit(print() ? 1 : 0);
