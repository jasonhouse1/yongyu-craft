// WO-H02-K06-IDENTITY-01 · H02-C：passkey 註冊、驗證、撤銷的真 PostgreSQL 端對端驗收。
//
// 只在 CI 拋棄式 PostgreSQL 執行：H02_DATABASE_URL=… node --import tsx apps/backend/prisma/staff-identity/h02-c-acceptance.ts
// 安全閥與安裝見 h02-ci-lib.mjs。服務以 yy_identity_svc 自己的登入連線（只有函式 EXECUTE），
// 用軟體驗證器（ES256／EdDSA／RS256）跑真正的 SimpleWebAuthn 驗證。只用合成資料。
import { randomBytes } from "node:crypto";
import { harness } from "./h02-ci-lib.mjs";
import { PgIdentityPasskeyStore } from "../../src/modules/staff-identity/pg-store";
import { PasskeyError, StaffPasskeyService, newEnrollmentToken, sha256hex } from "../../src/modules/staff-identity/passkey.service";
import { SoftAuthenticator } from "../../src/modules/staff-identity/testing/soft-authenticator";

const h = harness("H02-C");
const { check, errOf, codeOf, denied } = h;
const { admin, owner } = await h.setup();
const svcPool = h.pool("yy_identity_svc", 4);
const svcRaw = await h.connect(h.urlAs("yy_identity_svc"));
const app = await h.connect(h.urlAs("yy_app"));
const store = new PgIdentityPasskeyStore(svcPool);
const ORIGIN = "https://admin.yongyu.test";
const svc = new StaffPasskeyService({ rpId: "admin.yongyu.test", rpName: "永裕工藝後台（CI）", origins: [ORIGIN] }, store);

const S = (c: string) => `stf_${c.repeat(16)}`;
const [A, X, Y, Z, W] = ["a", "x", "y", "z", "w"].map(S);
let n = 0;
const issue = async (staff: string, opts: { by?: string; hours?: number; conn?: typeof owner } = {}) => {
  const t = newEnrollmentToken();
  await (opts.conn ?? owner).query(
    `INSERT INTO identity.staff_enrollment(id,staff_id,token_hash,issued_by,expires_at) VALUES ($1,$2,$3,$4,(now() AT TIME ZONE 'UTC') + make_interval(hours => $5))`,
    [`enr_${String(++n).padStart(16, "0")}`, staff, t.tokenHash, opts.by ?? "bootstrap:offline", opts.hours ?? 1]);
  return t.token;
};
const genericFail = async (p: Promise<unknown>, code: string) => {
  const e = await errOf(p);
  return e instanceof PasskeyError && e.code === code && e.message === code;
};
const lastAudit = async (action: string) =>
  (await owner.query(`SELECT actor, target, outcome, detail FROM identity.audit WHERE action=$1 ORDER BY id DESC LIMIT 1`, [action])).rows[0];
const secrets: string[] = [];
const BIND = sha256hex("synthetic-prelogin-browser");
const loginVia = async (a: SoftAuthenticator) => {
  const b = await svc.beginLogin();
  return svc.finishLogin(a.login(b.options), b.preloginToken);
};
const sess = () => ({ sessionHash: sha256hex(randomBytes(32).toString("base64url")), csrfHash: sha256hex(randomBytes(32).toString("base64url")) });

