// WO-H02-HERO-INTEGRATION-01 · I-D：同一個拋棄式 PostgreSQL 安裝 H02 鏈（identity）＋Hero 鏈（public）＋接合層（h02-j、r7），
// 以「實際的 NOINHERIT 登入角色、各自獨立連線」做跨程序驗收：並行重放、撤銷雙向競態、等鎖跨過權杖到期、失敗整筆回滾、有效權限。
//
// 只在 CI 拋棄式 service container 執行：ICI_DATABASE_URL=postgresql://icci_admin:…@localhost:5432/yy_icci node …/id-int-pg-acceptance.mjs
// 安全閥：只接受 host=localhost／127.0.0.1 且資料庫名「完全等於」yy_icci；其餘一律拒絕執行。
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import { generateKeyPairSync } from "node:crypto";

const here = dirname(fileURLToPath(import.meta.url));
const idDir = join(here, "../staff-identity");
const require = createRequire(join(here, "../../package.json"));
const { default: pg } = await import(require.resolve("pg"));

const ADMIN = process.env.ICI_DATABASE_URL ?? "";
{
  let u;
  try { u = new URL(ADMIN); } catch { console.error("ICI_DATABASE_URL 未設定或格式錯誤"); process.exit(2); }
  if (!["localhost", "127.0.0.1"].includes(u.hostname) || u.pathname !== "/yy_icci") {
    console.error("安全閥：只接受 localhost 上名為 yy_icci 的拋棄式資料庫"); process.exit(2);
  }
}
const PW = { yy_identity_svc: "icci-svc-throwaway", yy_app: "icci-app-throwaway",
  yy_media_entry_publish: "icci-pub-throwaway", yy_media_entry_takedown: "icci-td-throwaway" };
const urlAs = (role) => { const u = new URL(ADMIN); u.username = role; u.password = PW[role]; return u.toString(); };
const clients = [];
const connect = async (url) => { const c = new pg.Client({ connectionString: url }); await c.connect(); clients.push(c); return c; };

const results = [];
const check = (cond, name, detail) => results.push([cond ? "PASS" : "FAIL", name + (!cond && detail ? `：${detail}` : "")]);
const errOf = (p) => p.then(() => null, (e) => e);
const msg = (e) => (e ? `${e.code ?? ""} ${e.message}` : "OK");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sql = (dir, f) => readFileSync(join(dir, f), "utf8");

const root = await connect(ADMIN);
console.log(`Real PostgreSQL ${(await root.query("SHOW server_version")).rows[0].server_version}`);
await root.query(`SET TimeZone = 'UTC'`);

// ── 0. 角色與安裝（兩條鏈各用新連線，避免 h02 安裝殘留的 search_path）──────────────────
try {
  for (const [r, attrs] of [
    ["yy_identity_owner", "NOLOGIN"], ["yy_identity_svc", "LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS"],
    ["yy_identity_keyread", "NOLOGIN"], ["yy_app", "LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS"],
    ["yy_owner", "NOLOGIN"], ["yy_media_publisher", "NOLOGIN NOINHERIT"],
    ["yy_media_entry_publish", "LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS"],
    ["yy_media_entry_takedown", "LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS"],
  ]) {
    if (!(await root.query(`SELECT 1 FROM pg_roles WHERE rolname=$1`, [r])).rowCount) await root.query(`CREATE ROLE ${r} ${attrs}`);
  }
  for (const [r, p] of Object.entries(PW)) {
    await root.query(`ALTER ROLE ${r} PASSWORD '${p}'`);
    await root.query(`ALTER ROLE ${r} SET TimeZone = 'UTC'`);
    await root.query(`ALTER ROLE ${r} SET default_transaction_isolation = 'read committed'`);
    await root.query(`ALTER ROLE ${r} SET statement_timeout = '5s'`); // 部署設定：有界等待（H02 txn_guard 要求）
  }
  await root.query(`CREATE SCHEMA identity AUTHORIZATION yy_identity_owner`);
  await root.query(`REVOKE ALL ON SCHEMA identity FROM PUBLIC`);
  await root.query(`GRANT USAGE ON SCHEMA public TO yy_app`);
  await root.query(`GRANT CREATE, USAGE ON SCHEMA public TO yy_owner`);
  await root.query(`GRANT yy_media_publisher TO yy_owner`);
  await root.query(`GRANT CREATE ON SCHEMA public TO yy_media_publisher`);
  const a = await connect(ADMIN);
  await a.query(`SET TimeZone = 'UTC'; SET ROLE yy_identity_owner`);
  await a.query(`SELECT set_config('identity.deployment_env', 'ci', false)`);
  for (const f of ["h02-b.sql", "h02-c.sql", "h02-d.sql", "h02-e.sql", "h02-f.sql", "h02-g.sql", "h02-i.sql", "h02-k.sql", "h02-l.sql"]) await a.query(sql(idDir, f));
  const b = await connect(ADMIN);
  await b.query(`SET TimeZone = 'UTC'; SET ROLE yy_owner`);
  for (const f of ["r4.sql", "r5.sql", "r6.sql"]) await b.query(sql(here, f));
  await a.query(sql(idDir, "h02-j.sql"));
  await b.query(sql(here, "r7-h02.sql"));
  await root.query(`REVOKE CREATE ON SCHEMA public FROM yy_media_publisher`);
  await root.query(`INSERT INTO "site_media_settings" (id, environment) VALUES (true, 'ci') ON CONFLICT DO NOTHING`);
  check(true, "ID-00 同一資料庫：H02 鏈 b..i（yy_identity_owner）＋Hero 鏈 r4..r6（yy_owner）＋h02-j＋r7，各自新連線安裝，安裝時自我檢查全部通過");
} catch (e) {
  check(false, "ID-00 安裝", msg(e));
  for (const [s, n] of results) console.log(`${s} ${n}`);
  process.exit(1);
}

