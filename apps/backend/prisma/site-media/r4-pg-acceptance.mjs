// WO-HERO-SLOT-01 · G2-R3 R3-B：真 PostgreSQL 多連線驗收（PG-01/02/03/05/06/07）。
// 只在 CI 拋棄式 service container 執行；必須先跑過 r4-check.mjs（安裝 r4、建立角色）。
// 用法：R4_DATABASE_URL=postgresql://<admin>@localhost:5432/yy_r4ci node apps/backend/prisma/site-media/r4-pg-acceptance.mjs
// 所有業務操作都以 yy_app 的「獨立登入連線」執行；管理連線只用來設定測試前置與觀察鎖等待。
// PG-04（實際 Prisma 路徑）與 PG-08（跨世代錯配）在 src/modules/site-media/prisma-store.pg.test.ts。
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(join(here, "../../package.json"));
const TEST_DB = "yy_r4ci";
const APP_PASSWORD = "r4ci-app-throwaway"; // 只存在於拋棄式容器

const adminUrl = process.env.R4_DATABASE_URL;
if (!adminUrl) {
  console.error("需要 R4_DATABASE_URL（只在 CI 拋棄式 PostgreSQL 執行）");
  process.exit(2);
}
const u = new URL(adminUrl);
if (!["localhost", "127.0.0.1"].includes(u.hostname) || decodeURIComponent(u.pathname) !== "/" + TEST_DB) {
  console.error(`R4_DATABASE_URL 只允許本機拋棄式測試資料庫（host=localhost、資料庫名＝${TEST_DB}）`);
  process.exit(2);
}
const appUrlObj = new URL(adminUrl);
appUrlObj.username = "yy_app";
appUrlObj.password = APP_PASSWORD;
const appUrl = appUrlObj.toString();

const { default: pg } = await import(require.resolve("pg"));
const results = [];
const ok = (n) => results.push(["PASS", n]);
const bad = (n, why) => results.push(["FAIL", n + (why ? `：${why}` : "")]);
const check = (cond, n, why) => (cond ? ok(n) : bad(n, why));
const H = (c) => c.repeat(64);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clients = [];
async function connect(url) {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  clients.push(c);
  return c;
}
const errOf = async (p) => p.then(() => null, (e) => e);
const codeOf = (e) => (e ? `${e.code ?? ""} ${e.message}` : "OK");

// ── 前置（管理連線）──────────────────────────────────────────────────────────
const admin = await connect(adminUrl);
await admin.query(`ALTER ROLE yy_app PASSWORD '${APP_PASSWORD}'`);
await admin.query(`ALTER ROLE yy_app SET TimeZone = 'UTC'`); // r4 前置條件
await admin.query(`SET ROLE yy_owner`);
await admin.query(
  `INSERT INTO "site_media_approval_keys"("keyId","publicKey","activatedAt") VALUES ('key-pg','MCowBQYDK2VwAyEA',(now() AT TIME ZONE 'UTC') - interval '1 hour'),
     ('key-pg-race','MCowBQYDK2VwAyEA',(now() AT TIME ZONE 'UTC') - interval '1 hour') ON CONFLICT DO NOTHING`,
);
await admin.query(`RESET ROLE`);
const env = (await admin.query(`SELECT environment FROM "site_media_settings" WHERE id`)).rows[0]?.environment;
if (!env) {
  console.error("找不到 site_media_settings：請先執行 r4-check.mjs");
  process.exit(1);
}
const app = await connect(appUrl);
check((await app.query(`SHOW TimeZone`)).rows[0].TimeZone === "UTC", "前置 yy_app 連線時區為 UTC");
check((await app.query(`SELECT current_user u`)).rows[0].u === "yy_app", "前置 業務連線身分為 yy_app（非管理帳號）");

