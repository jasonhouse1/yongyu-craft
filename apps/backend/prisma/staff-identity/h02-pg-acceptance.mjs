// WO-H02-K06-IDENTITY-01 · H02-B：員工身分資料模型（SQL 候選）真 PostgreSQL 驗收。
//
// 只在 CI 拋棄式 service container 執行（.github/workflows/h02-identity-db.yml）。
// 用法：H02_DATABASE_URL=postgresql://<admin>@localhost:5432/yy_h02ci node apps/backend/prisma/staff-identity/h02-pg-acceptance.mjs
// 安全閥：只接受 host=localhost／127.0.0.1 且資料庫名完全等於 yy_h02ci。只用合成資料。
// 每個角色用自己的登入憑證開獨立連線（yy_identity_svc、yy_app）；管理連線只做安裝與以 SET ROLE 模擬離線擁有者。
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(join(here, "../../package.json"));
const DB = "yy_h02ci";
const PW = { yy_identity_svc: "h02ci-svc-throwaway", yy_app: "h02ci-app-throwaway" }; // 只存在於拋棄式容器

const adminUrl = process.env.H02_DATABASE_URL;
if (!adminUrl) {
  console.error("需要 H02_DATABASE_URL（只在 CI 拋棄式 PostgreSQL 執行）");
  process.exit(2);
}
const base = new URL(adminUrl);
if (!["localhost", "127.0.0.1"].includes(base.hostname) || decodeURIComponent(base.pathname) !== "/" + DB) {
  console.error(`H02_DATABASE_URL 只允許本機拋棄式測試資料庫（host=localhost、資料庫名＝${DB}）`);
  process.exit(2);
}
const urlAs = (user) => {
  const x = new URL(adminUrl);
  x.username = user;
  x.password = PW[user];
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
function print() {
  for (const [s, n] of results) console.log(`${s} ${n}`);
  const fail = results.filter(([s]) => s === "FAIL").length;
  console.log(`\nh02 驗收：${results.length - fail}/${results.length} 通過`);
  return fail;
}

// ── 0. 角色與安裝 ─────────────────────────────────────────────────────────────
const admin = await connect(adminUrl);
console.log(`真 PostgreSQL ${(await admin.query("SHOW server_version")).rows[0].server_version}`);
await admin.query(`SET TimeZone = 'UTC'`);
for (const [r, attrs] of [["yy_identity_owner", "NOLOGIN"], ["yy_identity_svc", "LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS"], ["yy_app", "LOGIN NOINHERIT"]]) {
  if (!(await admin.query(`SELECT 1 FROM pg_roles WHERE rolname=$1`, [r])).rowCount) await admin.query(`CREATE ROLE ${r} ${attrs}`);
}
for (const r of ["yy_identity_svc", "yy_app"]) {
  await admin.query(`ALTER ROLE ${r} PASSWORD '${PW[r]}'`);
  await admin.query(`ALTER ROLE ${r} SET TimeZone = 'UTC'`);
}
await admin.query(`ALTER ROLE yy_identity_svc SET default_transaction_isolation = 'read committed'`);
await admin.query(`DROP SCHEMA IF EXISTS identity CASCADE`);
await admin.query(`CREATE SCHEMA identity AUTHORIZATION yy_identity_owner`);
await admin.query(`REVOKE ALL ON SCHEMA identity FROM PUBLIC`);
await admin.query(`GRANT USAGE ON SCHEMA public TO yy_app`);
try {
  await admin.query("SET ROLE yy_identity_owner");
  await admin.query(readFileSync(join(here, "h02-b.sql"), "utf8"));
  check(true, "H02-B00 h02-b.sql 以 yy_identity_owner 安裝，安裝時自我檢查通過");
} catch (e) {
  check(false, "H02-B00 安裝", e.message);
  print();
  process.exit(1);
} finally {
  await admin.query("RESET ROLE");
}

const svc = await connect(urlAs("yy_identity_svc"));
const app = await connect(urlAs("yy_app"));
const owner = await connect(adminUrl); // 模擬離線擁有者（SET ROLE）
await owner.query(`SET TimeZone = 'UTC'`);
await owner.query(`SET ROLE yy_identity_owner`);

try {
// ── 1. 信任邊界：一般後台、H02 服務 ─────────────────────────────────────────────
{
  const tables = (await admin.query(
    `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='identity' AND c.relkind='r' ORDER BY 1`)).rows.map((r) => r.relname);
  check(tables.length === 10, "H02-B01 identity schema 10 張表", tables.join(","));
  for (const t of tables) {
    const e1 = await errOf(app.query(`SELECT 1 FROM identity.${t} LIMIT 1`));
    check(denied(e1), `H02-B02 yy_app 讀不到 identity.${t}（連 schema 都不能用）`, codeOf(e1));
    const e2 = await errOf(svc.query(`SELECT 1 FROM identity.${t} LIMIT 1`));
    check(denied(e2), `H02-B03 yy_identity_svc 不能直接讀 identity.${t}（只經函式開放）`, codeOf(e2));
  }
  const e3 = await errOf(svc.query(`INSERT INTO identity.staff(id,display_name,created_by) VALUES ('stf_evilevilevilevil','x','bootstrap:offline')`));
  check(denied(e3), "H02-B03 yy_identity_svc 不能直接建立員工", codeOf(e3));
  for (const [c, n] of [[svc, "yy_identity_svc"], [app, "yy_app"]]) {
    const e = await errOf(c.query(`SET ROLE yy_identity_owner`));
    check(e !== null, `H02-B04 ${n} 不能 SET ROLE yy_identity_owner`, codeOf(e));
  }
  const a = (await admin.query(`SELECT rolsuper, rolbypassrls, rolcreaterole, rolcreatedb, rolinherit, rolcanlogin FROM pg_roles WHERE rolname='yy_identity_svc'`)).rows[0];
  check(a && !a.rolsuper && !a.rolbypassrls && !a.rolcreaterole && !a.rolcreatedb && !a.rolinherit && a.rolcanlogin, "H02-B04 yy_identity_svc 可登入、無特權屬性、NOINHERIT", JSON.stringify(a));
  const ow = (await admin.query(`SELECT rolcanlogin FROM pg_roles WHERE rolname='yy_identity_owner'`)).rows[0];
  check(ow?.rolcanlogin === false, "H02-B04 yy_identity_owner 不可登入（只供離線維運）");
  const fk = (await admin.query(
    `SELECT count(*)::int n FROM pg_constraint c JOIN pg_namespace n ON n.oid=c.connamespace
      WHERE n.nspname='identity' AND c.contype='f' AND c.confrelid IN (SELECT oid FROM pg_class WHERE relnamespace='public'::regnamespace)`)).rows[0].n;
  check(fk === 0, "H02-B05 員工身分不引用任何 public（顧客）表", String(fk));
}

// ── 2. 合成員工與離線 bootstrap ────────────────────────────────────────────────
const S = (c) => `stf_${c.repeat(16)}`;
const A = S("a"), B = S("b"), C = S("c"), D = S("d"), E = S("e");
let g = 0;
const gid = () => `grt_${String(++g).padStart(16, "0")}`;
const grant = (c, staff, role, by, approvedBy = null) =>
  c.query(`INSERT INTO identity.staff_role(id,staff_id,role_key,granted_by,approved_by) VALUES ($1,$2,$3,$4,$5)`, [gid(), staff, role, by, approvedBy]);
{
  for (const [id, n] of [[A, "合成甲"], [B, "合成乙"], [C, "合成丙"], [D, "合成丁"], [E, "合成戊"]]) {
    await owner.query(`INSERT INTO identity.staff(id,display_name,created_by) VALUES ($1,$2,'bootstrap:offline')`, [id, n]);
  }
  const e0 = await errOf(admin.query(`INSERT INTO identity.staff_role(id,staff_id,role_key,granted_by) VALUES ('grt_9999999999999999',$1,'identity_admin','bootstrap:offline')`, [A]));
  check(e0?.code === "42501", "H02-B10 非擁有者角色（即使是管理連線）不能做 bootstrap 授予", codeOf(e0));
  check((await errOf(grant(owner, A, "identity_admin", "bootstrap:offline"))) === null, "H02-B10 離線擁有者 bootstrap 第一位身分管理者");
  const e1 = await errOf(grant(owner, B, "identity_admin", "bootstrap:offline"));
  check(e1?.code === "42501", "H02-B11 已有有效身分管理者後，不得再 bootstrap 身分管理者", codeOf(e1));
  const e2 = await errOf(grant(owner, B, "content_publisher", "bootstrap:offline"));
  check(e2?.code === "42501", "H02-B11 bootstrap 只能授予身分管理者／核准者，不能直接給發布權", codeOf(e2));
  check((await errOf(grant(owner, B, "identity_approver", "bootstrap:offline"))) === null, "H02-B12 離線擁有者 bootstrap 第二人核准者（不同員工）");
  const e3 = await errOf(grant(owner, C, "identity_approver", "bootstrap:offline"));
  check(e3?.code === "42501", "H02-B12 已有核准者後不得再 bootstrap 核准者", codeOf(e3));
}

// ── 3. 授予規則：不可自授、敏感角色第二人核准 ─────────────────────────────────────
{
  const e1 = await errOf(grant(owner, A, "content_editor", `user:${A}`));
  check(e1?.code === "23514", "H02-B20 不可自授（即使是非敏感角色）", codeOf(e1));
  const e2 = await errOf(grant(owner, C, "content_publisher", `user:${A}`));
  check(e2?.code === "42501" && /second-person/.test(e2.message), "H02-B21 敏感角色未經第二人核准 → 拒絕", codeOf(e2));
  const e3 = await errOf(grant(owner, C, "content_publisher", `user:${A}`, `user:${A}`));
  check(e3?.code === "23514", "H02-B21 核准者不得等於授予者", codeOf(e3));
  const e4 = await errOf(grant(owner, B, "content_publisher", `user:${A}`, `user:${B}`));
  check(e4?.code === "23514", "H02-B21 核准者不得等於被授予者", codeOf(e4));
  const e5 = await errOf(grant(owner, D, "content_publisher", `user:${A}`, `user:${C}`));
  check(e5?.code === "42501" && /approver lacks/.test(e5.message), "H02-B22 核准者沒有 identity.role.approve → 拒絕", codeOf(e5));
  const e6 = await errOf(grant(owner, D, "content_editor", `user:${C}`));
  check(e6?.code === "42501" && /granter lacks/.test(e6.message), "H02-B22 授予者沒有 identity.role.grant → 拒絕", codeOf(e6));
  check((await errOf(grant(owner, C, "content_publisher", `user:${A}`, `user:${B}`))) === null, "H02-B23 甲授予＋乙核准 → 丙取得發布角色");
  check((await errOf(grant(owner, D, "content_editor", `user:${A}`))) === null, "H02-B23 非敏感角色由授予者單人授予");
  const e7 = await errOf(grant(owner, D, "content_editor", `user:${A}`));
  check(e7?.code === "23505", "H02-B24 同一有效角色不可重複授予", codeOf(e7));
  const perm = async (s, p) => (await owner.query(`SELECT identity.staff_has_permission($1,$2) ok`, [s, p])).rows[0].ok;
  check(await perm(C, "content.hero.publish") && !(await perm(D, "content.hero.publish")), "H02-B25 權限判定：丙可發布、丁不可");
  check(!(await perm(A, "content.hero.publish")) && !(await perm(A, "identity.role.approve")), "H02-B25 身分管理者不自動擁有發布、核准權限");
  // 停權者不能被授予、也不再具權限
  await owner.query(`UPDATE identity.staff SET status='suspended' WHERE id=$1`, [E]);
  const e8 = await errOf(grant(owner, E, "content_editor", `user:${A}`));
  check(e8?.code === "23514", "H02-B26 停權員工不能被授予角色", codeOf(e8));
  await owner.query(`UPDATE identity.staff SET status='suspended' WHERE id=$1`, [C]);
  check(!(await perm(C, "content.hero.publish")), "H02-B26 停權後權限立即失效");
  await owner.query(`UPDATE identity.staff SET status='active' WHERE id=$1`, [C]);
  // 撤銷一次、不可刪除、不可改內容
  const gr = (await owner.query(`SELECT id FROM identity.staff_role WHERE staff_id=$1 AND role_key='content_editor' AND revoked_at IS NULL`, [D])).rows[0].id;
  check((await errOf(owner.query(`UPDATE identity.staff_role SET revoked_at=now(), revoked_by=$2 WHERE id=$1`, [gr, `user:${A}`]))) === null, "H02-B27 授予可撤銷");
  const e9 = await errOf(owner.query(`UPDATE identity.staff_role SET revoked_at=now(), revoked_by=$2 WHERE id=$1`, [gr, `user:${A}`]));
  check(e9?.code === "42501", "H02-B27 已撤銷的授予不可再改", codeOf(e9));
  const e10 = await errOf(owner.query(`UPDATE identity.staff_role SET role_key='admin' WHERE staff_id=$1 AND role_key='content_publisher'`, [C]));
  check(e10?.code === "42501", "H02-B27 授予內容不可改（不能把角色換掉）", codeOf(e10));
  const e11 = await errOf(owner.query(`DELETE FROM identity.staff_role WHERE staff_id=$1`, [C]));
  check(e11?.code === "42501", "H02-B27 授予紀錄不可刪除", codeOf(e11));
}

// ── 4. 目錄不可在執行期修改 ──────────────────────────────────────────────────────
{
  for (const [what, sql] of [
    ["把發布權塞進編輯角色", `INSERT INTO identity.role_permission VALUES ('content_editor','content.hero.publish')`],
    ["把發布權改成非敏感", `UPDATE identity.permission SET sensitive=false WHERE key='content.hero.publish'`],
    ["新增角色", `INSERT INTO identity.role VALUES ('superuser','x')`],
  ]) {
    const e = await errOf(owner.query(sql));
    check(e?.code === "42501", `H02-B30 執行期不能${what}（即使是擁有者）`, codeOf(e));
  }
  const sens = (await owner.query(`SELECT role_key, sensitive FROM identity.role_sensitivity ORDER BY 1`)).rows;
  const m = Object.fromEntries(sens.map((r) => [r.role_key, r.sensitive]));
  check(m.content_publisher && m.identity_admin && m.identity_approver && !m.content_editor && !m.admin && !m.staff_sales,
    "H02-B31 角色敏感度由權限推導（發布者、身分管理、核准者為敏感；編輯、admin、K06 業務角色不敏感）", JSON.stringify(m));
}

// ── 5. 員工、憑證、session、挑戰、稽核的不變量 ─────────────────────────────────────
{
  await owner.query(`UPDATE identity.staff SET status='offboarded' WHERE id=$1`, [E]);
  const e1 = await errOf(owner.query(`UPDATE identity.staff SET status='active' WHERE id=$1`, [E]));
  check(e1?.code === "23514", "H02-B40 離職員工不可復職", codeOf(e1));
  const e2 = await errOf(owner.query(`UPDATE identity.staff SET id='stf_ffffffffffffffff' WHERE id=$1`, [D]));
  check(e2?.code === "42501", "H02-B40 員工 id 不可變", codeOf(e2));
  const e3 = await errOf(owner.query(`DELETE FROM identity.staff WHERE id=$1`, [E]));
  check(e3?.code === "42501", "H02-B40 員工紀錄不可刪除", codeOf(e3));

  const pk = Buffer.alloc(77, 7);
  await owner.query(`INSERT INTO identity.staff_credential(id,staff_id,credential_id,public_key,algorithm) VALUES ('crd_0000000000000001',$1,'Q3JlZGVudGlhbElkMDAwMQ',$2,-7)`, [D, pk]);
  const e4 = await errOf(owner.query(`INSERT INTO identity.staff_credential(id,staff_id,credential_id,public_key,algorithm) VALUES ('crd_0000000000000002',$1,'Q3JlZGVudGlhbElkMDAwMQ',$2,-7)`, [C, pk]));
  check(e4?.code === "23505", "H02-B41 同一 passkey credential_id 不能綁到兩位員工", codeOf(e4));
  const e5 = await errOf(owner.query(`UPDATE identity.staff_credential SET public_key=$1 WHERE id='crd_0000000000000001'`, [Buffer.alloc(77, 9)]));
  check(e5?.code === "42501", "H02-B41 公鑰不可替換", codeOf(e5));
  await owner.query(`UPDATE identity.staff_credential SET sign_count=5 WHERE id='crd_0000000000000001'`);
  const e6 = await errOf(owner.query(`UPDATE identity.staff_credential SET sign_count=4 WHERE id='crd_0000000000000001'`));
  check(e6?.code === "23514", "H02-B41 sign_count 不可倒退（複製憑證偵測）", codeOf(e6));
  const e7 = await errOf(owner.query(`INSERT INTO identity.staff_credential(id,staff_id,credential_id,public_key,algorithm) VALUES ('crd_0000000000000003',$1,'Q3JlZGVudGlhbElkMDAwMw',$2,-65535)`, [D, pk]));
  check(e7?.code === "23514", "H02-B41 只接受 ES256／EdDSA／RS256", codeOf(e7));

  const h = (n) => n.toString(16).padStart(64, "0");
  const sess = (id, hours) => owner.query(
    `INSERT INTO identity.staff_session(id_hash,staff_id,credential_id,absolute_expires_at,csrf_hash)
     VALUES ($1,$2,'crd_0000000000000001',(now() AT TIME ZONE 'UTC') + make_interval(hours => $3),$4)`, [h(id), D, hours, h(id + 1000)]);
  const e8 = await errOf(sess(1, 13));
  check(e8?.code === "23514", "H02-B42 session 絕對期限不可超過 12 小時", codeOf(e8));
  check((await errOf(sess(2, 12))) === null, "H02-B42 12 小時內的 session 可建立（只存雜湊）");
  const e9 = await errOf(owner.query(`UPDATE identity.staff_session SET last_seen_at=absolute_expires_at + interval '1 minute' WHERE id_hash=$1`, [h(2)]));
  check(e9?.code === "23514", "H02-B42 活動時間不可延到絕對期限之後", codeOf(e9));
  const e10 = await errOf(owner.query(`UPDATE identity.staff_session SET csrf_hash=$2 WHERE id_hash=$1`, [h(2), h(9)]));
  check(e10?.code === "42501", "H02-B42 CSRF 綁定不可變", codeOf(e10));
  await owner.query(`UPDATE identity.staff_session SET revoked_at=now(), revoke_reason='logout' WHERE id_hash=$1`, [h(2)]);
  const e11 = await errOf(owner.query(`UPDATE identity.staff_session SET last_seen_at=now() WHERE id_hash=$1`, [h(2)]));
  check(e11?.code === "42501", "H02-B42 已撤銷 session 凍結（不可再續）", codeOf(e11));
  const e12 = await errOf(owner.query(`INSERT INTO identity.staff_session(id_hash,staff_id,credential_id,absolute_expires_at,csrf_hash) VALUES ('not-a-hash',$1,'crd_0000000000000001',now() + interval '1 hour',$2)`, [D, h(5)]));
  check(e12?.code === "23514", "H02-B42 session 主鍵只能是 SHA-256（不得存明文識別碼）", codeOf(e12));

  const e13 = await errOf(owner.query(`INSERT INTO identity.webauthn_challenge(challenge_hash,purpose,staff_id,expires_at) VALUES ($1,'register',$2,(now() AT TIME ZONE 'UTC') + interval '10 minutes')`, [h(7), D]));
  check(e13?.code === "23514", "H02-B43 挑戰時效不可超過 5 分鐘", codeOf(e13));
  const e14 = await errOf(owner.query(`INSERT INTO identity.webauthn_challenge(challenge_hash,purpose,expires_at) VALUES ($1,'step_up',(now() AT TIME ZONE 'UTC') + interval '1 minute')`, [h(8)]));
  check(e14?.code === "23514", "H02-B43 step-up／註冊挑戰必須綁定員工", codeOf(e14));

  await owner.query(`INSERT INTO identity.audit(actor,action,target,outcome) VALUES ('system:ci','identity.test','x','allow')`);
  for (const [what, sql] of [["UPDATE", `UPDATE identity.audit SET outcome='deny'`], ["DELETE", `DELETE FROM identity.audit`], ["TRUNCATE", `TRUNCATE identity.audit`]]) {
    const e = await errOf(owner.query(sql));
    check(e?.code === "42501", `H02-B44 稽核不可 ${what}（只追加）`, codeOf(e));
  }
  const e15 = await errOf(owner.query(`INSERT INTO identity.audit(actor,action,outcome) VALUES ('admin-key:request:1','x.y','allow')`));
  check(e15?.code === "23514", "H02-B44 稽核 actor 必須是個人身分或系統（共用 admin key 不得成為身分）", codeOf(e15));
}

// ── 6. 暫存表劫持：守門函式固定 search_path ───────────────────────────────────────
{
  const fns = (await admin.query(
    `SELECT p.proname, p.proconfig FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='identity'`)).rows;
  const bad = fns.filter((f) => !(f.proconfig ?? []).some((c) => c.startsWith("search_path=") && c.trim().endsWith("pg_temp")));
  check(fns.length >= 6 && bad.length === 0, "H02-B50 identity 所有函式固定 search_path 且 pg_temp 在最後", bad.map((f) => f.proname).join(","));
}

} catch (e) {
  check(false, "H02-B99 未預期例外（後續項目未執行）", codeOf(e));
}
for (const c of clients.reverse()) await c.end().catch(() => undefined);
process.exit(print() ? 1 : 0);
