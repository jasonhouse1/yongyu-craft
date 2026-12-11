// WO-H02-K06-IDENTITY-01 · H02-D：Session、登入、登出、停權的真 PostgreSQL 端對端驗收。
//
// 只在 CI 拋棄式 PostgreSQL 執行：H02_DATABASE_URL=… node --import tsx apps/backend/prisma/staff-identity/h02-d-acceptance.ts
// 服務以 yy_identity_svc 自己的登入連線；時間倒退只在管理連線以 session_replication_role=replica 模擬（拋棄式資料庫）。
// D-F04：競態測試以多條連線＋明確同步點（pg_stat_activity 確認對方正在等列鎖）交錯兩筆交易，不靠固定延遲。
import { randomBytes } from "node:crypto";
import { harness, simulatedGrant } from "./h02-ci-lib.mjs";
import { PgIdentityPasskeyStore } from "../../src/modules/staff-identity/pg-store";
import { PasskeyError, StaffPasskeyService, newEnrollmentToken, sha256hex } from "../../src/modules/staff-identity/passkey.service";
import { PgIdentitySessionStore, StaffSessionService } from "../../src/modules/staff-identity/session.service";
import { SoftAuthenticator } from "../../src/modules/staff-identity/testing/soft-authenticator";

const h = harness("H02-D");
const { check, errOf, codeOf, denied } = h;
const { admin, owner } = await h.setup();
const svcPool = h.pool("yy_identity_svc", 10);
const svcRaw = await h.connect(h.urlAs("yy_identity_svc"));
const ORIGIN = "https://admin.yongyu.test";
const passkeys = new StaffPasskeyService({ rpId: "admin.yongyu.test", rpName: "永裕工藝後台（CI）", origins: [ORIGIN] }, new PgIdentityPasskeyStore(svcPool));
const sessStore = new PgIdentitySessionStore(svcPool);
const sessions = new StaffSessionService(sessStore);
const CFG = { rpId: "admin.yongyu.test", rpName: "永裕工藝後台（CI）", origins: [ORIGIN] };
/** 一條獨立的服務連線（可手動 BEGIN/COMMIT 並取得 pid 作同步點） */
const svcLane = async () => {
  const c = await h.connect(h.urlAs("yy_identity_svc"));
  const pid = (await c.query("SELECT pg_backend_pid() p")).rows[0].p as number;
  return { c, pid, passkeys: new StaffPasskeyService(CFG, new PgIdentityPasskeyStore(c)), sessions: new StaffSessionService(new PgIdentitySessionStore(c)) };
};
/** 擁有者身分的獨立連線（模擬另一筆管理交易） */
const ownerLane = async () => {
  const c = await h.connect(h.adminUrl);
  await c.query(`SET TimeZone = 'UTC'`);
  await c.query(`SET ROLE yy_identity_owner`);
  return { c, pid: (await c.query("SELECT pg_backend_pid() p")).rows[0].p as number };
};
const sleep = (ms: number) => new Promise((x) => setTimeout(x, ms));
/** 同步點：等到指定連線確實卡在列鎖上 */
const waitLocked = async (pid: number) => {
  for (let i = 0; i < 250; i++) {
    const r = (await admin.query(`SELECT wait_event_type FROM pg_stat_activity WHERE pid=$1`, [pid])).rows[0];
    if (r?.wait_event_type === "Lock") return true;
    await sleep(20);
  }
  return false;
};
const BAD = new Set(["40P01", "55P03", "57014"]); // deadlock、lock_timeout、statement_timeout
/** H02-F: revoking your own passkey needs a one-time grant for exactly that passkey (owner-simulated here; real ceremony in F) */
const stepUp = (token: string, pk: string) => simulatedGrant(owner, sha256hex(token), "passkey.revoke_own", pk);