// 連線：每個角色用自己的登入憑證
const idOwner = await connect(ADMIN);
await idOwner.query(`SET TimeZone = 'UTC'; SET ROLE yy_identity_owner`);
const heroOwner = await connect(ADMIN);
await heroOwner.query(`SET TimeZone = 'UTC'; SET ROLE yy_owner`);
const svc = await connect(urlAs("yy_identity_svc"));
const app = await connect(urlAs("yy_app"));
const pubConn = () => connect(urlAs("yy_media_entry_publish"));
const pub = await pubConn();
const td = await connect(urlAs("yy_media_entry_takedown"));

// ── 1. NOINHERIT 有效權限（S5）：以實際登入角色斷言，再實際呼叫 ─────────────────────────
{
  const who = (await pub.query(`SELECT session_user s, current_user c, (SELECT rolinherit FROM pg_roles WHERE rolname=session_user) inh`)).rows[0];
  const f = async (c, sig) => (await c.query(`SELECT has_function_privilege(session_user, $1, 'EXECUTE') ok`, [sig])).rows[0].ok;
  const has = {
    v7pub: await f(pub, "site_media_entry_v7_publish(text,text,jsonb,text,text,integer,integer,jsonb,text)").catch(() => "ERR"),
    check: await f(pub, "identity.entry_token_check_v1(text,text,jsonb,text,text,text,jsonb)").catch(() => false),
    consume: await f(pub, "site_media_consume_entry_token(jsonb)"),
    oldPub: await f(pub, "site_media_publish(text,text,integer,integer,jsonb,text,text,text)"),
    tdV7: await f(td, "site_media_entry_v7_takedown(text,text,jsonb,text,integer,text)").catch(() => "ERR"),
    tdOld: await f(td, "site_media_takedown(text,integer,text,text,text)").catch(() => false),
  };
  check(who.s === "yy_media_entry_publish" && who.inh === false && has.v7pub === true && has.check === false && has.consume === false && has.oldPub === false
    && has.tdV7 === true && has.tdOld === false,
    "ID-01 實際 NOINHERIT 入口登入：只直接擁有 v7 入口 EXECUTE；舊獨立消耗、舊業務入口、H02 核對函式一律無權", JSON.stringify({ who, has }));
  const e1 = await errOf(pub.query(`SELECT site_media_consume_entry_token('{}'::jsonb)`));
  const e2 = await errOf(td.query(`SELECT * FROM site_media_takedown('home.hero', 0, 'a', 'user:x', 'r')`));
  const e3 = await errOf(app.query(`SELECT * FROM site_media_entry_v7_publish('k','x','{}'::jsonb,'home.hero','v',0,0,'{}'::jsonb,'a')`));
  const e4 = await errOf(svc.query(`SELECT * FROM identity.entry_token_check_v1('k','x','{}'::jsonb,'publish','a','t','{}'::jsonb)`));
  check([e1, e2, e3, e4].every((e) => e?.code === "42501"), "ID-02 實際呼叫：入口角色呼叫舊入口、yy_app 呼叫 v7、H02 服務帳號呼叫接合核對 → 42501", [e1, e2, e3, e4].map(msg).join(" | "));
}

// ── 合成資料 ─────────────────────────────────────────────────────────────────
const H = (c) => c.repeat(64);
const P = "stf_PPPPPPPPPPPPPPPP", A = "stf_AAAAAAAAAAAAAAAA", V = "stf_VVVVVVVVVVVVVVVV", D = "stf_DDDDDDDDDDDDDDDD";
const SESS = H("a"), CSRF = H("b"), SD = H("d"), CD = H("e");
const keys = {};
const newKey = async (kid) => {
  const k = generateKeyPairSync("ed25519").publicKey.export({ format: "jwk" }).x;
  await idOwner.query(`INSERT INTO identity.token_signing_key(kid, public_key, activated_at) VALUES ($1, $2, (now() AT TIME ZONE 'UTC') - interval '1 minute')`, [kid, k]);
  keys[kid] = k;
};
let KID = "h02-ici-key1";
let nIntent = 0, nVer = 0;
async function grant(action, target, params, sess, ttl = "5 minutes") {
  const id = `int_id${String(++nIntent).padStart(14, "0")}`;
  await idOwner.query(
    `WITH t AS (SELECT clock_timestamp() AT TIME ZONE 'UTC' AS at)
     INSERT INTO identity.op_intent(id, session_hash, actor, env, action, target, params, digest, created_at, expires_at, confirmed_at)
     SELECT $1, s.id_hash, s.staff_id, identity.deployment_env(), $3, $4, jsonb_strip_nulls($5::jsonb),
            identity.op_digest_v1($1, identity.deployment_env(), s.id_hash, s.staff_id, $3, $4, $5::jsonb, NULL, 1), t.at, t.at + $6::interval, t.at
       FROM identity.staff_session s, t WHERE s.id_hash = $2`, [id, sess, action, target, JSON.stringify(params), ttl]);
  const r = await idOwner.query(
    `INSERT INTO identity.step_up_grant(session_hash, op_digest, created_at, expires_at, intent_id, credential_id, challenge_hash)
     SELECT s.id_hash, i.digest, i.created_at, i.expires_at, i.id, s.credential_id, encode(sha256(convert_to(i.id, 'UTF8')), 'hex')
       FROM identity.op_intent i JOIN identity.staff_session s ON s.id_hash = i.session_hash WHERE i.id = $1 RETURNING id`, [id]);
  return String(r.rows[0].id);
}
async function issue(op, params, sess = SESS, csrf = CSRF) {
  const gid = await grant(`content.hero.${op}`, "home.hero", params, sess);
  const r = (await svc.query(`SELECT * FROM identity.service_token_issue($1,$2,$3,$4,'home.hero',$5::jsonb,$6,$7)`,
    [sess, csrf, gid, op, JSON.stringify(params), KID, keys[KID]])).rows[0];
  if (!r.ok) throw new Error(`issue refused: ${r.reason}`);
  return { iss: r.iss, aud: r.aud, env: r.env, op: r.op, req: r.req, sid: r.sid, sub: r.sub, amr: ["webauthn", "uv"],
    authAt: Number(r.auth_at), iat: Number(r.iat), exp: Number(r.exp), jti: r.jti };
}
const slot = async () => (await root.query(`SELECT "lockVersion" l, "publishGeneration" g FROM "site_media_slots" WHERE "slotKey"='home.hero'`)).rows[0];
async function mkVersion() {
  // 每個槽位同時只能有一個送審版本：先把前一個未發布的送審版本標為 superseded（等同編輯者改送新版本）
  await app.query(`UPDATE "site_media_versions" SET status='superseded' WHERE "slotKey"='home.hero' AND status='submitted'`);
  const n = ++nVer;
  const hash = (n.toString(16).padStart(4, "0") + "e".repeat(60)).slice(0, 64);
  await app.query(`INSERT INTO "media_assets"(id,"storageKey","fileHash","mimeType","byteSize",width,height,"hasAlpha","createdBy")
                   VALUES ($1,$2,$3,'image/webp',100,1600,1000,true,'admin-key:request:id')`, [`a${n}`, `a${n}.webp`, hash]);
  await app.query(`UPDATE "media_assets" SET provenance='verified',"provenanceRef"='WO-ID',"verifiedBy"='user:qa',"verifiedAt"=now() WHERE id=$1`, [`a${n}`]);
  await app.query(`INSERT INTO "site_media_versions"(id,"slotKey",revision,"assetId","assetHash","contractVersion",alt,metadata,"contentHash",status,"createdBy")
                   VALUES ($1,'home.hero',$2,$3,$4,'hero-slot/v1','鑽戒','{"cx":0.5}',$5,'submitted','admin-key:request:id')`,
    [`v${n}`, n * 10, `a${n}`, hash, ("c" + n.toString(16)).padEnd(64, "0")]);
  return { id: `v${n}`, contentHash: ("c" + n.toString(16)).padEnd(64, "0") };
}
const approval = (v, gen) => JSON.stringify({ action: "publish", slotKey: "home.hero", targetVersionId: v.id, contentHash: v.contentHash,
  generation: gen, environment: "ci", keyId: "key-id", nonce: "id-" + Math.random().toString(36).slice(2).padEnd(16, "x"),
  approver: "gpt-director", decisionRef: "WO-ID", issuedAt: new Date(Date.now() - 60e3).toISOString(),
  expiresAt: new Date(Date.now() + 86400e3).toISOString(), signature: "A".repeat(86) + "==" });
