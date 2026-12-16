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
  for (const f of ["h02-b.sql", "h02-c.sql", "h02-d.sql", "h02-e.sql", "h02-f.sql", "h02-g.sql", "h02-i.sql", "h02-k.sql", "h02-l.sql"]) await db.exec(sql(idDir, f));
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
await expectFail("IC-25 takedown 理由只有空白／換行 → P0422（至少一個非空白字元）", "yy_media_entry_takedown",
  `SELECT * FROM site_media_entry_v7_takedown('k', 'x', $1::jsonb, 'home.hero', 0, E' \\n\\t ')`, [claims], /non-space|P0422/);
await expectFail("IC-26 takedown 理由 250 個 Emoji（字元數合格、JSON 超過 1000 UTF-8 bytes）→ P0422 明確拒絕不截斷", "yy_media_entry_takedown",
  `SELECT * FROM site_media_entry_v7_takedown('k', 'x', $1::jsonb, 'home.hero', 0, repeat('💍', 250))`, [claims], /1000 UTF-8 bytes/);
await expectFail("IC-27 takedown 理由 250 個中文（750 bytes）＋換行通過理由守門，進入權杖核對（not_issued），非 P0422", "yy_media_entry_takedown",
  `SELECT * FROM site_media_entry_v7_takedown('k', 'x', $1::jsonb, 'home.hero', 0, repeat('理', 249) || E'\\n')`,
  [claims.replace('"aud":"media-publish-service"', '"aud":"media-takedown-service"').replace('"op":"publish"', '"op":"takedown"')], /not_issued/);