// ── 共用：建立版位與送審版本（以 yy_app）──────────────────────────────────────
let seq = 0;
async function prepareSlot(slot, n = 1) {
  await app.query(`SELECT site_media_ensure_slot($1)`, [slot]);
  const versions = [];
  for (let i = 0; i < n; i++) {
    seq++;
    const id = `${slot}-a${seq}`;
    const hash = (seq.toString(16).padStart(4, "0") + "e".repeat(60)).slice(0, 64);
    await app.query(
      `INSERT INTO "media_assets"(id,"storageKey","fileHash","mimeType","byteSize",width,height,"hasAlpha","createdBy")
       VALUES ($1,$2,$3,'image/webp',100,1600,1000,true,'admin-key:request:pg')`, [id, `${id}.webp`, hash]);
    await app.query(`UPDATE "media_assets" SET provenance='verified',"provenanceRef"='WO-PG',"verifiedBy"='user:qa',"verifiedAt"=now() WHERE id=$1`, [id]);
    versions.push({ id: `${slot}-v${seq}`, assetId: id, assetHash: hash, contentHash: H((seq % 10).toString()).slice(0, 60) + seq.toString(16).padStart(4, "0") });
  }
  return versions;
}
async function insertVersion(slot, v, rev, status) {
  await app.query(
    `INSERT INTO "site_media_versions"(id,"slotKey",revision,"assetId","assetHash","contractVersion",alt,metadata,"contentHash",status,"createdBy")
     VALUES ($1,$2,$3,$4,$5,'hero-slot/v1','鑽戒','{"cx":0.5}',$6,$7,'admin-key:request:pg')`,
    [v.id, slot, rev, v.assetId, v.assetHash, v.contentHash, status]);
}
const now = () => new Date();
function approval(slot, v, generation, over = {}) {
  return JSON.stringify({
    action: "publish", slotKey: slot, targetVersionId: v.id, contentHash: v.contentHash, generation, environment: env, keyId: "key-pg",
    nonce: "pg-" + Math.random().toString(36).slice(2).padEnd(16, "x"), approver: "gpt-director", decisionRef: "WO-HERO-R3",
    issuedAt: new Date(now().getTime() - 60e3).toISOString(), expiresAt: new Date(now().getTime() + 86400e3).toISOString(),
    signature: "A".repeat(86) + "==", ...over,
  });
}
let idn = 0;
const nid = (p) => `${p}-${++idn}`;
const publishSql = `SELECT * FROM site_media_publish($1,$2,$3,$4,$5::jsonb,$6,$7,'user:director-delegate')`;
const publish = (c, slot, v, lock, gen, appr) => c.query(publishSql, [slot, v.id, lock, gen, appr ?? approval(slot, v, gen), nid("ap"), nid("au")]);
const takedown = (c, slot, lock) => c.query(`SELECT * FROM site_media_takedown($1,$2,$3,'user:director-delegate','錯圖緊急撤下')`, [slot, lock, nid("au")]);
const slotRow = async (slot) => (await admin.query(`SELECT * FROM "site_media_slots" WHERE "slotKey"=$1`, [slot])).rows[0];
async function consistent(slot) {
  const s = await slotRow(slot);
  const pub = (await admin.query(`SELECT id FROM "site_media_versions" WHERE "slotKey"=$1 AND status='published'`, [slot])).rows.map((r) => r.id);
  return (s.publishedVersionId === null && pub.length === 0) || (pub.length === 1 && pub[0] === s.publishedVersionId);
}

// ── PG-01：多條獨立連線同時初始化 slot ───────────────────────────────────────
{
  const conns = await Promise.all(Array.from({ length: 8 }, () => connect(appUrl)));
  const errs = await Promise.all(conns.map((c) => errOf(c.query(`SELECT site_media_ensure_slot('pg.one')`))));
  check(errs.every((e) => e === null), "PG-01 8 條連線同時建立版位全部成功", errs.filter(Boolean).map(codeOf).join("; "));
  const n = (await admin.query(`SELECT count(*)::int n FROM "site_media_slots" WHERE "slotKey"='pg.one'`)).rows[0].n;
  check(n === 1, "PG-01 版位只有一列", String(n));
  await Promise.all(conns.map((c) => c.end()));
  clients.splice(clients.length - conns.length, conns.length);
}