try {
// ── 1. 權限邊界 ───────────────────────────────────────────────────────────────
{
  for (const [id, name] of [[A, "合成管理者"], [X, "合成甲"], [Y, "合成乙"], [Z, "合成丙"], [W, "合成丁"]]) {
    await owner.query(`INSERT INTO identity.staff(id,display_name,created_by) VALUES ($1,$2,'bootstrap:offline')`, [id, name]);
  }
  await owner.query(`INSERT INTO identity.staff_role(id,staff_id,role_key,granted_by) VALUES ('grt_0000000000000001',$1,'identity_admin','bootstrap:offline')`, [A]);
  const e1 = await errOf(svcRaw.query(`INSERT INTO identity.staff_enrollment(id,staff_id,token_hash,issued_by,expires_at) VALUES ('enr_evilevilevilevil',$1,$2,'bootstrap:offline',now()+interval '1 hour')`, [X, sha256hex("x")]));
  check(denied(e1), "H02-C01 服務帳號不能自己發註冊邀請（直接寫表被拒）", codeOf(e1));
  for (const [fn, args] of [["credential_revoke", `'bootstrap:offline','crd_0000000000000000','x_y'`], ["offline_context", ""],
    ["challenge_consume", `'${"0".repeat(64)}','login',NULL`], ["audit_write", `'system:x','a.b',NULL,'allow','{}'`]]) {
    const e = await errOf(svcRaw.query(`SELECT identity.${fn}(${args})`));
    check(denied(e), `H02-C01 服務帳號不能呼叫內部函式 identity.${fn}`, codeOf(e));
  }
  const e2 = await errOf(app.query(`SELECT identity.passkey_login_begin($1,$1)`, [sha256hex("a")]));
  check(denied(e2), "H02-C01 一般後台 yy_app 不能呼叫任何 passkey 函式", codeOf(e2));
  const e3 = await errOf(svcRaw.query(`SELECT * FROM identity.staff_credential`));
  check(denied(e3), "H02-C01 服務帳號仍不能直接讀憑證表", codeOf(e3));
}

// ── 2. 註冊邀請規則 ─────────────────────────────────────────────────────────────
{
  const e1 = await errOf(issue(X, { conn: admin }));
  check(e1?.code === "42501", "H02-C02 非擁有者連線不能發離線邀請", codeOf(e1));
  const e2 = await errOf(issue(X, { hours: 25 }));
  check(e2?.code === "23514", "H02-C02 邀請效期不可超過 24 小時", codeOf(e2));
  const e3 = await errOf(issue(X, { by: `user:${Y}` }));
  check(e3?.code === "42501", "H02-C02 沒有 identity.staff.manage 的員工不能發邀請", codeOf(e3));
  const e4 = await errOf(issue(A, { by: `user:${A}` }));
  check(e4?.code === "23514", "H02-C02 不能邀請自己（新增自己的 passkey 走 H02-F step-up）", codeOf(e4));
  await owner.query(`UPDATE identity.staff SET status='suspended' WHERE id=$1`, [W]);
  const e5 = await errOf(issue(W));
  check(e5?.code === "23514", "H02-C02 不能邀請停權員工", codeOf(e5));
  check((await errOf(issue(X, { by: `user:${A}` }))) === null, "H02-C02 有 identity.staff.manage 的員工可發邀請（線上入口待 H02-D/E）");
}

// ── 3. 註冊 ───────────────────────────────────────────────────────────────────
const ax = new SoftAuthenticator(-7, ORIGIN);
const ay = new SoftAuthenticator(-8, ORIGIN);
const az = new SoftAuthenticator(-257, ORIGIN, "zero");
let crdX = "";
{
  const tx = await issue(X);
  secrets.push(tx);
  const o = await svc.beginRegistration(tx);
  secrets.push(o.challenge);
  const handle = (await owner.query(`SELECT webauthn_handle FROM identity.staff WHERE id=$1`, [X])).rows[0].webauthn_handle;
  check(Buffer.from(o.user.id, "base64url").equals(handle) && o.authenticatorSelection?.userVerification === "required" && o.attestation === "none",
    "H02-C03 註冊選項：不透明 user handle、UV required、attestation none");
  const r = await svc.finishRegistration(tx, ax.register(o), "合成手機");
  crdX = r.credentialPk;
  const row = (await owner.query(`SELECT staff_id, algorithm, credential_id FROM identity.staff_credential WHERE id=$1`, [crdX])).rows[0];
  const enr = (await owner.query(`SELECT consumed_at, credential_pk FROM identity.staff_enrollment WHERE token_hash=$1`, [sha256hex(tx)])).rows[0];
  const au = await lastAudit("passkey.register");
  check(r.staffId === X && row?.staff_id === X && row.algorithm === -7 && row.credential_id === ax.id && enr.consumed_at && enr.credential_pk === crdX
    && au?.actor === `user:${X}` && au.outcome === "allow",
    "H02-C03 ES256 註冊成功：憑證綁定員工、邀請消耗並指向該憑證、稽核記錄", JSON.stringify({ r, row, au }));
  check(await genericFail(svc.beginRegistration(tx), "registration_failed"), "H02-C04 同一邀請不能再用");

  const ty = await issue(Y);
  const oy = await svc.beginRegistration(ty);
  await owner.query(`UPDATE identity.staff_enrollment SET revoked_at=now() WHERE token_hash=$1`, [sha256hex(ty)]);
  check(await genericFail(svc.finishRegistration(ty, new SoftAuthenticator(-7, ORIGIN).register(oy)), "registration_failed")
    && (await lastAudit("passkey.register.finish"))?.detail?.reason === "enrollment_invalid",
    "H02-C05 開始註冊後邀請被撤銷 → 完成時拒絕");

  const ty2 = await issue(Y);
  const oy2 = await svc.beginRegistration(ty2);
  await owner.query(`UPDATE identity.webauthn_challenge SET created_at=now() - interval '10 minutes', expires_at=now() - interval '6 minutes' WHERE challenge_hash=$1`, [sha256hex(oy2.challenge)]);
  check(await genericFail(svc.finishRegistration(ty2, new SoftAuthenticator(-7, ORIGIN).register(oy2)), "registration_failed")
    && (await lastAudit("passkey.register.finish"))?.detail?.reason === "challenge_invalid",
    "H02-C06 逾時挑戰不能完成註冊");

  const tz = await issue(Z);
  const oy3 = await svc.beginRegistration(ty2);
  check(await genericFail(svc.finishRegistration(tz, new SoftAuthenticator(-7, ORIGIN).register(oy3)), "registration_failed"),
    "H02-C07 挑戰綁定邀請：用乙的挑戰拿丙的邀請完成 → 拒絕");
  const lo = (await svc.beginLogin()).options;
  check(await genericFail(svc.finishRegistration(tz, new SoftAuthenticator(-7, ORIGIN).register({ ...oy3, challenge: lo.challenge })), "registration_failed"),
    "H02-C08 登入挑戰不能拿來註冊（用途綁定）");

  const dup = new SoftAuthenticator(-7, ORIGIN, "increment", ax.credentialId);
  check(await genericFail(svc.finishRegistration(tz, dup.register(await svc.beginRegistration(tz))), "registration_failed")
    && (await lastAudit("passkey.register.finish"))?.detail?.reason === "credential_exists",
    "H02-C09 同一 credential ID 不能註冊給第二位員工");

  const ty3 = await issue(Y);
  const tz2 = await issue(Z);
  const okY = await errOf(svc.finishRegistration(ty3, ay.register(await svc.beginRegistration(ty3))));
  const okZ = await errOf(svc.finishRegistration(tz2, az.register(await svc.beginRegistration(tz2))));
  check(okY === null && okZ === null, "H02-C10 EdDSA、RS256 註冊成功", `${codeOf(okY)} / ${codeOf(okZ)}`);

  const t5 = await issue(A);
  for (let i = 0; i < 5; i++) await svc.beginRegistration(t5);
  check(await genericFail(svc.beginRegistration(t5), "registration_failed")
    && (await lastAudit("passkey.register.begin"))?.detail?.reason === "too_many_open_challenges",
    "H02-C11 同一邀請最多 5 個未完成挑戰");
}

// ── 4. 登入 ───────────────────────────────────────────────────────────────────
{
  const b = await svc.beginLogin();
  const o = b.options;
  secrets.push(o.challenge, b.preloginToken);
  const resp = ax.login(o);
  const r = await svc.finishLogin(resp, b.preloginToken);
  const c = (await owner.query(`SELECT sign_count, last_used_at FROM identity.staff_credential WHERE id=$1`, [crdX])).rows[0];
  const au = await lastAudit("passkey.login");
  check(r.staffId === X && r.credentialPk === crdX && Number(c.sign_count) === 1 && c.last_used_at && au.actor === `user:${X}` && au.outcome === "allow",
    "H02-C20 ES256 登入成功：回傳員工與憑證、計數更新、稽核", JSON.stringify({ r, c, au }));
  check(await genericFail(svc.finishLogin(resp, b.preloginToken), "authentication_failed"), "H02-C21 同一登入回應重送 → 拒絕（挑戰已消耗）");

  const b2 = await svc.beginLogin();
  const resp2 = ax.login(b2.options);
  const fin2 = () => errOf(svc.finishLogin(resp2, b2.preloginToken));
  const both = await Promise.all([fin2(), fin2(), fin2()]);
  check(both.filter((e) => e === null).length === 1, "H02-C22 並行重送同一回應：恰好一次成功", both.map(codeOf).join(" | "));

  check((await errOf(loginVia(ay))) === null, "H02-C23 EdDSA 登入成功");
  let zeroOk = true;
  for (let i = 0; i < 3; i++) zeroOk = zeroOk && (await errOf(loginVia(az))) === null;
  check(zeroOk, "H02-C24 計數恆為 0 的 passkey（同步型）可重複登入");

  // 直接對資料庫層驗證（不經 SimpleWebAuthn）：資料庫獨立把關
  const direct = async (over: Partial<{ newCount: number; userVerified: boolean; userHandle: Uint8Array | null; credentialId: string }>) => {
    const ch = randomBytes(32).toString("base64url");
    await store.loginBegin(sha256hex(ch), BIND);
    return store.loginFinish({ challengeHash: sha256hex(ch), bindingHash: BIND, credentialId: ax.id, newCount: 100, userVerified: true, userHandle: ax.userHandle, ...sess(), ...over });
  };
  const cur = Number((await owner.query(`SELECT sign_count FROM identity.staff_credential WHERE id=$1`, [crdX])).rows[0].sign_count);
  const r1 = await direct({ newCount: cur });
  check(!r1.ok && r1.reason === "counter_regression", "H02-C25 資料庫層：計數未增加 → 拒絕並記為疑似複製", JSON.stringify(r1));
  const r2 = await direct({ userVerified: false });
  check(!r2.ok && r2.reason === "user_verification_required", "H02-C25 資料庫層：未做使用者驗證 → 拒絕", JSON.stringify(r2));
  const r3 = await direct({ userHandle: ay.userHandle });
  check(!r3.ok && r3.reason === "user_handle_mismatch", "H02-C25 資料庫層：user handle 不屬於該憑證的員工 → 拒絕", JSON.stringify(r3));
  const r4 = await store.loginFinish({ challengeHash: sha256hex("never-issued"), bindingHash: BIND, credentialId: ax.id, newCount: 999, userVerified: true, userHandle: ax.userHandle, ...sess() });
  check(!r4.ok && r4.reason === "challenge_invalid", "H02-C25 資料庫層：未發出的挑戰 → 拒絕", JSON.stringify(r4));
  const e5 = await errOf(svcRaw.query(`SELECT identity.passkey_challenge_burn($1,'login',$1,'anything')`, [sha256hex("x")]));
  check(e5?.code === "22023", "H02-C26 burn 只接受固定原因（稽核欄位不可被任意寫入）", codeOf(e5));

  // D-F03：登入挑戰綁定預登入瀏覽器；另一個瀏覽器（不同預登入 token）無法完成
  const bb = await svc.beginLogin();
  const respB = ax.login(bb.options);
  const other = await svc.beginLogin();
  const wrong = await genericFail(svc.finishLogin(respB, other.preloginToken), "authentication_failed");
  const chB = (await owner.query(`SELECT consumed_at FROM identity.webauthn_challenge WHERE challenge_hash=$1`, [sha256hex(bb.options.challenge)])).rows[0];
  check(wrong && chB && chB.consumed_at === null, "H02-C28 登入挑戰綁定預登入瀏覽器：拿另一瀏覽器的 token 無法完成（D-F03）");
  check((await errOf(svc.finishLogin(respB, bb.preloginToken))) === null, "H02-C28 原瀏覽器仍可完成（綁定不可被他人消耗）");

  // D-F02：交易隔離與逾時守門
  for (const lvl of ["REPEATABLE READ", "SERIALIZABLE"]) {
    await svcRaw.query(`BEGIN ISOLATION LEVEL ${lvl}`);
    const e = await errOf(svcRaw.query(`SELECT identity.passkey_login_begin($1,$1)`, [sha256hex("iso" + lvl)]));
    await svcRaw.query("ROLLBACK");
    check(e?.code === "25000", `H02-C29 ${lvl} 交易呼叫身分函式 → 拒絕（只允許 READ COMMITTED）`, codeOf(e));
  }
  await svcRaw.query("SET statement_timeout = 0");
  const eT = await errOf(svcRaw.query(`SELECT identity.passkey_login_begin($1,$1)`, [sha256hex("no-timeout")]));
  await svcRaw.query("RESET statement_timeout");
  check(eT?.code === "25000", "H02-C29 未設定 statement_timeout → 拒絕", codeOf(eT));
  const lt = (await admin.query(`SELECT count(*)::int n FROM pg_proc WHERE pronamespace='identity'::regnamespace AND prosecdef
      AND NOT ('lock_timeout=3s' = ANY (coalesce(proconfig, '{}'))) AND proname <> 'credential_revoke'`)).rows[0].n;
  check(lt === 0, "H02-C29 每個服務入口函式都帶 lock_timeout=3s", String(lt));

  // 停權：查不到憑證、登入失敗；恢復後可再登入
  await owner.query(`UPDATE identity.staff SET status='suspended' WHERE id=$1`, [Y]);
  const sus = await errOf(loginVia(ay));
  const rs = await (async () => { const ch = randomBytes(32).toString("base64url"); await store.loginBegin(sha256hex(ch), BIND);
    return store.loginFinish({ challengeHash: sha256hex(ch), bindingHash: BIND, credentialId: ay.id, newCount: 0, userVerified: true, userHandle: ay.userHandle, ...sess() }); })();
  check(sus instanceof PasskeyError && !rs.ok && rs.reason === "staff_inactive" && (await store.loginCredential(ay.id)) === null,
    "H02-C27 停權員工不能登入（服務層與資料庫層都拒）", `${codeOf(sus)} ${JSON.stringify(rs)}`);
  await owner.query(`UPDATE identity.staff SET status='active' WHERE id=$1`, [Y]);
}

// ── 5. 撤銷 ───────────────────────────────────────────────────────────────────
{
  const h64 = (s: string) => sha256hex(s);
  await owner.query(`INSERT INTO identity.staff_session(id_hash,staff_id,credential_id,absolute_expires_at,csrf_hash) VALUES ($1,$2,$3,(now() AT TIME ZONE 'UTC') + interval '1 hour',$4)`,
    [h64("sess-x-1"), X, crdX, h64("csrf-x-1")]);
  // 競態：服務已取得公鑰並通過密碼學驗證後才被撤銷 → 資料庫完成步驟仍拒絕
  const bo = await svc.beginLogin();
  const o = bo.options;
  const resp = ax.login(o);
  check((await store.loginCredential(ax.id)) !== null, "H02-C30 撤銷前可取得驗證用公鑰");
  const e0 = await errOf(admin.query(`SELECT identity.credential_revoke($1,$2,'lost_device')`, [`user:${A}`, crdX]));
  check(e0?.code === "42501", "H02-C30 本階段只接受離線撤銷（線上撤銷待 H02-D/E 以 session 取 actor）", codeOf(e0));
  const ok = (await owner.query(`SELECT identity.credential_revoke('bootstrap:offline',$1,'lost_device') ok`, [crdX])).rows[0].ok;
  const after = await store.loginFinish({ challengeHash: sha256hex(o.challenge), bindingHash: sha256hex(bo.preloginToken), credentialId: ax.id, newCount: 999, userVerified: true, userHandle: ax.userHandle, ...sess() });
  check(ok === true && !after.ok && after.reason === "credential_revoked", "H02-C31 撤銷立即生效：驗證途中被撤銷的登入在完成時被拒", JSON.stringify(after));
  void resp;
  const srow = (await owner.query(`SELECT revoked_at, revoke_reason FROM identity.staff_session WHERE id_hash=$1`, [h64("sess-x-1")])).rows[0];
  const au = await lastAudit("passkey.revoke");
  check(srow.revoked_at && srow.revoke_reason === "credential_revoked" && au.detail.sessions_revoked >= 1 && au.actor === "bootstrap:offline",
    "H02-C32 撤銷憑證同交易撤銷以它建立的 session，並記稽核", JSON.stringify({ srow, au }));
  check((await store.loginCredential(ax.id)) === null && (await genericFail(loginVia(ax), "authentication_failed")),
    "H02-C33 撤銷後查不到公鑰、登入失敗");
  check((await owner.query(`SELECT identity.credential_revoke('bootstrap:offline',$1,'lost_device') ok`, [crdX])).rows[0].ok === false,
    "H02-C33 重複撤銷不改變紀錄");
  const e1 = await errOf(owner.query(`UPDATE identity.staff_credential SET revoked_at=NULL, revoked_by=NULL WHERE id=$1`, [crdX]));
  check(e1?.code === "42501", "H02-C33 已撤銷憑證不能復原", codeOf(e1));
}

// ── 6. 不洩漏帳號狀態、稽核不含秘密 ───────────────────────────────────────────────
{
  const msgs: string[] = [];
  for (const a of [new SoftAuthenticator(-7, ORIGIN), ax]) {
    const e = await errOf(loginVia(a));
    msgs.push(`${e?.constructor?.name}:${e?.message}`);
  }
  await owner.query(`UPDATE identity.staff SET status='suspended' WHERE id=$1`, [Y]);
  const e = await errOf(loginVia(ay));
  msgs.push(`${e?.constructor?.name}:${e?.message}`);
  check(new Set(msgs).size === 1 && msgs[0] === "PasskeyError:authentication_failed",
    "H02-C40 不存在、已撤銷、已停權三種情況對外錯誤完全相同（不洩漏帳號存在性）", msgs.join(" | "));
  const dump = (await owner.query(`SELECT string_agg(coalesce(target,'') || ' ' || detail::text, E'\\n') t FROM identity.audit`)).rows[0].t as string;
  const leaked = secrets.filter((s) => dump.includes(s) || dump.includes(sha256hex(s)));
  check(leaked.length === 0 && !/challenge_hash|token/.test(dump), "H02-C41 稽核不含邀請 token、挑戰原值或其雜湊", leaked.join(","));
  const stored = (await owner.query(`SELECT count(*)::int n FROM identity.webauthn_challenge WHERE challenge_hash !~ '^[0-9a-f]{64}$'`)).rows[0].n;
  const plain = (await owner.query(`SELECT count(*)::int n FROM identity.webauthn_challenge WHERE challenge_hash = ANY($1)`, [secrets])).rows[0].n;
  check(stored === 0 && plain === 0, "H02-C41 資料庫只存挑戰雜湊（無原值）");
}

// ── 7. 函式邊界 ───────────────────────────────────────────────────────────────
{
  const fns = (await admin.query(
    `SELECT p.proname, p.prosecdef, p.proconfig, has_function_privilege('yy_identity_svc', p.oid, 'EXECUTE') svc
       FROM pg_proc p WHERE p.pronamespace='identity'::regnamespace`)).rows;
  const exposed = fns.filter((f: any) => f.svc).map((f: any) => f.proname).sort();
  check(JSON.stringify(exposed) === JSON.stringify(["passkey_challenge_burn", "passkey_login_begin", "passkey_login_credential", "passkey_login_finish",
    "passkey_registration_begin", "passkey_registration_finish", "session_logout", "session_logout_all", "session_revoke_own_credential", "session_validate"]
    .concat(["credential_revoke_other", "rbac_authorize", "staff_enrollment_issue", "staff_sessions_revoke", "staff_set_status", "staff_whoami"])
    .concat(["approval_request_approve", "approval_request_create", "approval_request_list", "staff_role_grant", "step_up_abort", "step_up_begin", "step_up_finish", "step_up_intent_view", "step_up_propose"]).concat(["service_token_issue"])
    .concat(["passkey_add_own_abort", "passkey_add_own_begin", "passkey_add_own_finish", "staff_role_revoke"]).sort()),
    "H02-C50 服務帳號只能執行 6 個 passkey 函式＋4 個 session 函式（H02-D）＋6 個 RBAC／管理函式（H02-E）＋9 個 step-up／雙人核准函式（H02-F）＋1 個權杖簽發函式（H02-G）＋4 個本人加 passkey／撤銷角色函式（I-A）", exposed.join(","));
  const bad = fns.filter((f: any) => !(f.proconfig ?? []).some((c: string) => c.startsWith("search_path=") && c.trim().endsWith("pg_temp")));
  check(bad.length === 0, "H02-C50 所有函式固定 search_path 且 pg_temp 最後", bad.map((f: any) => f.proname).join(","));
}
} catch (e) {
  check(false, "H02-C99 未預期例外（後續項目未執行）", codeOf(e) + "\n" + (e as Error)?.stack);
}
const failed = h.print();
await h.end();
process.exit(failed ? 1 : 0);