const S = (c: string) => `stf_${c.repeat(16)}`;
const [P, Q, R] = ["p", "q", "r"].map(S);
let n = 0;
const enroll = async (staff: string, auth: SoftAuthenticator) => {
  const t = newEnrollmentToken();
  await owner.query(`INSERT INTO identity.staff_enrollment(id,staff_id,token_hash,issued_by,expires_at) VALUES ($1,$2,$3,'bootstrap:offline',(now() AT TIME ZONE 'UTC') + interval '1 hour')`,
    [`enr_${String(++n).padStart(16, "0")}`, staff, t.tokenHash]);
  return (await passkeys.finishRegistration(t.token, auth.register(await passkeys.beginRegistration(t.token)))).credentialPk;
};
const tokens: string[] = [];
const login = async (a: SoftAuthenticator, svc = passkeys) => {
  const b = await svc.beginLogin();
  tokens.push(b.preloginToken);
  const r = await svc.finishLogin(a.login(b.options), b.preloginToken);
  tokens.push(r.session.token, r.session.csrfToken);
  return r;
};
const row = async (token: string) => (await owner.query(`SELECT * FROM identity.staff_session WHERE id_hash=$1`, [sha256hex(token)])).rows[0];
/** 只在拋棄式資料庫：管理連線暫停觸發器，把 session 時間整體往回推（模擬經過時間） */
const age = async (token: string, minutes: number) => {
  await admin.query("BEGIN");
  await admin.query("SET LOCAL session_replication_role = replica");
  await admin.query(`UPDATE identity.staff_session SET created_at = created_at - make_interval(mins => $2), last_seen_at = last_seen_at - make_interval(mins => $2),
                       absolute_expires_at = absolute_expires_at - make_interval(mins => $2) WHERE id_hash=$1`, [sha256hex(token), minutes]);
  await admin.query("COMMIT");
};