// ── PG-02：真實 FOR UPDATE 等待後 409 ───────────────────────────────────────
{
  const slot = "pg.two";
  const [v] = await prepareSlot(slot);
  await insertVersion(slot, v, 1, "submitted");
  const a = await connect(appUrl);
  const b = await connect(appUrl);
  await a.query("BEGIN");
  await a.query(`SELECT "lockVersion" FROM "site_media_slots" WHERE "slotKey"=$1 FOR UPDATE`, [slot]);
  await a.query(`UPDATE "site_media_slots" SET "lockVersion"="lockVersion"+1 WHERE "slotKey"=$1`, [slot]); // 模擬另一位編輯者存草稿
  const bPid = (await b.query(`SELECT pg_backend_pid() p`)).rows[0].p;
  const pending = errOf(publish(b, slot, v, 0, 0));
  let waited = false;
  for (let i = 0; i < 50 && !waited; i++) {
    await sleep(100);
    const w = await admin.query(`SELECT wait_event_type FROM pg_stat_activity WHERE pid=$1`, [bPid]);
    waited = w.rows[0]?.wait_event_type === "Lock";
  }
  check(waited, "PG-02 發布入口在版位列鎖上真實等待");
  await a.query("COMMIT");
  const e = await pending;
  check(e?.code === "P0409", "PG-02 鎖釋放後以過期 lockVersion 發布 → P0409", codeOf(e));
  const s = await slotRow(slot);
  check(s.publishedVersionId === null && s.publishGeneration === 0, "PG-02 衝突後沒有任何發布副作用");
  const okPub = await errOf(publish(b, slot, v, s.lockVersion, 0));
  check(okPub === null, "PG-02 以最新 lockVersion 重試成功", codeOf(okPub));
}