await expectFail("IC-24 業務參數 NULL（lock）→ P0422：不得因 jsonb_strip_nulls 從 req 消失而繞過樂觀鎖（Codex 審查疑點 1）", "yy_media_entry_publish",
  `SELECT * FROM site_media_entry_v7_publish('k', 'x', $1::jsonb, 'home.hero', 'v1', NULL, 0, '{}'::jsonb, 'apr1')`, [claims], /must all be present/);
{
  const r = await as("yy_media_entry_publish", `SELECT * FROM site_media_entry_status($1)`, ["0123456789abcdef0123456789abcdef"]);
  if (r.rows.length === 1 && r.rows[0].state === "unknown") ok("IC-30 回應遺失查詢：無簽發紀錄的 jti → unknown（到期改以 H02 簽發紀錄為準，IC-R02）");
  else bad("IC-30 回應遺失查詢", JSON.stringify(r.rows));
  await db.exec("RESET ROLE; RESET SESSION AUTHORIZATION;");
  await db.exec("RESET ROLE; SET SESSION AUTHORIZATION postgres;"); // PGlite：RESET SESSION AUTHORIZATION 在此未回到 postgres（工具怪癖），改明確切回
  const who = (await db.query("SELECT current_user AS u, session_user AS s")).rows[0];
  console.log(`（統計查詢身分：${who.u}/${who.s}）`);
  const u = await db.query(`SELECT count(*)::int AS n FROM site_media_entry_token_uses`).catch((e) => ({ rows: [{ n: "ERR " + e.message }] }));
  if (u.rows[0].n === 0) ok("IC-31 所有失敗呼叫零副作用（token_uses 0 列）"); else bad("IC-31 零副作用", `token_uses=${u.rows[0].n}`);
}
// ── 行為預檢：H02 真簽發紀錄 → r7 入口（單連線；跨程序／鎖競態屬 I-D）──
const { generateKeyPairSync } = await import("node:crypto");
const H = (c) => c.repeat(64);
const SU = "RESET ROLE; SET SESSION AUTHORIZATION postgres;";
const P = "stf_PPPPPPPPPPPPPPPP", A = "stf_AAAAAAAAAAAAAAAA", V = "stf_VVVVVVVVVVVVVVVV";
const SESS = H("a"), CSRF = H("b"), CRD = "crd_PPPPPPPPPPPPPPPP";
const kp = generateKeyPairSync("ed25519");
const PUB = kp.publicKey.export({ format: "jwk" }).x;
let nIntent = 0;
async function owner(q, params) {
  await db.exec(`${SU} SET ROLE yy_identity_owner;`);
  try { return await db.query(q, params ?? []); } finally { await db.exec(SU); }
}
async function grant(action, target, params, sess = SESS) {
  // 全在一句 SQL 內完成：timestamp（無時區）不經 JS 往返（PGlite 會以本機時區解析，台北 +8 會讓授權單「已過期」）
  const id = `int_ic${String(++nIntent).padStart(14, "0")}`;
  await owner(
    `WITH t AS (SELECT clock_timestamp() AT TIME ZONE 'UTC' AS at)
     INSERT INTO identity.op_intent(id, session_hash, actor, env, action, target, params, digest, created_at, expires_at, confirmed_at)
     SELECT $1, s.id_hash, s.staff_id, identity.deployment_env(), $3, $4, jsonb_strip_nulls($5::jsonb),
            identity.op_digest_v1($1, identity.deployment_env(), s.id_hash, s.staff_id, $3, $4, $5::jsonb, NULL, 1), t.at, t.at + interval '5 minutes', t.at
       FROM identity.staff_session s, t WHERE s.id_hash = $2`, [id, sess, action, target, JSON.stringify(params)]);
  const r = await owner(
    `INSERT INTO identity.step_up_grant(session_hash, op_digest, created_at, expires_at, intent_id, credential_id, challenge_hash)
     SELECT s.id_hash, i.digest, i.created_at, i.expires_at, i.id, s.credential_id, encode(sha256(convert_to(i.id, 'UTF8')), 'hex')
       FROM identity.op_intent i JOIN identity.staff_session s ON s.id_hash = i.session_hash WHERE i.id = $1
     RETURNING id`, [id]);
  return String(r.rows[0].id);
}
let KID = "h02-ci-key1", KPUB = null;
async function issue(op, target, params, sess = SESS, csrf = CSRF) {
  const gid = await grant(`content.hero.${op}`, target, params, sess);
  const r = (await as("yy_identity_svc", `SELECT * FROM identity.service_token_issue($1,$2,$3,$4,$5,$6::jsonb,$8,$7)`,
    [sess, csrf, gid, op, target, JSON.stringify(params), KPUB ?? PUB, KID])).rows[0];
  if (!r.ok) {
    const au = (await owner(`SELECT action, outcome, detail FROM identity.audit ORDER BY id DESC LIMIT 1`)).rows;
    throw new Error(`issue refused: ${r.reason} ${JSON.stringify(au)}`);
  }
  return { iss: r.iss, aud: r.aud, env: r.env, op: r.op, req: r.req, sid: r.sid, sub: r.sub, amr: ["webauthn", "uv"],
           authAt: Number(r.auth_at), iat: Number(r.iat), exp: Number(r.exp), jti: r.jti };
}
let flowOk = true;
let mk; // 建素材＋送審版本（IC-40 定義，後段沿用）
try {
  await owner(`INSERT INTO identity.staff(id,display_name,created_by) VALUES ($1,'IC 合成 A','bootstrap:offline'),($2,'IC 合成 V','bootstrap:offline'),($3,'IC 合成 P','bootstrap:offline')`, [A, V, P]);
  await owner(`INSERT INTO identity.staff_credential(id,staff_id,credential_id,public_key,algorithm) VALUES ($1,$2,'icCredPPPPPPPPPPPPPP',decode(repeat('01',64),'hex'),-8)`, [CRD, P]);
  await owner(`INSERT INTO identity.staff_role(id,staff_id,role_key,granted_by,approved_by) VALUES ('grt_icAAAAAAAAAAAAAA',$1,'identity_admin','bootstrap:offline',NULL)`, [A]);
  await owner(`INSERT INTO identity.staff_role(id,staff_id,role_key,granted_by,approved_by) VALUES ('grt_icVVVVVVVVVVVVVV',$1,'identity_approver','bootstrap:offline',NULL)`, [V]);
  await owner(`INSERT INTO identity.staff_role(id,staff_id,role_key,granted_by,approved_by) VALUES ('grt_icPPPPPPPPPPPPPP',$1,'content_publisher',$2,$3)`, [P, `user:${A}`, `user:${V}`]);
  await owner(`INSERT INTO identity.staff_session(id_hash,staff_id,credential_id,absolute_expires_at,csrf_hash) VALUES ($1,$2,$3,(now() AT TIME ZONE 'UTC') + interval '1 hour',$4)`, [SESS, P, CRD, CSRF]);
  await owner(`INSERT INTO identity.token_signing_key(kid, public_key, activated_at) VALUES ('h02-ci-key1', $1, (now() AT TIME ZONE 'UTC') - interval '1 minute')`, [PUB]);
  // Hero：核定鑰匙、槽位、已核實素材、送審版本
  await db.exec(`${SU} SET ROLE yy_owner;`);
  await db.query(`INSERT INTO "site_media_approval_keys"("keyId","publicKey","activatedAt") VALUES ('key-r7','MCowBQYDK2VwAyEA',(now() AT TIME ZONE 'UTC') - interval '1 hour')`);
  await db.exec(SU);
  const app = (q, p) => as("yy_app", q, p);
  await app(`SELECT site_media_ensure_slot('home.hero')`);
  mk = async (n) => {
    const hash = (n.toString(16).padStart(4, "0") + "e".repeat(60)).slice(0, 64);
    await app(`INSERT INTO "media_assets"(id,"storageKey","fileHash","mimeType","byteSize",width,height,"hasAlpha","createdBy")
               VALUES ($1,$2,$3,'image/webp',100,1600,1000,true,'admin-key:request:r7')`, [`a${n}`, `a${n}.webp`, hash]);
    await app(`UPDATE "media_assets" SET provenance='verified',"provenanceRef"='WO-IC',"verifiedBy"='user:qa',"verifiedAt"=now() WHERE id=$1`, [`a${n}`]);
    await app(`INSERT INTO "site_media_versions"(id,"slotKey",revision,"assetId","assetHash","contractVersion",alt,metadata,"contentHash",status,"createdBy")
               VALUES ($1,'home.hero',$2,$3,$4,'hero-slot/v1','鑽戒','{"cx":0.5}',$5,'submitted','admin-key:request:r7')`,
      [`v${n}`, n * 10, `a${n}`, hash, ("c" + n.toString(16)).padEnd(64, "0")]);
  };
  await mk(1);
  ok("IC-40 合成資料：H02 員工／passkey／session／角色／簽發鑰匙＋Hero 槽位／素材／送審版本");
} catch (e) { bad("IC-40 合成資料", e.message); flowOk = false; }