try {
const ap = new SoftAuthenticator(-7, ORIGIN);
const ap2 = new SoftAuthenticator(-8, ORIGIN);
const aq = new SoftAuthenticator(-7, ORIGIN);
const ar = new SoftAuthenticator(-7, ORIGIN);
let crdP = "", crdP2 = "", crdQ = "";
{
  for (const [id, nm] of [[P, "合成甲"], [Q, "合成乙"], [R, "合成丙"]]) {
    await owner.query(`INSERT INTO identity.staff(id,display_name,created_by) VALUES ($1,$2,'bootstrap:offline')`, [id, nm]);
  }
  crdP = await enroll(P, ap);
  crdP2 = await enroll(P, ap2);
  crdQ = await enroll(Q, aq);
  await enroll(R, ar);
}

// ── 1. 登入建立 session（B-F02）──────────────────────────────────────────────
{
  const r = await login(ap);
  const s = await row(r.session.token);
  const life = (s.absolute_expires_at - s.created_at) / 3600e3;
  check(s && s.staff_id === P && s.credential_id === crdP && s.csrf_hash === sha256hex(r.session.csrfToken) && Math.abs(life - 12) < 0.001 && !s.revoked_at,
    "H02-D01 登入同交易建立 session：綁該員工與所用憑證、只存雜湊、絕對 12 小時", JSON.stringify(s));
  check(Math.abs(r.session.expiresAt.getTime() - Date.now() - 12 * 3600e3) < 60e3, "H02-D01 回傳的到期時間為 UTC 正確值（timestamptz，不受伺服器時區影響）");
  const v = await sessions.validate(r.session.token);
  check(v?.staffId === P && v.credentialPk === crdP && v.stepUpAt === null, "H02-D02 有效 session 驗證通過", JSON.stringify(v));
  check((await sessions.validate(randomBytes(32).toString("base64url"))) === null && (await sessions.validate("x")) === null && (await sessions.validate(r.session.csrfToken)) === null,
    "H02-D02 隨機、格式錯誤、拿 CSRF token 當 session → 無效");
  const e1 = await errOf(svcRaw.query(`INSERT INTO identity.staff_session(id_hash,staff_id,credential_id,absolute_expires_at,csrf_hash) VALUES ($1,$2,$3,now()+interval '1 hour',$4)`,
    [sha256hex("a"), P, crdP, sha256hex("b")]));
  check(denied(e1), "H02-D03 服務帳號不能直接建立 session（只能經 passkey 登入）", codeOf(e1));
  const e2 = await errOf(svcRaw.query(`SELECT identity.session_lock($1, false)`, [sha256hex("a")]));
  check(denied(e2), "H02-D03 服務帳號不能呼叫內部 session_lock", codeOf(e2));
  const ins = (staff: string, crd: string) => owner.query(
    `INSERT INTO identity.staff_session(id_hash,staff_id,credential_id,absolute_expires_at,csrf_hash) VALUES ($1,$2,$3,(now() AT TIME ZONE 'UTC') + interval '1 hour',$4)`,
    [sha256hex(randomBytes(8).toString("hex")), staff, crd, sha256hex(randomBytes(8).toString("hex"))]);
  const e3 = await errOf(ins(P, crdQ));
  check(e3?.code === "23514", "H02-D04 session 的憑證必須屬於同一員工（即使由擁有者直接寫入）", codeOf(e3));

  // D-F04：session INSERT 失敗 → challenge、計數、稽核、session 全部回滾
  const BIND = sha256hex("synthetic-prelogin");
  const ch = sha256hex(randomBytes(32).toString("base64url"));
  await new PgIdentityPasskeyStore(svcPool).loginBegin(ch, BIND);
  const cnt0 = Number((await owner.query(`SELECT sign_count FROM identity.staff_credential WHERE id=$1`, [crdP])).rows[0].sign_count);
  const aud0 = (await owner.query(`SELECT count(*)::int n FROM identity.audit`)).rows[0].n;
  const ses0 = (await owner.query(`SELECT count(*)::int n FROM identity.staff_session`)).rows[0].n;
  const eDup = await errOf(new PgIdentityPasskeyStore(svcPool).loginFinish({ challengeHash: ch, bindingHash: BIND, credentialId: ap.id, newCount: cnt0 + 5,
    userVerified: true, userHandle: ap.userHandle, sessionHash: sha256hex(r.session.token), csrfHash: sha256hex("fresh-csrf") }));
  const chRow = (await owner.query(`SELECT consumed_at FROM identity.webauthn_challenge WHERE challenge_hash=$1`, [ch])).rows[0];
  const cnt1 = Number((await owner.query(`SELECT sign_count FROM identity.staff_credential WHERE id=$1`, [crdP])).rows[0].sign_count);
  const aud1 = (await owner.query(`SELECT count(*)::int n FROM identity.audit`)).rows[0].n;
  const ses1 = (await owner.query(`SELECT count(*)::int n FROM identity.staff_session`)).rows[0].n;
  check(eDup?.code === "23505" && chRow.consumed_at === null && cnt1 === cnt0 && aud1 === aud0 && ses1 === ses0,
    "H02-D16 session 寫入失敗時整筆回滾：挑戰未消耗、計數未變、無稽核、無 session", JSON.stringify({ code: eDup?.code, chRow, cnt0, cnt1, aud0, aud1, ses0, ses1 }));

  // D-F04：身分混用——顧客 JWT、Admin Key、CSRF token 不能當成員工 session
  const jwt = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJtZW1iZXIifQ.c2lnbmF0dXJlLXN5bnRoZXRpYw";
  const mixed = await Promise.all([jwt, "synthetic-admin-key-0000000000000000000000000000", r.session.csrfToken].map(async (t) =>
    (await sessions.validate(t)) === null && (await sessStore.validate(sha256hex(t))) === null));
  check(mixed.every(Boolean), "H02-D17 顧客 JWT、Admin Key、CSRF token 都不會被當成員工 session（服務層與資料庫層）");
  const app = await h.connect(h.urlAs("yy_app"));
  const eApp = await errOf(app.query(`SELECT * FROM identity.session_validate($1)`, [sha256hex(r.session.token)]));
  check(denied(eApp), "H02-D17 一般後台 yy_app 不能呼叫 session 函式", codeOf(eApp));

  // D-F02：只允許 READ COMMITTED
  for (const lvl of ["REPEATABLE READ", "SERIALIZABLE"]) {
    await svcRaw.query(`BEGIN ISOLATION LEVEL ${lvl}`);
    const e = await errOf(svcRaw.query(`SELECT * FROM identity.session_validate($1)`, [sha256hex(r.session.token)]));
    await svcRaw.query("ROLLBACK");
    check(e?.code === "25000", `H02-D18 ${lvl} 交易驗證 session → 拒絕`, codeOf(e));
  }
}

// ── 2. 閒置、絕對期限、續期 ──────────────────────────────────────────────────────
{
  const r1 = await login(ap);
  await age(r1.session.token, 31);
  check((await sessions.validate(r1.session.token)) === null && (await row(r1.session.token)).revoke_reason === "expired",
    "H02-D05 閒置超過 30 分鐘 → 無效並標記 expired");
  const r2 = await login(ap);
  await age(r2.session.token, 12 * 60 + 1);
  // 只留絕對期限過期：最後活動設成 2 分鐘前（閒置未超過）
  await admin.query("BEGIN");
  await admin.query("SET LOCAL session_replication_role = replica");
  await admin.query(`UPDATE identity.staff_session SET last_seen_at = (now() AT TIME ZONE 'UTC') - interval '2 minutes' WHERE id_hash=$1`, [sha256hex(r2.session.token)]);
  await admin.query("COMMIT");
  check((await sessions.validate(r2.session.token)) === null && (await row(r2.session.token)).revoke_reason === "expired",
    "H02-D05 超過絕對 12 小時 → 無效（不論是否活動）");
  const r3 = await login(ap);
  await age(r3.session.token, 5);
  const before = (await row(r3.session.token)).last_seen_at;
  await sessions.validate(r3.session.token);
  const after = await row(r3.session.token);
  check(after.last_seen_at > before && Math.abs(after.absolute_expires_at - after.created_at - 12 * 3600e3) < 1000,
    "H02-D06 驗證時續期閒置計時，但絕對期限不延長");
  const e = await errOf(owner.query(`UPDATE identity.staff_session SET absolute_expires_at = absolute_expires_at + interval '1 hour' WHERE id_hash=$1`, [sha256hex(r3.session.token)]));
  check(e?.code === "42501", "H02-D06 絕對期限不可延長（即使擁有者）", codeOf(e));

  // D-F02：等待列鎖期間跨過閒置期限 → 取得鎖後以當下時間判定，視為過期
  const r4 = await login(ap);
  await admin.query("BEGIN");
  await admin.query("SET LOCAL session_replication_role = replica");
  await admin.query(`UPDATE identity.staff_session SET created_at = created_at - interval '31 minutes', absolute_expires_at = absolute_expires_at - interval '31 minutes',
                       last_seen_at = (now() AT TIME ZONE 'UTC') - interval '30 minutes' + interval '1200 milliseconds' WHERE id_hash=$1`, [sha256hex(r4.session.token)]);
  await admin.query("COMMIT");
  const hold = await ownerLane();
  const lane = await svcLane();
  await hold.c.query("BEGIN");
  await hold.c.query(`SELECT 1 FROM identity.staff WHERE id=$1 FOR NO KEY UPDATE`, [P]);
  const pend = lane.sessions.validate(r4.session.token);
  const blocked = await waitLocked(lane.pid);
  await sleep(1800);
  await hold.c.query("COMMIT");
  const res = await pend;
  check(blocked && res === null && (await row(r4.session.token)).revoke_reason === "expired",
    "H02-D19 等待列鎖期間跨過閒置期限 → 取得鎖後重新讀時鐘，判定過期", `blocked=${blocked} res=${JSON.stringify(res)}`);
}

// ── 3. 登出 ───────────────────────────────────────────────────────────────────
{
  const r = await login(ap);
  const other = await login(ap2);
  const H = (t: string) => sha256hex(t);
  const csrfBad = [await sessStore.logout(H(r.session.token), H("wrong-csrf")), await sessStore.logout(H(r.session.token), H(other.session.csrfToken)),
    await sessions.logout(r.session.token, undefined), (await sessStore.logoutAll(H(r.session.token), H(other.session.csrfToken))) !== 0,
    (await sessStore.revokeOwnCredential(H(r.session.token), H(other.session.csrfToken), crdP2, await stepUp(r.session.token, crdP2))).ok];
  const csrfAud = (await owner.query(`SELECT count(*)::int n FROM identity.audit WHERE detail->>'reason'='csrf_invalid'`)).rows[0].n;
  check(csrfBad.every((x) => x === false) && (await sessions.validate(r.session.token)) !== null && csrfAud >= 4,
    "H02-D20 登出、全部登出、撤銷 passkey 缺少／錯誤／拿別的 session 的 CSRF → 拒絕並稽核，session 不受影響", JSON.stringify({ csrfBad, csrfAud }));
  check((await sessions.logout(r.session.token, r.session.csrfToken)) === true && (await sessions.validate(r.session.token)) === null
    && (await row(r.session.token)).revoke_reason === "logout", "H02-D07 登出後 session 立即無效");
  check((await sessions.logout(r.session.token, r.session.csrfToken)) === false, "H02-D07 重複登出無作用");
  const a = await login(ap), b = await login(ap2), q = await login(aq);
  const cnt = await sessions.logoutAll(a.session.token, a.session.csrfToken);
  const live = (await owner.query(`SELECT count(*)::int n FROM identity.staff_session WHERE staff_id=$1 AND revoked_at IS NULL`, [P])).rows[0].n;
  check(cnt >= 2 && live === 0 && (await sessions.validate(b.session.token)) === null && (await sessions.validate(q.session.token)) !== null,
    "H02-D08 登出所有裝置：本人全部 session 失效，不影響他人", `cnt=${cnt} live=${live}`);
}

// ── 4. 停權、離職串聯（B-F03）──────────────────────────────────────────────────────
{
  const q1 = await login(aq), q2 = await login(aq);
  await owner.query(`UPDATE identity.staff SET status='suspended' WHERE id=$1`, [Q]);
  const rs = (await owner.query(`SELECT revoke_reason FROM identity.staff_session WHERE staff_id=$1`, [Q])).rows;
  const au = (await owner.query(`SELECT detail FROM identity.audit WHERE action='staff.suspended' AND target=$1 ORDER BY id DESC LIMIT 1`, [Q])).rows[0];
  check(rs.every((x: any) => x.revoke_reason) && (await sessions.validate(q1.session.token)) === null && (await sessions.validate(q2.session.token)) === null
    && au?.detail?.sessions_revoked >= 2, "H02-D09 停權同交易撤銷該員工全部 session 並記稽核", JSON.stringify({ rs, au }));
  await owner.query(`UPDATE identity.staff SET status='active' WHERE id=$1`, [Q]);
  check((await sessions.validate(q1.session.token)) === null, "H02-D09 復權不會讓舊 session 復活");

  // D-F04 真交錯①：停權交易已持鎖未提交 → 登入在列鎖上等待（同步點）→ 停權提交 → 登入被拒，不留有效 session
  {
    const lane = await svcLane();
    const hold = await ownerLane();
    const b = await lane.passkeys.beginLogin();
    tokens.push(b.preloginToken);
    const resp = aq.login(b.options);
    await hold.c.query("BEGIN");
    await hold.c.query(`UPDATE identity.staff SET status='suspended' WHERE id=$1`, [Q]);
    const pending = errOf(lane.passkeys.finishLogin(resp, b.preloginToken));
    const blocked = await waitLocked(lane.pid);
    await hold.c.query("COMMIT");
    const e = await pending;
    const live = (await owner.query(`SELECT count(*)::int n FROM identity.staff_session WHERE staff_id=$1 AND revoked_at IS NULL`, [Q])).rows[0].n;
    check(blocked && e instanceof PasskeyError && live === 0, "H02-D10 停權先持鎖：登入確實等待列鎖，提交後被拒，不留有效 session", `blocked=${blocked} ${codeOf(e)} live=${live}`);
  }
  // D-F04 真交錯②：登入交易已建立 session 未提交 → 停權在列鎖上等待（同步點）→ 登入提交 → 停權完成並撤銷該 session
  {
    await owner.query(`UPDATE identity.staff SET status='active' WHERE id=$1`, [Q]);
    const lane = await svcLane();
    const hold = await ownerLane();
    await lane.c.query("BEGIN");
    const okLogin = await login(aq, lane.passkeys);
    const susp = errOf(hold.c.query(`UPDATE identity.staff SET status='suspended' WHERE id=$1`, [Q]));
    const blocked = await waitLocked(hold.pid);
    await lane.c.query("COMMIT");
    const eS = await susp;
    const sr = await row(okLogin.session.token);
    check(blocked && eS === null && sr.revoke_reason === "staff_suspended" && (await sessions.validate(okLogin.session.token)) === null,
      "H02-D10 登入先持鎖：停權確實等待，登入提交後停權完成，新 session 一併撤銷", `blocked=${blocked} ${codeOf(eS)} ${sr?.revoke_reason}`);
  }

  const r1 = await login(ar);
  await owner.query(`UPDATE identity.staff SET status='offboarded' WHERE id=$1`, [R]);
  check((await sessions.validate(r1.session.token)) === null && (await row(r1.session.token)).revoke_reason === "staff_suspended",
    "H02-D11 離職同樣撤銷全部 session");
  const e2 = await errOf(login(ar));
  check(e2 instanceof PasskeyError, "H02-D11 離職員工不能再登入");
}

// ── 5. 撤銷自己的 passkey ────────────────────────────────────────────────────────
{
  const viaP2 = await login(ap2);
  const viaP = await login(ap);
  const noStep = await sessStore.revokeOwnCredential(sha256hex(viaP2.session.token), sha256hex(viaP2.session.csrfToken), crdP, null as unknown as string);
  const wrongPk = await sessStore.revokeOwnCredential(sha256hex(viaP2.session.token), sha256hex(viaP2.session.csrfToken), crdP, await stepUp(viaP2.session.token, crdP2));
  check(!noStep.ok && noStep.reason === "step_up_required" && !wrongPk.ok && wrongPk.reason === "step_up_mismatch"
    && (await owner.query(`SELECT revoked_at FROM identity.staff_credential WHERE id=$1`, [crdP])).rows[0].revoked_at === null,
    "H02-D21 撤銷 passkey 沒有授權單，或授權單綁別的 passkey → 拒絕（F-16 單次授權單）", JSON.stringify({ noStep, wrongPk }));
  check((await sessions.revokeOwnCredential(viaP2.session.token, viaP2.session.csrfToken, crdQ, await stepUp(viaP2.session.token, crdQ))) === false
    && (await owner.query(`SELECT revoked_at FROM identity.staff_credential WHERE id=$1`, [crdQ])).rows[0].revoked_at === null,
    "H02-D12 不能撤銷他人的 passkey");
  check((await sessions.revokeOwnCredential(viaP2.session.token, viaP2.session.csrfToken, crdP, await stepUp(viaP2.session.token, crdP))) === true
    && (await sessions.validate(viaP.session.token)) === null && (await sessions.validate(viaP2.session.token)) !== null,
    "H02-D12 撤銷自己的另一把 passkey：以它建立的 session 同時失效，目前 session 保留");
  check((await sessions.revokeOwnCredential(viaP2.session.token, viaP2.session.csrfToken, crdP2, await stepUp(viaP2.session.token, crdP2))) === false
    && (await owner.query(`SELECT revoked_at FROM identity.staff_credential WHERE id=$1`, [crdP2])).rows[0].revoked_at === null,
    "H02-D13 不能撤銷自己最後一把 passkey（避免自鎖）");
  const e = await errOf(login(ap));
  check(e instanceof PasskeyError, "H02-D13 已撤銷的 passkey 不能再登入");
}

// ── 5b. 鎖定順序壓力（D-F01）：各種並行組合都不得出現死鎖、鎖逾時或語句逾時 ───────────────────────
{
  const [T, U] = ["t", "u"].map(S);
  for (const id of [T, U]) await owner.query(`INSERT INTO identity.staff(id,display_name,created_by) VALUES ($1,'合成壓測','bootstrap:offline')`, [id]);
  const at = [new SoftAuthenticator(-7, ORIGIN), new SoftAuthenticator(-7, ORIGIN), new SoftAuthenticator(-7, ORIGIN)];
  const crdT: string[] = [];
  for (const a of at) crdT.push(await enroll(T, a));
  const au = [new SoftAuthenticator(-7, ORIGIN), new SoftAuthenticator(-7, ORIGIN)];
  const crdU: string[] = [];
  for (const a of au) crdU.push(await enroll(U, a));
  const o2 = await ownerLane();
  const codes: string[] = [];
  const run = async (ps: Promise<unknown>[]) => {
    const rs = await Promise.all(ps.map((p) => p.then((v) => ({ v, e: null as unknown }), (e) => ({ v: undefined, e }))));
    for (const x of rs) if (x.e) codes.push((x.e as { code?: string }).code ?? "ERR");
    return rs.map((x) => x.v);
  };

  // ① 驗證 × 停權（5 輪）
  for (let i = 0; i < 5; i++) {
    const s1 = await login(at[0]), s2 = await login(at[1]);
    await run([sessions.validate(s1.session.token), sessions.validate(s2.session.token), sessions.validate(s1.session.token),
      o2.c.query(`UPDATE identity.staff SET status='suspended' WHERE id=$1`, [T]), sessions.validate(s2.session.token)]);
    const live = (await owner.query(`SELECT count(*)::int n FROM identity.staff_session WHERE staff_id=$1 AND revoked_at IS NULL`, [T])).rows[0].n;
    if (live !== 0) codes.push("LIVE_AFTER_SUSPEND");
    await owner.query(`UPDATE identity.staff SET status='active' WHERE id=$1`, [T]);
  }
  // ② 兩個裝置同時「全部登出」＋驗證（5 輪）
  let sumOk = true;
  for (let i = 0; i < 5; i++) {
    const s1 = await login(at[0]), s2 = await login(at[1]), s3 = await login(at[2]);
    const [n1, n2] = await run([sessions.logoutAll(s1.session.token, s1.session.csrfToken), sessions.logoutAll(s2.session.token, s2.session.csrfToken),
      sessions.validate(s3.session.token), sessions.validate(s3.session.token)]) as number[];
    if ((n1 ?? 0) + (n2 ?? 0) !== 3 || Math.min(n1 ?? 0, n2 ?? 0) !== 0) sumOk = false;
  }
  // ③ 兩個裝置同時互相撤銷對方的 passkey（交叉）
  const d1 = await login(at[0]), d2 = await login(at[1]);
  const g1 = await stepUp(d1.session.token, crdT[1]);
  const g2 = await stepUp(d2.session.token, crdT[0]);
  const [x1, x2] = await run([sessions.revokeOwnCredential(d1.session.token, d1.session.csrfToken, crdT[1], g1),
    sessions.revokeOwnCredential(d2.session.token, d2.session.csrfToken, crdT[0], g2),
    sessions.validate(d1.session.token), sessions.validate(d2.session.token)]) as boolean[];
  const leftT = (await owner.query(`SELECT count(*)::int n FROM identity.staff_credential WHERE staff_id=$1 AND revoked_at IS NULL`, [T])).rows[0].n;
  // ④ 驗證 × 離線撤銷憑證 × 登入
  const u1 = await login(au[0]), u2 = await login(au[1]);
  await run([sessions.validate(u1.session.token), o2.c.query(`SELECT identity.credential_revoke('bootstrap:offline',$1,'lost_device')`, [crdU[0]]),
    sessions.validate(u1.session.token), sessions.validate(u2.session.token), login(au[1])]);
  const u1dead = (await sessions.validate(u1.session.token)) === null;
  const bad = codes.filter((c) => BAD.has(c));
  check(bad.length === 0 && codes.length === 0, "H02-D22 驗證×停權、全部登出×全部登出、互撤憑證、驗證×撤銷×登入並行：零死鎖、零逾時、零例外", codes.join(","));
  check(sumOk, "H02-D22 兩裝置同時全部登出：序列化，恰好一方撤銷全部 3 個 session");
  check([x1, x2].filter((x) => x === true).length === 1 && leftT === 2, "H02-D23 兩裝置交叉互撤：序列化，恰好一方成功（另一方的 session 已隨憑證失效）", JSON.stringify({ x1, x2, leftT }));
  check(u1dead, "H02-D24 並行中的離線撤銷完成後，以該憑證建立的 session 失效");
}

// ── 6. 縱深：即使 session 未被串聯撤銷，驗證仍檢查員工與憑證狀態 ─────────────────────────
{
  const v = await login(ap2);
  await admin.query("BEGIN");
  await admin.query("SET LOCAL session_replication_role = replica");
  await admin.query(`UPDATE identity.staff SET status='suspended' WHERE id=$1`, [P]); // 觸發器停用 → 串聯未發生
  await admin.query("COMMIT");
  const stillOpen = (await row(v.session.token)).revoked_at === null;
  check(stillOpen && (await sessions.validate(v.session.token)) === null, "H02-D14 串聯被繞過時，驗證仍因員工停權而拒絕");
}

// ── 7. 稽核與秘密 ─────────────────────────────────────────────────────────────
{
  const dump = (await owner.query(`SELECT string_agg(coalesce(target,'') || ' ' || detail::text, E'\\n') t FROM identity.audit`)).rows[0].t as string;
  const leaked = tokens.filter((t) => dump.includes(t) || dump.includes(sha256hex(t)));
  check(leaked.length === 0 && !/[0-9a-f]{64}/.test(dump), "H02-D15 稽核不含任何測試 token（session／CSRF／預登入）或其雜湊，也不含任何 64 位十六進位雜湊", `${tokens.length} tokens, leaked=${leaked.length}`);
  const plain = (await owner.query(`SELECT count(*)::int n FROM identity.staff_session WHERE id_hash = ANY($1) OR csrf_hash = ANY($1)`, [tokens])).rows[0].n;
  check(plain === 0, "H02-D15 資料庫不存 session／CSRF 原值");
  const acts = (await owner.query(`SELECT DISTINCT action FROM identity.audit WHERE action LIKE 'session.%' OR action LIKE 'staff.%'`)).rows.map((x: any) => x.action).sort();
  check(["session.logout", "session.logout_all", "staff.offboarded", "staff.suspended"].every((a) => acts.includes(a)), "H02-D15 登出、全部登出、停權、離職皆有稽核", acts.join(","));
}
} catch (e) {
  check(false, "H02-D99 未預期例外（後續項目未執行）", codeOf(e) + "\n" + (e as Error)?.stack);
}
const failed = h.print();
await h.end();
process.exit(failed ? 1 : 0);