// ── PG-03：發布、撤下、鑰匙撤銷的交易競態 ────────────────────────────────────
{
  // (a) 同一候選的兩筆發布同時送出：恰好一筆成功
  const slot = "pg.three";
  const [v1, v2] = await prepareSlot(slot, 2);
  await insertVersion(slot, v1, 1, "submitted");
  const c1 = await connect(appUrl);
  const c2 = await connect(appUrl);
  const r = await Promise.all([errOf(publish(c1, slot, v1, 0, 0)), errOf(publish(c2, slot, v1, 0, 0))]);
  check(r.filter((e) => e === null).length === 1 && r.some((e) => e?.code === "P0409"), "PG-03 兩筆同時發布：一成一 409", r.map(codeOf).join(" | "));
  check(await consistent(slot), "PG-03 同時發布後指標與狀態一致");

  // (b) 發布新候選 vs 緊急撤下 同時送出：恰好一筆成功，結果一致
  await insertVersion(slot, v2, 2, "submitted");
  const s = await slotRow(slot);
  const r2 = await Promise.all([errOf(publish(c1, slot, v2, s.lockVersion, s.publishGeneration)), errOf(takedown(c2, slot, s.lockVersion))]);
  check(r2.filter((e) => e === null).length === 1 && r2.some((e) => e?.code === "P0409"), "PG-03 發布 vs 撤下同時：一成一 409", r2.map(codeOf).join(" | "));
  check(await consistent(slot), "PG-03 發布／撤下競態後指標與狀態一致");
  const after = await slotRow(slot);
  check(after.publishGeneration === s.publishGeneration + 1, "PG-03 世代只前進一次", `${s.publishGeneration}→${after.publishGeneration}`);

  // (c) R4-A 雙向競態：撤銷與發布以鑰匙交易鎖序列化
  const waitsOnLock = async (pid) => {
    for (let i = 0; i < 50; i++) {
      await sleep(100);
      const w = await admin.query(`SELECT wait_event_type FROM pg_stat_activity WHERE pid=$1`, [pid]);
      if (w.rows[0]?.wait_event_type === "Lock") return true;
    }
    return false;
  };
  await admin.query(`SET ROLE yy_owner`);
  await admin.query(`INSERT INTO "site_media_approval_keys"("keyId","publicKey","activatedAt") VALUES
    ('key-r4a-1','MCowBQYDK2VwAyEA',(now() AT TIME ZONE 'UTC') - interval '1 hour'),
    ('key-r4a-2','MCowBQYDK2VwAyEA',(now() AT TIME ZONE 'UTC') - interval '1 hour')`);
  await admin.query(`RESET ROLE`);
  const ownerTx = await connect(adminUrl);
  const pubConn = await connect(appUrl);
  const pubPid = (await pubConn.query(`SELECT pg_backend_pid() p`)).rows[0].p;

  // (c1) 撤銷先取鎖（未提交）→ 發布等待 → 撤銷提交 → 發布必須被拒
  const slotA = "pg.three.ka";
  const [ka] = await prepareSlot(slotA);
  await insertVersion(slotA, ka, 1, "submitted");
  await ownerTx.query("BEGIN");
  await ownerTx.query(`SET LOCAL ROLE yy_owner`);
  await ownerTx.query(`SELECT site_media_set_key_status('key-r4a-1','revoke')`);
  const p1 = errOf(publish(pubConn, slotA, ka, 0, 0, approval(slotA, ka, 0, { keyId: "key-r4a-1" })));
  check(await waitsOnLock(pubPid), "R4-A 撤銷交易持鎖時，發布在鑰匙鎖上等待");
  await ownerTx.query("COMMIT");
  const e1 = await p1;
  check(e1?.code === "P0403", "R4-A 撤銷先提交 → 等待中的發布被拒（P0403）", codeOf(e1));
  const sA = await slotRow(slotA);
  check(sA.publishedVersionId === null && sA.publishGeneration === 0, "R4-A 被拒的發布未推進世代、未取代版本");
  const nA = (await admin.query(`SELECT count(*)::int n FROM "site_media_approvals" WHERE "keyId"='key-r4a-1'`)).rows[0].n;
  check(nA === 0, "R4-A 被拒的發布未消耗 nonce／未留核定", String(nA));

  // (c2) 發布先取鎖（未提交）→ 撤銷等待 → 發布提交 → 撤銷完成，該發布失去公開展示資格
  const slotB = "pg.three.kb";
  const [kb] = await prepareSlot(slotB);
  await insertVersion(slotB, kb, 1, "submitted");
  await pubConn.query("BEGIN");
  await publish(pubConn, slotB, kb, 0, 0, approval(slotB, kb, 0, { keyId: "key-r4a-2" }));
  const ownerPid = (await ownerTx.query(`SELECT pg_backend_pid() p`)).rows[0].p;
  await ownerTx.query("BEGIN");
  await ownerTx.query(`SET LOCAL ROLE yy_owner`);
  const revP = errOf(ownerTx.query(`SELECT site_media_set_key_status('key-r4a-2','revoke')`));
  check(await waitsOnLock(ownerPid), "R4-A 發布交易持鎖時，撤銷在鑰匙鎖上等待");
  await pubConn.query("COMMIT");
  const e2 = await revP;
  await ownerTx.query("COMMIT");
  check(e2 === null, "R4-A 發布提交後撤銷完成", codeOf(e2));
  const pubRow = (await admin.query(`SELECT "keyRevoked" FROM site_media_read_published($1)`, [slotB])).rows[0];
  check(pubRow?.keyRevoked === true, "R4-A 先提交的發布在撤銷後標示 keyRevoked（失去公開展示資格）", JSON.stringify(pubRow));

  // (c3) 撤銷後新核定一律被拒；一般角色不能繞過入口直接改鑰匙狀態
  const late = await errOf(publish(c2, slotA, ka, sA.lockVersion, 0, approval(slotA, ka, 0, { keyId: "key-r4a-1" })));
  check(late?.code === "P0403", "R4-A 撤銷提交後，該鑰匙的新核定被拒（P0403）", codeOf(late));
  const own = await connect(adminUrl);
  await own.query(`SET ROLE yy_owner`);
  const e3 = await errOf(own.query(`UPDATE "site_media_approval_keys" SET "retiredAt"=(now() AT TIME ZONE 'UTC') WHERE "keyId"='key-pg'`));
  check(/set_key_status|key lock/.test(e3?.message ?? ""), "R4-A 擁有者直接改鑰匙狀態被拒（必經入口取鎖）", codeOf(e3));
}