let nApr = 0;
/** Prepare one publish: new submitted version, current slot state, an issued token. */
async function preparePublish() {
  const v = await mkVersion();
  const s = await slot();
  const aid = `apr_id${++nApr}`;
  const params = { version: v.id, lock: String(s.l), generation: String(s.g), approval: aid };
  const t = await issue("publish", params);
  return { v, s, aid, t, kid: KID, args: (tok = t) => [keys[KID], JSON.stringify(tok), v.id, s.l, s.g, approval(v, s.g), aid] };
}
const V7PUB = (kid) => `SELECT * FROM site_media_entry_v7_publish('${kid}', $1, $2::jsonb, 'home.hero', $3, $4, $5, $6::jsonb, $7)`;
const used = async () => (await root.query(`SELECT (SELECT count(*) FROM site_media_entry_token_uses)::int u, (SELECT count(*) FROM site_media_entry_executions)::int x`)).rows[0];

try {
  await idOwner.query(`INSERT INTO identity.staff(id,display_name,created_by) VALUES ($1,'ID 合成 A','bootstrap:offline'),($2,'ID 合成 V','bootstrap:offline'),($3,'ID 合成 P','bootstrap:offline'),($4,'ID 合成 D','bootstrap:offline')`, [A, V, P, D]);
  await idOwner.query(`INSERT INTO identity.staff_credential(id,staff_id,credential_id,public_key,algorithm) VALUES ('crd_PPPPPPPPPPPPPPPP',$1,'idCredPPPPPPPPPPPPPP',decode(repeat('01',64),'hex'),-8),('crd_DDDDDDDDDDDDDDDD',$2,'idCredDDDDDDDDDDDDDD',decode(repeat('02',64),'hex'),-8)`, [P, D]);
  for (const [id, s, r, by, ap] of [["grt_idAAAAAAAAAAAAAA", A, "identity_admin", "bootstrap:offline", null], ["grt_idVVVVVVVVVVVVVV", V, "identity_approver", "bootstrap:offline", null],
                                     ["grt_idPPPPPPPPPPPPPP", P, "content_publisher", `user:${A}`, `user:${V}`], ["grt_idDDDDDDDDDDDDDD", D, "content_takedown", `user:${A}`, `user:${V}`]])
    await idOwner.query(`INSERT INTO identity.staff_role(id,staff_id,role_key,granted_by,approved_by) VALUES ($1,$2,$3,$4,$5)`, [id, s, r, by, ap]);
  await idOwner.query(`INSERT INTO identity.staff_session(id_hash,staff_id,credential_id,absolute_expires_at,csrf_hash) VALUES ($1,$2,'crd_PPPPPPPPPPPPPPPP',(now() AT TIME ZONE 'UTC') + interval '1 hour',$3),($4,$5,'crd_DDDDDDDDDDDDDDDD',(now() AT TIME ZONE 'UTC') + interval '1 hour',$6)`, [SESS, P, CSRF, SD, D, CD]);
  await newKey("h02-ici-key1");
  await heroOwner.query(`INSERT INTO "site_media_approval_keys"("keyId","publicKey","activatedAt") VALUES ('key-id','MCowBQYDK2VwAyEA',(now() AT TIME ZONE 'UTC') - interval '1 hour')`);
  await app.query(`SELECT site_media_ensure_slot('home.hero')`);
  check(true, "ID-03 合成資料：員工 4 位（含發布者、撤下者）、passkey、session、角色、簽發鑰匙、Hero 槽位與核定鑰匙");

  // ── 2. 並行重放：8 個獨立連線同時送同一張權杖 → 恰 1 次成功 ──────────────────────────
  {
    const p = await preparePublish();
    const conns = await Promise.all(Array.from({ length: 8 }, () => pubConn()));
    const before = await used();
    const outs = await Promise.all(conns.map((c) => c.query(V7PUB(p.kid), p.args()).then(() => "ok", (e) => e)));
    const after = await used();
    const okN = outs.filter((o) => o === "ok").length;
    const replays = outs.filter((o) => o !== "ok" && /replay/.test(o.message)).length;
    check(okN === 1 && replays === 7 && after.u - before.u === 1 && after.x - before.x === 1,
      "ID-10 並行重放：8 條獨立入口連線同時送同一張權杖 → 恰 1 次成功、7 次 token replay；消耗與稽核各只多 1 列",
      `ok=${okN} replay=${replays} ${JSON.stringify(outs.filter((o) => o !== "ok").map(msg).slice(0, 2))}`);
    for (const c of conns) await c.end().catch(() => undefined);
  }

  // ── 3. 撤銷雙向競態（鑰匙）──────────────────────────────────────────────────
  {
    // 入口先：入口交易持有簽發鑰匙列的共享鎖 → 撤銷要等；入口提交後撤銷才生效
    const p = await preparePublish();
    const e = await pubConn();
    await e.query("BEGIN");
    await e.query(V7PUB(p.kid), p.args());
    const rv = await connect(ADMIN);
    await rv.query(`SET ROLE yy_identity_owner; SET lock_timeout = '800ms'`);
    const blocked = await errOf(rv.query(`UPDATE identity.token_signing_key SET revoked_at = now() AT TIME ZONE 'UTC' WHERE kid=$1`, [p.kid]));
    await e.query("COMMIT");
    const q = await preparePublish(); // 同一把鑰匙（尚未撤銷）簽出另一張未用權杖（每個槽位同時只能有一個送審版本，故在 p 提交後才建）
    const done = await errOf(rv.query(`UPDATE identity.token_signing_key SET revoked_at = now() AT TIME ZONE 'UTC' WHERE kid=$1`, [p.kid]));
    const ex = (await root.query(`SELECT count(*)::int n FROM site_media_entry_executions WHERE jti=$1`, [p.t.jti])).rows[0].n;
    check(blocked?.code === "55P03" && done === null && ex === 1,
      "ID-11 入口先：入口交易持有簽發鑰匙共享鎖時，撤鑰被擋（lock_timeout 55P03）；入口提交後撤鑰成功，那次發布屬撤銷前合法完成且有稽核", `${msg(blocked)} | ${msg(done)} | ${ex}`);
    // 撤銷先：已提交的撤鑰 → 之後同一把鑰匙簽的未用權杖被拒，jti 未消耗
    const before = await used();
    const late = await errOf(pub.query(V7PUB(q.kid), q.args()));
    const after = await used();
    check(/key_revoked/.test(late?.message ?? "") && after.u === before.u,
      "ID-12 撤銷先：撤鑰提交後，同鑰匙簽出的未用權杖 → key_revoked，jti 未消耗", msg(late));
    KID = "h02-ici-key2";
    await newKey(KID);
  }

  // ── 4. 撤銷雙向競態（員工停權）─────────────────────────────────────────────────
  {
    const p = await preparePublish();
    const e = await pubConn();
    await e.query("BEGIN");
    await e.query(V7PUB(p.kid), p.args());
    const sv = await connect(ADMIN);
    await sv.query(`SET ROLE yy_identity_owner; SET lock_timeout = '800ms'`);
    const blocked = await errOf(sv.query(`UPDATE identity.staff SET status='suspended' WHERE id=$1`, [P]));
    await e.query("ROLLBACK");
    const before = await used();
    const okAfter = await errOf(sv.query(`UPDATE identity.staff SET status='suspended' WHERE id=$1`, [P]));
    const late = await errOf(pub.query(V7PUB(p.kid), p.args()));
    const after = await used();
    check(blocked?.code === "55P03" && okAfter === null && /staff_inactive|session_invalid|security_epoch/.test(late?.message ?? "") && after.u === before.u,
      "ID-13 停權競態：入口交易持有員工共享鎖時停權被擋；入口回滾後停權生效，同一張權杖再送被拒（未消耗）", `${msg(blocked)} | ${msg(late)}`);
    await idOwner.query(`UPDATE identity.staff SET status='active' WHERE id=$1`, [P]);
  }

  // ── 5. 入口交易回滾 = 零副作用；回應遺失查詢 ───────────────────────────────────────
  {
    // 停權再復職會讓舊 session／授權世代失效：重建 session
    await idOwner.query(`UPDATE identity.staff_session SET revoked_at = now() AT TIME ZONE 'UTC', revoke_reason = 'admin_revoke' WHERE id_hash=$1 AND revoked_at IS NULL`, [SESS]);
    const NS = H("f"), NC = H("9");
    await idOwner.query(`INSERT INTO identity.staff_session(id_hash,staff_id,credential_id,absolute_expires_at,csrf_hash) VALUES ($1,$2,'crd_PPPPPPPPPPPPPPPP',(now() AT TIME ZONE 'UTC') + interval '1 hour',$3)`, [NS, P, NC]);
    SESS_ = NS; CSRF_ = NC;
  }
} catch (e) {
  check(false, "ID-9x 未預期例外（後續項目未執行）", msg(e) + "\n" + e.stack);
}
var SESS_, CSRF_;