if (flowOk) {
  const slot = async () => (await db.query(`${""}SELECT "lockVersion" l, "publishGeneration" g FROM "site_media_slots" WHERE "slotKey"='home.hero'`)).rows[0];
  await db.exec(SU);
  const s0 = await slot();
  const appr = (ver, gen) => JSON.stringify({ action: "publish", slotKey: "home.hero", targetVersionId: ver, contentHash: "c1".padEnd(64, "0"),
    generation: gen, environment: "ci", keyId: "key-r7", nonce: "r7-" + Math.random().toString(36).slice(2).padEnd(16, "x"),
    approver: "gpt-director", decisionRef: "WO-IC", issuedAt: new Date(Date.now() - 60e3).toISOString(),
    expiresAt: new Date(Date.now() + 86400e3).toISOString(), signature: "A".repeat(86) + "==" });
  const params = { version: "v1", lock: String(s0.l), generation: String(s0.g), approval: "apr_ic1" };
  const call = (c, ver, l, g, a, aid, role = "yy_media_entry_publish", pub = PUB) => as(role,
    `SELECT * FROM site_media_entry_v7_publish('h02-ci-key1', $1, $2::jsonb, 'home.hero', $3, $4, $5, $6::jsonb, $7)`,
    [pub, JSON.stringify(c), ver, l, g, a, aid]);
  let t1, t2, t3;
  try { t1 = await issue("publish", "home.hero", params); t2 = await issue("publish", "home.hero", params); t3 = await issue("publish", "home.hero", params); ok("IC-41 H02 service_token_issue 簽發 3 張（真簽發紀錄）"); }
  catch (e) { bad("IC-41 簽發", e.message); }
  if (t1) {
    await expectFail("IC-42 req 竄改（lock 改值）→ req_mismatch，jti 未消耗", "yy_media_entry_publish",
      `SELECT * FROM site_media_entry_v7_publish('h02-ci-key1', $1, $2::jsonb, 'home.hero', 'v1', $3, $4, $5::jsonb, 'apr_ic1')`,
      [PUB, JSON.stringify(t2), s0.l + 1, s0.g, appr("v1", s0.g)], /req_mismatch/);
    await expectFail("IC-43 公鑰不是 DB 登錄的那把 → key_mismatch", "yy_media_entry_publish",
      `SELECT * FROM site_media_entry_v7_publish('h02-ci-key1', $1, $2::jsonb, 'home.hero', 'v1', $3, $4, $5::jsonb, 'apr_ic1')`,
      [PUB.slice(0, 42) + (PUB[42] === "A" ? "B" : "A"), JSON.stringify(t2), s0.l, s0.g, appr("v1", s0.g)], /key_mismatch/);
    await expectFail("IC-44 claim sub 改成別人 → sub_mismatch", "yy_media_entry_publish",
      `SELECT * FROM site_media_entry_v7_publish('h02-ci-key1', $1, $2::jsonb, 'home.hero', 'v1', $3, $4, $5::jsonb, 'apr_ic1')`,
      [PUB, JSON.stringify({ ...t2, sub: `user:${A}` }), s0.l, s0.g, appr("v1", s0.g)], /sub_mismatch/);
    try {
      const r = (await call(t1, "v1", s0.l, s0.g, appr("v1", s0.g), "apr_ic1")).rows[0];
      await db.exec(SU);
      const ex = (await db.query(`SELECT e."auditId", a.actor, a.action FROM site_media_entry_executions e JOIN site_media_audit a ON a.id = e."auditId" WHERE e.jti=$1`, [t1.jti])).rows;
      const s1 = await slot();
      if (r.auditId === `ent_${t1.jti}` && ex.length === 1 && ex[0].actor === `user:${P}` && ex[0].action === "published" && s1.g === s0.g + 1)
        ok("IC-45 合法權杖發布成功：同交易 jti→唯一稽核（actor＝權杖 sub）、世代 +1");
      else bad("IC-45 發布", JSON.stringify({ r, ex, s1 }));
    } catch (e) { bad("IC-45 發布", e.message); }
    await expectFail("IC-46 同一張權杖重放 → token replay", "yy_media_entry_publish",
      `SELECT * FROM site_media_entry_v7_publish('h02-ci-key1', $1, $2::jsonb, 'home.hero', 'v1', $3, $4, $5::jsonb, 'apr_ic1')`,
      [PUB, JSON.stringify(t1), s0.l, s0.g, appr("v1", s0.g)], /replay/);
    {
      const st = (await as("yy_media_entry_publish", `SELECT * FROM site_media_entry_status($1)`, [t1.jti])).rows[0];
      const other = (await as("yy_media_entry_takedown", `SELECT * FROM site_media_entry_status($1)`, [t1.jti])).rows[0];
      if (st.state === "executed" && st.auditId === `ent_${t1.jti}` && other.state === "unknown") ok("IC-47 回應遺失查詢：本角色看到 executed＋結果；其他角色只得 unknown（看不到簽發與執行）");
      else bad("IC-47 狀態查詢", JSON.stringify({ st, other }));
    }
    try {
      await owner(`UPDATE identity.token_signing_key SET revoked_at = now() AT TIME ZONE 'UTC' WHERE kid='h02-ci-key1'`);
      await expectFail("IC-48 簽發鑰匙撤銷後，未使用的合法權杖 → key_revoked", "yy_media_entry_publish",
        `SELECT * FROM site_media_entry_v7_publish('h02-ci-key1', $1, $2::jsonb, 'home.hero', 'v1', $3, $4, $5::jsonb, 'apr_ic1')`,
        [PUB, JSON.stringify(t3), s0.l, s0.g, appr("v1", s0.g)], /key_revoked/);
    } catch (e) { bad("IC-48 撤鑰", e.message); }

    // ── 回退／撤下／停權（換第二把簽發鑰匙；第一把已在 IC-48 撤銷）──
    try {
      const kp2 = generateKeyPairSync("ed25519");
      KPUB = kp2.publicKey.export({ format: "jwk" }).x; KID = "h02-ci-key2";
      await owner(`INSERT INTO identity.token_signing_key(kid, public_key, activated_at) VALUES ('h02-ci-key2', $1, (now() AT TIME ZONE 'UTC') - interval '1 minute')`, [KPUB]);
      await db.exec(`${SU} SET ROLE yy_owner;`);
      await db.query(`INSERT INTO "site_media_approval_keys"("keyId","publicKey","activatedAt") VALUES ('key-r7b','MCowBQYDK2VwAyEA',(now() AT TIME ZONE 'UTC') - interval '1 hour')`);
      await db.exec(SU);
      await mk(2);
      const callAs = (fn, role, args) => as(role, `SELECT * FROM ${fn}`, args);
      const apprB = (action, ver, ch, gen) => JSON.stringify({ ...JSON.parse(appr(ver, gen)), action, contentHash: ch, keyId: "key-r7b" });
      // 發布 v2（v1 → superseded）
      let s = await slot();
      const pv2 = { version: "v2", lock: String(s.l), generation: String(s.g), approval: "apr_ic2" };
      const t5 = await issue("publish", "home.hero", pv2);
      await callAs("site_media_entry_v7_publish('h02-ci-key2', $1, $2::jsonb, 'home.hero', 'v2', $3, $4, $5::jsonb, 'apr_ic2')", "yy_media_entry_publish",
        [KPUB, JSON.stringify(t5), s.l, s.g, apprB("publish", "v2", "c2".padEnd(64, "0"), s.g)]);
      await db.exec(SU);
      s = await slot();
      const pr = { source: "v1", lock: String(s.l), generation: String(s.g), approval: "apr_ic3" };
      const t6 = await issue("rollback", "home.hero", pr);
      const rb = (ev) => callAs("site_media_entry_v7_rollback('h02-ci-key2', $1, $2::jsonb, 'home.hero', 'v1', $3, $4, $5::jsonb, 'apr_ic3', $6)", "yy_media_entry_publish",
        [KPUB, JSON.stringify(t6), s.l, s.g, apprB("rollback", "v1", "c1".padEnd(64, "0"), s.g), ev]);
      // ── C：回退歷史完整讀取契約＋一致的歷史證據政策 ──
      {
        const h = (await as("yy_media_entry_publish", `SELECT * FROM site_media_read_rollback_history_v7('home.hero', 'v1')`)).rows;
        const r0 = h[0] ?? {};
        if (h.length === 1 && r0.versionId === "v1" && r0.alt === "鑽戒" && r0.metadata?.cx === 0.5 && r0.contractVersion === "hero-slot/v1"
            && r0.byteSize === 100 && r0.approvalId === "apr_ic1" && r0.approvalConsumedAt instanceof Date && r0.eventAction === "published"
            && typeof r0.auditId === "string" && r0.keyId === "key-r7")
          ok("IC-56 C 歷史讀取契約：v1 完整內容（alt／metadata／contractVersion）＋byteSize＋核定 id＋消耗時間＋事件識別，一列一事件");
        else bad("IC-56 歷史讀取", JSON.stringify(h));
      }
      await expectFail("IC-57 C 歷史讀取只給發布入口：撤下入口角色 → 權限拒絕", "yy_media_entry_takedown",
        `SELECT * FROM site_media_read_rollback_history_v7('home.hero', 'v1')`, [], /permission denied/);
      try {
        // 歷史證據鑰匙在「簽發之後、消耗之前」退役 → 當初消耗時已不可用 → 一致政策下必須拒絕（以超級使用者暫時繞過鑰匙表守門觸發器）
        await db.exec(SU);
        // 退役時間取「啟用、簽發」之後、「消耗」之前的中點（舊政策只看簽發 → 會放行；新政策看消耗 → 必須拒絕）
        const ca = (await db.query(`SELECT ap."consumedAt" c, greatest(ap."issuedAt", k."activatedAt") lo
                                      FROM site_media_approvals ap JOIN site_media_approval_keys k ON k."keyId" = ap."keyId"
                                     WHERE ap.id='apr_ic1'`)).rows[0];
        if (!(ca.lo < ca.c)) throw new Error(`IC-58 前提不成立：啟用／簽發 ${ca.lo} 不早於消耗 ${ca.c}`);
        try {
          await db.exec(`SET session_replication_role = replica`);
          // 全在 SQL 內計算（timestamp 不帶時區，經 JS Date 來回會被本機時區位移）
          await db.query(`UPDATE site_media_approval_keys k SET "retiredAt" = x.lo + (x.c - x.lo) / 2
                            FROM (SELECT ap."consumedAt" c, greatest(ap."issuedAt", kk."activatedAt") lo
                                    FROM site_media_approvals ap JOIN site_media_approval_keys kk ON kk."keyId" = ap."keyId"
                                   WHERE ap.id = 'apr_ic1') x
                           WHERE k."keyId" = 'key-r7'`);
        } finally {
          await db.exec(`SET session_replication_role = origin`);
        }
        await expectFail("IC-58 C 歷史證據鑰匙在簽發後、消耗前退役 → P0403（簽發與消耗時都須有效）", "yy_media_entry_publish",
          "SELECT * FROM site_media_entry_v7_rollback('h02-ci-key2', $1, $2::jsonb, 'home.hero', 'v1', $3, $4, $5::jsonb, 'apr_ic3', 'apr_ic1')",
          [KPUB, JSON.stringify(t6), s.l, s.g, apprB("rollback", "v1", "c1".padEnd(64, "0"), s.g)], /not valid at issue\/consumption/);
      } catch (e) { bad("IC-58 鑰匙效期", e.message); }
      finally {
        await db.exec(`${SU} SET session_replication_role = replica`);
        try { await db.query(`UPDATE site_media_approval_keys SET "retiredAt" = NULL WHERE "keyId"='key-r7'`); }
        finally { await db.exec(`SET session_replication_role = origin`); }
      }
      await expectFail("IC-50 回退：歷史證據不屬於來源版本（拿 v2 的核定當 v1 證據）→ P0422", "yy_media_entry_publish",
        "SELECT * FROM site_media_entry_v7_rollback('h02-ci-key2', $1, $2::jsonb, 'home.hero', 'v1', $3, $4, $5::jsonb, 'apr_ic3', 'apr_ic2')",
        [KPUB, JSON.stringify(t6), s.l, s.g, apprB("rollback", "v1", "c1".padEnd(64, "0"), s.g)], /evidence does not belong/);
      const r = (await rb("apr_ic1")).rows[0];
      await db.exec(SU);
      const cp = (await db.query(`SELECT "rollbackSourceVersionId" src, status FROM site_media_versions WHERE id=$1`, ["ver_" + t6.jti])).rows[0];
      if (r.auditId === "ent_" + t6.jti && cp?.src === "v1" && cp.status === "published") ok("IC-51 回退成功：歷史證據（v1 發布核定）鎖後重驗、複本 ver_<jti> 已發布、jti→唯一稽核");
      else bad("IC-51 回退", JSON.stringify({ r, cp }));
      // 撤下：另一位員工（content_takedown 角色、自己的 passkey 與 session）
      const D = "stf_DDDDDDDDDDDDDDDD", SD = H("d"), CD = H("e");
      await owner(`INSERT INTO identity.staff(id,display_name,created_by) VALUES ($1,'IC 合成 D','bootstrap:offline')`, [D]);
      await owner(`INSERT INTO identity.staff_credential(id,staff_id,credential_id,public_key,algorithm) VALUES ('crd_DDDDDDDDDDDDDDDD',$1,'icCredDDDDDDDDDDDDDD',decode(repeat('02',64),'hex'),-8)`, [D]);
      await owner(`INSERT INTO identity.staff_role(id,staff_id,role_key,granted_by,approved_by) VALUES ('grt_icDDDDDDDDDDDDDD',$1,'content_takedown',$2,$3)`, [D, `user:${A}`, `user:${V}`]);
      await owner(`INSERT INTO identity.staff_session(id_hash,staff_id,credential_id,absolute_expires_at,csrf_hash) VALUES ($1,$2,'crd_DDDDDDDDDDDDDDDD',(now() AT TIME ZONE 'UTC') + interval '1 hour',$3)`, [SD, D, CD]);
      s = await slot();
      const reason = "緊急撤下：IC 預檢";
      const t7 = await issue("takedown", "home.hero", { lock: String(s.l), reason }, SD, CD);
      await expectFail("IC-52 撤下權杖拿到發布入口角色 → 權限拒絕（角色分權）", "yy_media_entry_publish",
        "SELECT * FROM site_media_entry_v7_takedown('h02-ci-key2', $1, $2::jsonb, 'home.hero', $3, $4)", [KPUB, JSON.stringify(t7), s.l, reason], /permission denied/);
      await expectFail("IC-53 撤下理由與確認時不同 → req_mismatch", "yy_media_entry_takedown",
        "SELECT * FROM site_media_entry_v7_takedown('h02-ci-key2', $1, $2::jsonb, 'home.hero', $3, $4)", [KPUB, JSON.stringify(t7), s.l, reason + "!"], /req_mismatch/);
      const td = (await callAs("site_media_entry_v7_takedown('h02-ci-key2', $1, $2::jsonb, 'home.hero', $3, $4)", "yy_media_entry_takedown", [KPUB, JSON.stringify(t7), s.l, reason])).rows[0];
      await db.exec(SU);
      const au = (await db.query(`SELECT actor, action FROM site_media_audit WHERE id=$1`, [td.auditId])).rows[0];
      if (au?.actor === `user:${D}` && au.action === "taken_down") ok("IC-54 撤下成功：actor＝撤下者本人（權杖 sub），jti→唯一稽核");
      else bad("IC-54 撤下", JSON.stringify({ td, au }));
      // 停權：簽發後才停權 → 未使用的權杖失效
      await mk(3);
      s = await slot();
      const t8 = await issue("publish", "home.hero", { version: "v3", lock: String(s.l), generation: String(s.g), approval: "apr_ic4" });
      await owner(`UPDATE identity.staff SET status='suspended' WHERE id=$1`, [P]);
      await expectFail("IC-55 簽發後員工被停權 → 未使用權杖拒絕（staff_inactive／session_invalid）", "yy_media_entry_publish",
        "SELECT * FROM site_media_entry_v7_publish('h02-ci-key2', $1, $2::jsonb, 'home.hero', 'v3', $3, $4, $5::jsonb, 'apr_ic4')",
        [KPUB, JSON.stringify(t8), s.l, s.g, apprB("publish", "v3", "c3".padEnd(64, "0"), s.g)], /staff_inactive|session_invalid|security_epoch/);
    } catch (e) { bad("IC-5x 回退／撤下／停權", e.message); }
    await db.exec(SU);
    const n = (await db.query(`SELECT (SELECT count(*) FROM site_media_entry_token_uses)::int u, (SELECT count(*) FROM site_media_entry_executions)::int x`)).rows[0];
    if (n.u === 4 && n.x === 4) ok("IC-49 失敗呼叫零副作用：token_uses 4 列＝executions 4 列（只有 4 次成功：發布 v1、發布 v2、回退、撤下）");
    else bad("IC-49 零副作用", JSON.stringify(n));
  }
}

print();
process.exit(results.some((r) => r[0] === "FAIL") ? 1 : 0);