// ── PG-05：SECURITY DEFINER 的 search_path、PUBLIC EXECUTE、角色繼承、越權 ──────
{
  const defs = (await admin.query(
    `SELECT p.proname, p.prosecdef, pg_get_userbyid(p.proowner) owner, p.proconfig, p.proacl::text acl
       FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='public' AND (p.proname LIKE 'site_media_%' OR p.proname LIKE 'media_asset_%')`)).rows;
  const secdef = defs.filter((d) => d.prosecdef);
  check(secdef.length >= 5, "PG-05 找到 SECURITY DEFINER 入口函式", String(secdef.length));
  const badPath = defs.filter((d) => !(d.proconfig ?? []).some((c) => /^search_path=pg_catalog(, public)?, pg_temp$/.test(c)));
  check(badPath.length === 0, "PG-05 所有函式 search_path 固定且 pg_temp 明列最後", badPath.map((d) => `${d.proname}:${d.proconfig}`).join("; "));
  const badOwner = secdef.filter((d) => d.owner !== "yy_media_publisher");
  check(badOwner.length === 0, "PG-05 SECURITY DEFINER 函式擁有者皆為 yy_media_publisher", badOwner.map((d) => d.proname).join(","));
  const pubExec = (await admin.query(
    `SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='public' AND p.prosecdef AND has_function_privilege('public', p.oid, 'EXECUTE')`)).rows;
  check(pubExec.length === 0, "PG-05 PUBLIC 對 SECURITY DEFINER 函式沒有 EXECUTE", pubExec.map((r) => r.proname).join(","));
  const role = (await admin.query(`SELECT rolcanlogin, rolinherit FROM pg_roles WHERE rolname='yy_media_publisher'`)).rows[0];
  check(role && role.rolcanlogin === false, "PG-05 發布者角色不能登入");
  const mem = (await admin.query(
    `SELECT pg_has_role('yy_app','yy_media_publisher','USAGE') pu, pg_has_role('yy_app','yy_owner','USAGE') ou,
            has_schema_privilege('yy_app','public','CREATE') sc`)).rows[0];
  check(!mem.pu && !mem.ou, "PG-05 yy_app 不繼承發布者／擁有者權限");
  check(!mem.sc, "PG-05 yy_app 不能在 public 建立物件（無法植入同名函式）");
  const e1 = await errOf(app.query(`SELECT site_media_insert_approval('{}'::jsonb, 'x')`));
  check(/permission denied/.test(e1?.message ?? ""), "PG-05 yy_app 不能直接呼叫內部輔助函式", codeOf(e1));
  const e2 = await errOf(app.query(`SET ROLE yy_media_publisher`));
  check(/permission denied/.test(e2?.message ?? ""), "PG-05 yy_app 不能 SET ROLE 成發布者", codeOf(e2));
  const e3 = await errOf(app.query(`ALTER FUNCTION site_media_publish(text,text,int,int,jsonb,text,text,text) SECURITY INVOKER`));
  check(/must be owner|permission denied/.test(e3?.message ?? ""), "PG-05 yy_app 不能修改入口函式", codeOf(e3));
}

// ── PG-06：一般 runtime role 不得修改可信公鑰表 ──────────────────────────────
for (const [name, sql] of [
  ["INSERT", `INSERT INTO "site_media_approval_keys"("keyId","publicKey","activatedAt") VALUES ('evil','MCowBQYDK2VwAyEA',now())`],
  ["UPDATE 撤銷", `UPDATE "site_media_approval_keys" SET "revokedAt"=NULL WHERE "keyId"='key-r4a-1'`],
  ["UPDATE 退役", `UPDATE "site_media_approval_keys" SET "retiredAt"=NULL`],
  ["DELETE", `DELETE FROM "site_media_approval_keys" WHERE "keyId"='key-pg'`],
  ["TRUNCATE", `TRUNCATE "site_media_approval_keys"`],
  ["設定表 UPDATE", `UPDATE "site_media_settings" SET environment='evil'`],
]) {
  const e = await errOf(app.query(sql));
  check(/permission denied/.test(e?.message ?? ""), `PG-06 yy_app 不能 ${name} 公鑰／設定表`, codeOf(e));
}
{
  const k = (await admin.query(`SELECT "revokedAt" IS NOT NULL r FROM "site_media_approval_keys" WHERE "keyId"='key-r4a-1'`)).rows[0];
  check(k.r === true, "PG-06 公鑰撤銷狀態未被竄改");
}