try {
  if (SESS_) {
    const issueN = (op, params) => issue(op, params, SESS_, CSRF_);
    const prep = async () => {
      const v = await mkVersion();
      const s = await slot();
      const aid = `apr_id${++nApr}`;
      const t = await issueN("publish", { version: v.id, lock: String(s.l), generation: String(s.g), approval: aid });
      return { t, args: (tok = t) => [keys[KID], JSON.stringify(tok), v.id, s.l, s.g, approval(v, s.g), aid] };
    };
    const p = await prep();
    const e = await pubConn();
    const before = await used();
    await e.query("BEGIN");
    await e.query(V7PUB(KID), p.args());
    const stOpen = (await pub.query(`SELECT * FROM site_media_entry_status($1)`, [p.t.jti])).rows[0];
    await e.query("ROLLBACK");
    const st1 = (await pub.query(`SELECT * FROM site_media_entry_status($1)`, [p.t.jti])).rows[0];
    const mid = await used();
    await pub.query(V7PUB(KID), p.args());
    const st2 = (await pub.query(`SELECT * FROM site_media_entry_status($1)`, [p.t.jti])).rows[0];
    const st3 = (await td.query(`SELECT * FROM site_media_entry_status($1)`, [p.t.jti])).rows[0];
    check(mid.u === before.u && mid.x === before.x && stOpen.state === "in_progress" && st1.state === "not_consumed" && st2.state === "executed" && st3.state === "unknown",
      "ID-14 入口交易未提交時查詢為 in_progress（結果不確定、不得重送）；回滾（例如回應前程序崩潰）→ 消耗、業務、稽核全部回滾，查詢為 not_consumed，可原樣重試同一 jti；成功後本角色查得 executed，他角色只得 unknown",
      JSON.stringify({ before, mid, stOpen, st1, st2, st3 }));

    // ── 6. 等鎖跨過權杖到期：鎖後以實際時間判定，無寬限 ─────────────────────────────
    const q = await prep();
    const waitMs = q.t.exp * 1000 - Date.now() - 1500;
    console.log(`（ID-15 等待權杖接近到期 ${Math.max(0, Math.round(waitMs / 1000))} 秒）`);
    if (waitMs > 0) await sleep(waitMs);
    const holder = await connect(ADMIN);
    await holder.query(`SET ROLE yy_owner`);
    await holder.query("BEGIN");
    await holder.query(`SELECT 1 FROM "site_media_slots" WHERE "slotKey"='home.hero' FOR UPDATE`);
    const pending = errOf(pub.query(V7PUB(KID), q.args()));
    await sleep(2500);
    await holder.query("COMMIT");
    const late = await pending;
    const after = await used();
    const st = (await pub.query(`SELECT * FROM site_media_entry_status($1)`, [q.t.jti])).rows[0];
    check(/expired|valid/.test(late?.message ?? "") && st.state !== "executed",
      "ID-15 等鎖跨過到期：入口在到期前 1.5 秒開始、被槽位鎖擋到到期之後 → 取得鎖後以實際時間判定為過期並拒絕（沒有 30 秒寬限），jti 未消耗",
      `${msg(late)} ${JSON.stringify(st)} ${JSON.stringify(after)}`);

    // ── 6b. Codex 審查 #5：回應遺失查詢帶權杖 exp → 未消耗且已過期回 expired ──────────────
    const stExp = (await pub.query(`SELECT * FROM site_media_entry_status($1)`, [q.t.jti])).rows[0];
    const stOther = (await td.query(`SELECT * FROM site_media_entry_status($1)`, [q.t.jti])).rows[0];
    const stNone = (await pub.query(`SELECT * FROM site_media_entry_status($1)`, ["f".repeat(32)])).rows[0];
    const oldSig = await errOf(pub.query(`SELECT * FROM site_media_entry_status($1, now())`, [q.t.jti]));
    check(stExp.state === "expired" && stOther.state === "unknown" && stNone.state === "unknown" && oldSig?.code === "42883",
      "ID-25 IC-R02 狀態查詢以 H02 簽發紀錄判定到期（不收呼叫端 exp）：未消耗且已過期 → expired；他角色查同一 jti、或不存在的 jti → unknown；舊 (jti, exp) 簽名已移除",
      JSON.stringify({ stExp, stOther, stNone, oldSig: msg(oldSig) }));

    // ── 6c. Codex 審查 #1：目前已發布版本的列鎖也在期限判斷之前取得 ────────────────────────
    const q2 = await prep();
    const waitMs2 = q2.t.exp * 1000 - Date.now() - 1500;
    console.log(`（ID-24 等待權杖接近到期 ${Math.max(0, Math.round(waitMs2 / 1000))} 秒）`);
    if (waitMs2 > 0) await sleep(waitMs2);
    const holder2 = await connect(ADMIN);
    await holder2.query(`SET ROLE yy_owner`);
    await holder2.query("BEGIN");
    const pubVer = (await holder2.query(`SELECT v.id FROM "site_media_versions" v JOIN "site_media_slots" s ON s."publishedVersionId" = v.id
      WHERE s."slotKey"='home.hero' FOR UPDATE OF v`)).rows[0]?.id;
    const pending2 = errOf(pub.query(V7PUB(KID), q2.args()));
    await sleep(2500);
    await holder2.query("COMMIT");
    const late2 = await pending2;
    const st24 = (await pub.query(`SELECT * FROM site_media_entry_status($1)`, [q2.t.jti])).rows[0];
    check(Boolean(pubVer) && /expired|valid/.test(late2?.message ?? "") && st24.state !== "executed",
      "ID-24 等「目前已發布版本」列鎖跨過到期 → 入口先鎖齊（含將被改 superseded 的版本）才判斷期限，判定過期並拒絕，jti 未消耗",
      `${pubVer} ${msg(late2)} ${JSON.stringify(st24)}`);

    // ── 6d. Codex 審查 #6：入口 statement_timeout 必須 ≤ 5s ─────────────────────────────
    const q3 = await prep();
    const slow = await pubConn();
    await slow.query(`SET statement_timeout = '6s'`);
    const u3 = await used();
    const e6 = await errOf(slow.query(V7PUB(KID), q3.args()));
    const u3b = await used();
    check(/statement_timeout/.test(e6?.message ?? "") && u3.u === u3b.u,
      "ID-26 契約 statement_timeout ≤ 5s：呼叫端設 6s → 入口拒絕（P0403），權杖未消耗", `${msg(e6)} ${JSON.stringify({ u3, u3b })}`);

    // ── 6e. Codex 審查 #2：核定鑰匙在入口交易開始後才退役 → L10 後以實際時間重驗擋下 ────────
    await heroOwner.query(`INSERT INTO "site_media_approval_keys"("keyId","publicKey","activatedAt") VALUES ('key-id2','MCowBQYDK2VwAyEB',(now() AT TIME ZONE 'UTC') - interval '1 hour')`);
    const v4 = await mkVersion();
    const s4 = await slot();
    const aid4 = `apr_id${++nApr}`;
    const t4 = await issueN("publish", { version: v4.id, lock: String(s4.l), generation: String(s4.g), approval: aid4 });
    const appr4 = JSON.stringify({ ...JSON.parse(approval(v4, s4.g)), keyId: "key-id2" });
    const e4c = await pubConn();
    await e4c.query("BEGIN");
    await e4c.query("SELECT 1");                       // 交易起點（now() 固定於此）
    await heroOwner.query(`SELECT site_media_set_key_status('key-id2', 'retire')`);
    const e4 = await errOf(e4c.query(V7PUB(KID), [keys[KID], JSON.stringify(t4), v4.id, s4.l, s4.g, appr4, aid4]));
    await e4c.query("ROLLBACK");
    const st27 = (await pub.query(`SELECT * FROM site_media_entry_status($1)`, [t4.jti])).rows[0];
    check(/approval key revoked or retired/.test(e4?.message ?? "") && st27.state === "not_consumed",
      "ID-27 核定鑰匙在入口交易開始後才退役（r5 以交易起點 now() 判斷會放行）→ L10 後以實際時間重驗拒絕，jti 未消耗",
      `${msg(e4)} ${JSON.stringify(st27)}`);

    // ── 6f. Codex 審查 #4：每筆入口交易只處理一次業務操作 ───────────────────────────────
    const q5 = await prep();
    const one = await pubConn();
    const u5 = await used();
    await one.query("BEGIN");
    const first = await errOf(one.query(V7PUB(KID), q5.args()));
    const second = await errOf(one.query(V7PUB(KID), q5.args()));
    await one.query("ROLLBACK");
    const u5b = await used();
    const retry = await errOf(pub.query(V7PUB(KID), q5.args()));
    check(first === null && /one entry operation per transaction/.test(second?.message ?? "") && u5.u === u5b.u && retry === null,
      "ID-29 同一交易第二次呼叫入口 → 拒絕（one entry operation per transaction，不是等鎖或死結）；整筆回滾零副作用，同一 jti 之後可單獨成功",
      `${msg(first)} | ${msg(second)} | ${msg(retry)} ${JSON.stringify({ u5, u5b })}`);

    // ── 6g. 並行交易：發布持有槽位鎖時撤下等待，之後以樂觀鎖失敗結束（沒有死結）──────────────
    const q6 = await prep();
    const s6 = await slot();
    const r6 = "並行驗收：撤下";
    const t6 = await issue("takedown", { lock: String(s6.l), reason: r6 }, SD, CD);
    const c6 = await pubConn();
    await c6.query("BEGIN");
    await c6.query(V7PUB(KID), q6.args());
    let tdDone = false;
    const pTd = errOf(td.query(`SELECT * FROM site_media_entry_v7_takedown('${KID}', $1, $2::jsonb, 'home.hero', $3, $4)`,
      [keys[KID], JSON.stringify(t6), s6.l, r6])).then((x) => { tdDone = true; return x; });
    await sleep(700);
    const tdWaited = !tdDone;
    await c6.query("COMMIT");
    const eTd = await pTd;
    const st6 = (await td.query(`SELECT * FROM site_media_entry_status($1)`, [t6.jti])).rows[0];
    check(tdWaited && eTd !== null && eTd.code !== "40P01" && /P0409|P0422/.test(eTd.code ?? "") && st6.state === "not_consumed",
      "ID-30 並行入口交易（發布 vs 撤下，同一槽位）：撤下等待發布提交，再以槽位已變結束（非 40P01 死結）；撤下權杖未消耗，可查詢後重新確認",
      `${tdWaited} ${msg(eTd)} ${JSON.stringify(st6)}`);

    // ── 6h. IC-R01：authAt 必須等於原始確認時間 ─────────────────────────────────────
    const q7 = await prep();
    const eAuth = await errOf(pub.query(V7PUB(KID), q7.args({ ...q7.t, authAt: q7.t.authAt - 1 })));
    check(/auth_at_mismatch/.test(eAuth?.message ?? ""),
      "ID-31 IC-R01：權杖 authAt 與原始授權確認時間不符（即使仍在 600 秒內）→ auth_at_mismatch 拒絕", msg(eAuth));
    // q7 的送審版本留給後續（下一次 mkVersion 會改 superseded）

    // ── 7. 撤下：角色分權＋actor＝本人 ────────────────────────────────────────────
    const s = await slot();
    const reason = "緊急撤下：ID 驗收";
    const t7 = await issue("takedown", { lock: String(s.l), reason }, SD, CD);
    const wrongRole = await errOf(pub.query(`SELECT * FROM site_media_entry_v7_takedown('${KID}', $1, $2::jsonb, 'home.hero', $3, $4)`, [keys[KID], JSON.stringify(t7), s.l, reason]));
    const r = (await td.query(`SELECT * FROM site_media_entry_v7_takedown('${KID}', $1, $2::jsonb, 'home.hero', $3, $4)`, [keys[KID], JSON.stringify(t7), s.l, reason])).rows[0];
    const au = (await root.query(`SELECT actor, action FROM site_media_audit WHERE id=$1`, [r.auditId])).rows[0];
    check(wrongRole?.code === "42501" && au?.actor === `user:${D}` && au.action === "taken_down",
      "ID-16 撤下：發布入口登入不能呼叫撤下入口（42501）；撤下入口以撤下者本人權杖成功，actor＝本人", `${msg(wrongRole)} ${JSON.stringify(au)}`);
  }
  // ── 8. h02-k（IA-R03）：單調安全世代——時間戳看不出、計數器擋得住 ───────────────────────
  if (SESS_) {
    await idOwner.query(`INSERT INTO identity.staff_role(id,staff_id,role_key,granted_by,approved_by) VALUES ('grt_idPeditorXXXXXXX',$1,'content_editor',$2,NULL)`, [P, `user:${A}`]);
    const s = await slot();
    const v = await mkVersion();
    const gid = await grant("content.hero.publish", "home.hero", { version: v.id, lock: String(s.l), generation: String(s.g), approval: "apr_idK" }, SESS_);
    // 離線擁有者撤掉 P 的另一個角色，但把撤銷時間寫成一天前：時間戳安全世代（greatest(...) > created_at）看不出變動
    await idOwner.query(`UPDATE identity.staff_role SET revoked_at = (now() AT TIME ZONE 'UTC') - interval '1 day', revoked_by = 'bootstrap:offline' WHERE id='grt_idPeditorXXXXXXX'`);
    const epochOk = (await idOwner.query(`SELECT identity.staff_security_epoch($1) <= g.created_at ok FROM identity.step_up_grant g WHERE g.id=$2`, [P, gid])).rows[0].ok;
    const r = (await svc.query(`SELECT * FROM identity.service_token_issue($1,$2,$3,'publish','home.hero',$4::jsonb,$5,$6)`,
      [SESS_, CSRF_, gid, JSON.stringify({ version: v.id, lock: String(s.l), generation: String(s.g), approval: "apr_idK" }), KID, keys[KID]])).rows[0];
    const reason = (await idOwner.query(`SELECT detail->>'reason' r FROM identity.audit WHERE action='content.hero.publish' ORDER BY id DESC LIMIT 1`)).rows[0]?.r;
    check(epochOk === true && r.ok === false && reason === "step_up_stale",
      "ID-20 IA-R03：撤銷時間與授權單時間無法區分先後（時間戳世代判定「未變」）→ 單調計數器仍判定授權單過期（step_up_stale），不依賴時鐘精度",
      JSON.stringify({ epochOk, ok: r.ok, reason }));
  }

  // ── 9. h02-k（IA-R02）：最後一位核准者——兩條連線同時撤銷兩位核准者 ──────────────────────
  {
    const A2 = "stf_BBBBBBBBBBBBBBBB", V2 = "stf_WWWWWWWWWWWWWWWW";
    const SA = H("1"), CA = H("2"), SA2 = H("3"), CA2 = H("4");
    await idOwner.query(`INSERT INTO identity.staff(id,display_name,created_by) VALUES ($1,'ID 合成 A2','bootstrap:offline'),($2,'ID 合成 V2','bootstrap:offline')`, [A2, V2]);
    await idOwner.query(`INSERT INTO identity.staff_credential(id,staff_id,credential_id,public_key,algorithm) VALUES
      ('crd_AAAAAAAAAAAAAAAA',$1,'idCredAAAAAAAAAAAAAA',decode(repeat('03',64),'hex'),-8),('crd_BBBBBBBBBBBBBBBB',$2,'idCredBBBBBBBBBBBBBB',decode(repeat('04',64),'hex'),-8)`, [A, A2]);
    await idOwner.query(`INSERT INTO identity.staff_role(id,staff_id,role_key,granted_by,approved_by) VALUES ('grt_idBBBBBBBBBBBBBB',$1,'identity_admin',$3,$4),('grt_idWWWWWWWWWWWWWW',$2,'identity_approver',$3,$4)`, [A2, V2, `user:${A}`, `user:${V}`]);
    await idOwner.query(`INSERT INTO identity.staff_session(id_hash,staff_id,credential_id,absolute_expires_at,csrf_hash) VALUES
      ($1,$2,'crd_AAAAAAAAAAAAAAAA',(now() AT TIME ZONE 'UTC') + interval '1 hour',$3),($4,$5,'crd_BBBBBBBBBBBBBBBB',(now() AT TIME ZONE 'UTC') + interval '1 hour',$6)`, [SA, A, CA, SA2, A2, CA2]);
    const g1 = await grant("identity.role.revoke", V, { role_key: "identity_approver" }, SA);
    const g2 = await grant("identity.role.revoke", V2, { role_key: "identity_approver" }, SA2);
    const c1 = await connect(urlAs("yy_identity_svc"));
    const c2 = await connect(urlAs("yy_identity_svc"));
    await c1.query("BEGIN");
    const r1 = (await c1.query(`SELECT * FROM identity.staff_role_revoke($1,$2,$3,'identity_approver',$4)`, [SA, CA, V, g1])).rows[0];
    let r2done = false;
    const p2 = c2.query(`SELECT * FROM identity.staff_role_revoke($1,$2,$3,'identity_approver',$4)`, [SA2, CA2, V2, g2]).then((x) => { r2done = true; return x.rows[0]; }, (e) => { r2done = true; return e; });
    await sleep(700);
    const waited = !r2done;
    await c1.query("COMMIT");
    const r2 = await p2;
    const holders = (await idOwner.query(`SELECT identity.critical_role_holders('identity_approver') n`)).rows[0].n;
    check(r1.ok === true && waited && r2?.ok === false && r2.reason === "last_holder" && Number(holders) === 1,
      "ID-21 IA-R02：兩位管理者同時各撤一位核准者 → 第二筆等第一筆提交後重新計數，得 last_holder；核准者恰剩 1 位（不會同時被撤光）",
      JSON.stringify({ r1, waited, r2: r2?.reason ?? msg(r2), holders }));

    // 線上停權最後一位核准者 → 提交時的延後檢查擋下（check_violation），狀態不變
    const g3 = await grant("identity.staff.suspended", V2, {}, SA);
    const e3 = await errOf(svc.query(`SELECT * FROM identity.staff_set_status($1,$2,$3,'suspended',$4)`, [SA, CA, V2, g3]));
    const st = (await idOwner.query(`SELECT status FROM identity.staff WHERE id=$1`, [V2])).rows[0].status;
    check(e3?.code === "23514" && /last active holder/.test(e3.message) && st === "active",
      "ID-22 IA-R02：線上停權最後一位核准者 → 提交時延後檢查拒絕（23514），整筆回滾，對方仍為 active", `${msg(e3)} ${st}`);

    // ── 9b. Codex 審查 #1／IC-R03：staff_role_revoke 等列鎖期間授權單或 session 到期 → 鎖後重驗拒絕 ──────
    {
      await idOwner.query(`INSERT INTO identity.staff_role(id,staff_id,role_key,granted_by,approved_by) VALUES ('grt_id28editorXXXXXX',$1,'content_editor',$2,NULL)`, [P, `user:${A}`]);
      const holdAndRevoke = async (sess, csrf, gid) => {
        const h = await connect(ADMIN);
        await h.query(`SET ROLE yy_identity_owner`);
        await h.query("BEGIN");
        await h.query(`SELECT 1 FROM identity.staff_role WHERE id='grt_id28editorXXXXXX' FOR UPDATE`);
        const c = await connect(urlAs("yy_identity_svc"));
        const pend = errOf(c.query(`SELECT * FROM identity.staff_role_revoke($1,$2,$3,'content_editor',$4)`, [sess, csrf, P, gid]));
        await sleep(2200);
        await h.query("COMMIT");
        return pend;
      };
      // (a) 授權單 1.5 秒後到期（隔離庫短時效合成資料；不改正式期限）
      const gShort = await grant("identity.role.revoke", P, { role_key: "content_editor" }, SA, "1.5 seconds");
      const ea = await holdAndRevoke(SA, CA, gShort);
      // (b) session 1.5 秒後絕對到期
      const S9 = H("7"), C9 = H("8");
      await idOwner.query(`INSERT INTO identity.staff_session(id_hash,staff_id,credential_id,absolute_expires_at,csrf_hash) VALUES ($1,$2,'crd_AAAAAAAAAAAAAAAA',(clock_timestamp() AT TIME ZONE 'UTC') + interval '1.8 seconds',$3)`, [S9, A, C9]);
      const g9 = await grant("identity.role.revoke", P, { role_key: "content_editor" }, S9);
      const eb = await holdAndRevoke(S9, C9, g9);
      const still = (await idOwner.query(`SELECT revoked_at IS NULL a FROM identity.staff_role WHERE id='grt_id28editorXXXXXX'`)).rows[0].a;
      check(ea?.code === "P0401" && /grant expired while waiting/.test(ea.message) && eb?.code === "P0401" && /session expired while waiting/.test(eb.message) && still === true,
        "ID-28 Codex #1：撤銷角色時被目標角色列鎖擋住、等待期間 (a) 授權單到期 (b) session 絕對到期 → 取得鎖後以實際時間重驗拒絕（P0401），整筆回滾，角色仍有效",
        `${msg(ea)} | ${msg(eb)} | still=${still}`);
    }

    // ── 10. h02-k（IA-R03）：新增 passkey 開始後、完成前撤掉另一把 passkey → 完成被拒 ─────────
    const addOwn = async (label) => {
      const g = await grant("passkey.add_own", A, {}, SA);
      const ch = (label.charCodeAt(0) % 10).toString().repeat(64);
      const b = (await svc.query(`SELECT * FROM identity.passkey_add_own_begin($1,$2,$3,$4)`, [SA, CA, g, ch])).rows[0];
      return { g, ch, b };
    };
    const finish = (x, cred) => svc.query(`SELECT * FROM identity.passkey_add_own_finish($1,$2,$3,$4,$5,decode(repeat('05',64),'hex'),-8,0,'{}',true,'ID')`,
      [SA, CA, x.g, x.ch, cred]).then((r) => r.rows[0]);
    const ok1 = await addOwn("1");
    const f1 = await finish(ok1, "idCredNEW1XXXXXXXXXX");
    const ok2 = await addOwn("2");
    const extra = (await idOwner.query(`SELECT id FROM identity.staff_credential WHERE credential_id='idCredNEW1XXXXXXXXXX'`)).rows[0].id;
    await idOwner.query(`UPDATE identity.staff_credential SET revoked_at = now() AT TIME ZONE 'UTC', revoked_by = 'bootstrap:offline' WHERE id=$1`, [extra]);
    const f2 = await finish(ok2, "idCredNEW2XXXXXXXXXX");
    check(ok1.b.ok === true && f1.ok === true && ok2.b.ok === true && f2.ok === false && f2.reason === "step_up_stale",
      "ID-23 IA-R03：新增 passkey 完成時重驗原授權單——開始與完成之間撤掉另一把 passkey（安全世代前進）→ 完成被拒（step_up_stale）；無變動時正常完成",
      JSON.stringify({ b1: ok1.b, f1, b2: ok2.b, f2 }));
  }

  const fin = await used();
  const succ =(await root.query(`SELECT count(*)::int n FROM site_media_audit WHERE id LIKE 'ent\\_%'`)).rows[0].n;
  check(fin.u === fin.x && fin.x === succ, "ID-17 全程：消耗列數＝執行紀錄列數＝入口稽核列數（每次成功恰一筆，失敗零副作用）", JSON.stringify({ fin, succ }));
} catch (e) {
  check(false, "ID-99 未預期例外（後續項目未執行）", msg(e) + "\n" + e.stack);
}

for (const [s, n] of results) console.log(`${s} ${n}`);
const failN = results.filter(([s]) => s === "FAIL").length;
console.log(`\nI-D 同庫驗收：${results.length - failN}/${results.length} 通過`);
for (const c of clients.reverse()) await c.end().catch(() => undefined);
process.exit(failN ? 1 : 0);