// ── PG-07：核定失敗後 nonce、事件、指標完整回滾 ─────────────────────────────
{
  const slot = "pg.seven";
  const [v, v2] = await prepareSlot(slot, 2);
  await insertVersion(slot, v, 1, "submitted");
  const nonce = "pg-rollback-nonce-0001";
  const appr = approval(slot, v, 0, { nonce });
  const before = await admin.query(`SELECT (SELECT count(*) FROM "site_media_approvals")::int ap, (SELECT count(*) FROM "site_media_audit")::int au`);
  // 讓入口在「核定已寫入之後」失敗：稽核 id 與既有稽核重複
  const existingAudit = (await admin.query(`SELECT id FROM "site_media_audit" LIMIT 1`)).rows[0].id;
  const e = await errOf(app.query(publishSql, [slot, v.id, 0, 0, appr, nid("ap"), existingAudit]));
  check(e?.code === "23505", "PG-07 入口在寫入核定後失敗（稽核 id 重複）", codeOf(e));
  const after = await admin.query(`SELECT (SELECT count(*) FROM "site_media_approvals")::int ap, (SELECT count(*) FROM "site_media_audit")::int au`);
  check(after.rows[0].ap === before.rows[0].ap && after.rows[0].au === before.rows[0].au, "PG-07 失敗後核定與稽核數量不變");
  const n = (await admin.query(`SELECT count(*)::int n FROM "site_media_approvals" WHERE nonce=$1`, [nonce])).rows[0].n;
  check(n === 0, "PG-07 失敗後 nonce 未被消耗");
  const s = await slotRow(slot);
  check(s.publishedVersionId === null && s.publishGeneration === 0 && s.lockVersion === 0, "PG-07 失敗後指標、世代、lockVersion 不變");
  const st = (await admin.query(`SELECT status FROM "site_media_versions" WHERE id=$1`, [v.id])).rows[0].status;
  check(st === "submitted", "PG-07 失敗後候選仍為 submitted", st);
  // 明確交易內失敗再 ROLLBACK，也不留痕
  const tx = await connect(appUrl);
  await tx.query("BEGIN");
  const e2 = await errOf(tx.query(publishSql, [slot, v.id, 0, 0, approval(slot, v, 0, { environment: "evil" }), nid("ap"), nid("au")]));
  await tx.query("ROLLBACK");
  check(e2?.code === "P0403", "PG-07 錯環境核定在交易內被拒", codeOf(e2));
  const ok2 = await errOf(app.query(publishSql, [slot, v.id, 0, 0, appr, nid("ap"), nid("au")]));
  check(ok2 === null, "PG-07 同一 nonce 在失敗回滾後仍可合法使用一次", codeOf(ok2));
  await insertVersion(slot, v2, 2, "submitted");
  const dup = await errOf(publish(app, slot, v2, 1, 1, approval(slot, v2, 1, { nonce })));
  check(dup?.code === "23505", "PG-07 nonce 成功消耗後不可再用（新候選重用同 nonce → 23505）", codeOf(dup));
  const s3 = await slotRow(slot);
  check(s3.publishedVersionId === v.id && s3.publishGeneration === 1, "PG-07 nonce 衝突未改動已發布指標");
}

for (const c of clients) await c.end().catch(() => undefined);
for (const [s, n] of results) console.log(`${s}  ${n}`);
const f = results.filter((r) => r[0] === "FAIL").length;
console.log(`\n合計 ${results.length} 項：${results.length - f} PASS／${f} FAIL`);
process.exit(f ? 1 : 0);
