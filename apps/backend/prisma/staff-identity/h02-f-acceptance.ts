// WO-H02-K06-IDENTITY-01 · H02-F：step-up 儀式、可信操作意圖、雙人核准——真 PostgreSQL＋真 HTTP＋真 WebAuthn 驗收。
//
// 只在 CI 拋棄式 PostgreSQL 執行：H02_DATABASE_URL=… node --import tsx apps/backend/prisma/staff-identity/h02-f-acceptance.ts
// 本檔的每一張授權單都經由 HTTP 走完整儀式取得：提出 → H02 確認頁讀回 → passkey 斷言（SimpleWebAuthn 驗簽）→ 資料庫簽發。
// 不使用擁有者直接寫入授權單（GPT 3f00a42：那只能當 E 段消耗機制的隔離測試）。擁有者連線只用來建立合成組織、
// 模擬離線操作（撤銷角色、離線撤銷憑證）與時間平移。
import express from "express";
import type { AddressInfo } from "node:net";
import { harness } from "./h02-ci-lib.mjs";
import { PgIdentityPasskeyStore } from "../../src/modules/staff-identity/pg-store";
import { StaffPasskeyService, newEnrollmentToken, sha256hex } from "../../src/modules/staff-identity/passkey.service";
import { PgIdentitySessionStore, StaffSessionService } from "../../src/modules/staff-identity/session.service";
import { PgIdentityAccessStore, StaffAccessService } from "../../src/modules/staff-identity/access.service";
import { createStaffIdentityRouter } from "../../src/modules/staff-identity/staff-identity.router";
import { PgIdentityStepUpStore, StaffStepUpService } from "../../src/modules/staff-identity/step-up.service";
import { SoftAuthenticator } from "../../src/modules/staff-identity/testing/soft-authenticator";

const h = harness("H02-F");
const { check, errOf, codeOf, denied } = h;
const { admin, owner } = await h.setup();
const svcPool = h.pool("yy_identity_svc", 10);
const svcRaw = await h.connect(h.urlAs("yy_identity_svc"));
const appRaw = await h.connect(h.urlAs("yy_app"));
const ORIGIN = "https://admin.yongyu.test";
const CFG = { rpId: "admin.yongyu.test", rpName: "永裕工藝後台（CI）", origins: [ORIGIN] };
const deps = {
  passkeys: new StaffPasskeyService(CFG, new PgIdentityPasskeyStore(svcPool)),
  sessions: new StaffSessionService(new PgIdentitySessionStore(svcPool)),
  access: new StaffAccessService(new PgIdentityAccessStore(svcPool)),
  stepUp: new StaffStepUpService(CFG, new PgIdentityStepUpStore(svcPool)),
  origins: CFG.origins,
};
const app = express();
app.use("/staff-auth", createStaffIdentityRouter({ ...deps, limits: { windowMs: 60_000, max: 100_000, authMax: 100_000 } }));
app.use("/limited", createStaffIdentityRouter({ ...deps, limits: { windowMs: 60_000, max: 5, authMax: 3 } }));
const server = app.listen(0, "127.0.0.1");
await new Promise((x) => server.once("listening", x));
const ROOT = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

const tokens: string[] = [];
const sleep = (ms: number) => new Promise((x) => setTimeout(x, ms));

class Browser {
  cookies = new Map<string, string>();
  raw: string[] = [];
  csrf = "";
  constructor(readonly base = "/staff-auth") {}
  get session() { return this.cookies.get("__Host-yy_staff_session") ?? ""; }
  async req(method: string, path: string, o: { body?: unknown; rawBody?: string; headers?: Record<string, string>; origin?: string | null; csrf?: string | null } = {}) {
    const headers: Record<string, string> = { "content-type": "application/json", "sec-fetch-site": "same-origin", ...o.headers };
    if (o.origin !== null) headers.origin = o.origin ?? ORIGIN;
    const csrf = o.csrf === undefined ? this.csrf : o.csrf;
    if (csrf) headers["x-yy-staff-csrf"] = csrf;
    if (this.cookies.size) headers.cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
    const res = await fetch(ROOT + this.base + path, { method, headers, body: o.rawBody ?? (o.body === undefined ? undefined : JSON.stringify(o.body)) });
    for (const sc of res.headers.getSetCookie()) {
      this.raw.push(sc);
      const [kv, ...attrs] = sc.split(";");
      const name = kv.slice(0, kv.indexOf("="));
      const val = kv.slice(kv.indexOf("=") + 1);
      const gone = !val || attrs.some((a) => /^\s*expires=Thu, 01 Jan 1970/i.test(a) || /^\s*max-age=0\b/i.test(a));
      if (gone) this.cookies.delete(name);
      else { this.cookies.set(name, val); tokens.push(val); }
    }
    return res;
  }
  async login(a: SoftAuthenticator) {
    const opts = await (await this.req("POST", "/login/begin")).json();
    const r = await this.req("POST", "/login/finish", { body: a.login(opts) });
    if (r.status !== 200) throw new Error(`login ${r.status}`);
    const j = await r.json();
    this.csrf = j.csrfToken;
    tokens.push(j.csrfToken);
    return this;
  }
}

/** Full step-up over HTTP: propose → trusted view → begin → passkey assertion → grant id ("" on failure) */
const propose = async (b: Browser, action: string, target: string, params: Record<string, string> = {}) => {
  const r = await b.req("POST", "/step-up/intents", { body: { action, target, params } });
  return r.status === 201 ? ((await r.json()).intentId as string) : "";
};
const confirm = async (b: Browser, a: SoftAuthenticator, intentId: string, tamper: Parameters<SoftAuthenticator["login"]>[1] = {}) => {
  const begin = await b.req("POST", `/step-up/intents/${intentId}/begin`);
  if (begin.status !== 200) return "";
  const fin = await b.req("POST", `/step-up/intents/${intentId}/finish`, { body: { response: a.login(await begin.json(), tamper) } });
  return fin.status === 200 ? ((await fin.json()).grantId as string) : "";
};
const ceremony = async (b: Browser, a: SoftAuthenticator, action: string, target: string, params: Record<string, string> = {}) => {
  const id = await propose(b, action, target, params);
  return id ? confirm(b, a, id) : "";
};

const S = (c: string) => `stf_${c.repeat(16)}`;
const [A, A2, V, V2, T1, T2, T3, T4, X] = ["a", "b", "v", "w", "p", "q", "r", "s", "x"].map(S);
let nEnr = 0, nGrt = 0;
const offlineInvite = async (staff: string) => {
  const t = newEnrollmentToken();
  await owner.query(`INSERT INTO identity.staff_enrollment(id,staff_id,token_hash,issued_by,expires_at) VALUES ($1,$2,$3,'bootstrap:offline',(now() AT TIME ZONE 'UTC') + interval '1 hour')`,
    [`enr_f${String(++nEnr).padStart(15, "0")}`, staff, t.tokenHash]);
  tokens.push(t.token);
  return t.token;
};
const registerViaHttp = async (token: string, a: SoftAuthenticator) => {
  const b = new Browser();
  const begin = await b.req("POST", "/register/begin", { body: { enrollmentToken: token } });
  if (begin.status !== 200) return begin.status;
  return (await b.req("POST", "/register/finish", { body: { enrollmentToken: token, response: a.register(await begin.json()) } })).status;
};
const grantRole = (staff: string, role: string, by: string, approver?: string) =>
  owner.query(`INSERT INTO identity.staff_role(id,staff_id,role_key,granted_by,approved_by) VALUES ($1,$2,$3,$4,$5)`,
    [`grt_f${String(++nGrt).padStart(15, "0")}`, staff, role, by, approver ?? null]);
const revokeRole = (staff: string, role: string) =>
  owner.query(`UPDATE identity.staff_role SET revoked_at = now() AT TIME ZONE 'UTC', revoked_by = $3 WHERE staff_id=$1 AND role_key=$2 AND revoked_at IS NULL`, [staff, role, `user:${A}`]);
const status = async (id: string) => (await owner.query(`SELECT status FROM identity.staff WHERE id=$1`, [id])).rows[0].status as string;
const hasRole = async (id: string, role: string) =>
  (await owner.query(`SELECT count(*)::int n FROM identity.staff_role WHERE staff_id=$1 AND role_key=$2 AND revoked_at IS NULL`, [id, role])).rows[0].n === 1;
const grantRow = async (id: string) => (await owner.query(`SELECT * FROM identity.step_up_grant WHERE id=$1`, [id])).rows[0];
const lastAudit = async (action: string) =>
  (await owner.query(`SELECT actor, target, outcome, detail FROM identity.audit WHERE action=$1 ORDER BY id DESC LIMIT 1`, [action])).rows[0];
const crd = async (staff: string, credentialId: string) =>
  (await owner.query(`SELECT id FROM identity.staff_credential WHERE staff_id=$1 AND credential_id=$2`, [staff, credentialId])).rows[0].id as string;
const waitLocked = async (pid: number) => {
  for (let i = 0; i < 250; i++) {
    if ((await admin.query(`SELECT wait_event_type FROM pg_stat_activity WHERE pid=$1`, [pid])).rows[0]?.wait_event_type === "Lock") return true;
    await sleep(20);
  }
  return false;
};
const svcLane = async () => {
  const c = await h.connect(h.urlAs("yy_identity_svc"));
  return { c, pid: (await c.query("SELECT pg_backend_pid() p")).rows[0].p as number, access: new StaffAccessService(new PgIdentityAccessStore(c)) };
};
const post = (b: Browser, path: string, body: object = {}) => b.req("POST", path, { body });
const errorOf = async (r: Response) => { try { return (await r.json()).error as string; } catch { return ""; } };

try {
// ── 0. 合成組織 ────────────────────────────────────────────────────────────────
const au: Record<string, SoftAuthenticator> = {};
const [aA2, aA3] = [new SoftAuthenticator(-8, ORIGIN), new SoftAuthenticator(-257, ORIGIN)];
{
  for (const id of [A, A2, V, V2, T1, T2, T3, T4, X]) {
    await owner.query(`INSERT INTO identity.staff(id,display_name,created_by) VALUES ($1,$2,'bootstrap:offline')`, [id, `F 合成 ${id.slice(4, 5)}`]);
    au[id] = new SoftAuthenticator(-7, ORIGIN);
    if ((await registerViaHttp(await offlineInvite(id), au[id])) !== 204) throw new Error(`register ${id}`);
  }
  for (const a of [aA2, aA3]) if ((await registerViaHttp(await offlineInvite(A), a)) !== 204) throw new Error("register A extra");
  await grantRole(A, "identity_admin", "bootstrap:offline");
  await grantRole(V, "identity_approver", "bootstrap:offline");
  await grantRole(A2, "identity_admin", `user:${A}`, `user:${V}`);
  await grantRole(V2, "identity_approver", `user:${A}`, `user:${V}`);
  check(true, "H02-F00 合成組織：9 位員工經 HTTP 註冊 passkey（管理者甲另有 EdDSA、RS256 兩把），身分管理者／核准者各兩位");
}
const env = (await owner.query(`SELECT identity.deployment_env() e`)).rows[0].e;
check(env === "ci", "H02-F00 部署環境寫入操作摘要（本次為 ci）", env);
const bA = await new Browser().login(au[A]);
const bA2 = await new Browser().login(au[A2]);
const bV = await new Browser().login(au[V]);
const bV2 = await new Browser().login(au[V2]);

// ── 1. F-01：真 WebAuthn 驗證後才簽發授權單；完整流程 ───────────────────────────────
{
  const intent = await propose(bA, "identity.staff.suspended", T4);
  const view = await (await bA.req("GET", `/step-up/intents/${intent}`)).json();
  check(view.action === "identity.staff.suspended" && view.target === T4 && view.targetLabel === "F 合成 s" && view.confirmed === false,
    "H02-F-02 H02 確認頁從資料庫讀回操作內容（動作、目標、目標顯示名），不是由提出的後台聲稱", JSON.stringify(view));
  const g = await confirm(bA, au[A], intent);
  const row = g ? await grantRow(g) : null;
  const it = (await owner.query(`SELECT confirmed_at FROM identity.op_intent WHERE id=$1`, [intent])).rows[0];
  check(!!g && row.credential_id === (await crd(A, au[A].id)) && row.consumed_at === null && it.confirmed_at !== null
    && (await lastAudit("step_up.finish")).outcome === "allow",
    "H02-F-01 passkey 斷言驗簽通過後，資料庫確認意圖並簽發一張授權單（綁該 passkey、未消耗）", JSON.stringify(row));
  const ok = await post(bA, `/staff/${T4}/status`, { status: "suspended", grantId: g });
  check(ok.status === 200 && (await status(T4)) === "suspended" && (await grantRow(g)).consumed_at !== null,
    "H02-F-01 以授權單 id 執行停權：成功並消耗該授權單");
  const replay = await post(bA, `/staff/${T4}/status`, { status: "suspended", grantId: g });
  check(replay.status === 403 && (await lastAudit("identity.staff.suspended")).detail.reason === "step_up_used", "H02-F-04 授權單重放被拒（step_up_used）");
  const again = await confirm(bA, au[A], intent);
  check(again === "", "H02-F-04 已確認的意圖不能再簽第二張授權單");

  // 偽造斷言：未註冊的驗證器、UV=false、外站 origin、被竄改的簽章計數 → 都不簽發
  const before = (await owner.query(`SELECT count(*)::int n FROM identity.step_up_grant`)).rows[0].n;
  const neg = await new Browser().login(au[A]); // 失敗的意圖會佔用每個 session 最多 5 個未確認意圖的額度
  const i1 = await propose(neg, "identity.session.revoke", T1);
  const b1 = await (await neg.req("POST", `/step-up/intents/${i1}/begin`)).json();
  const rogue = await post(neg, `/step-up/intents/${i1}/finish`, { response: new SoftAuthenticator(-7, ORIGIN).login(b1) });
  const after = await post(neg, `/step-up/intents/${i1}/finish`, { response: au[A].login(b1) });
  const i2 = await propose(neg, "identity.session.revoke", T1);
  const noUv = await confirm(neg, au[A], i2, { userVerified: false });
  const i3 = await propose(neg, "identity.session.revoke", T1);
  const foreign = await confirm(neg, au[A], i3, { origin: "https://evil.test" });
  const i4 = await propose(neg, "identity.session.revoke", T1);
  const oldCount = await confirm(neg, au[A], i4, { counter: 1 });
  const i5 = await propose(neg, "identity.session.revoke", T1);
  const i6 = await propose(neg, "identity.session.revoke", T1);
  const n = (await owner.query(`SELECT count(*)::int n FROM identity.step_up_grant`)).rows[0].n;
  check(!!i1 && !!i5 && i6 === "" && (await lastAudit("step_up.propose")).detail.reason === "too_many_open_intents",
    "H02-F 每個 session 最多 5 個未確認的操作意圖（防止濫發挑戰）");
  check(rogue.status === 403 && after.status === 403 && !noUv && !foreign && !oldCount && n === before,
    "H02-F-01 未註冊驗證器、用者未驗證、外站 origin、簽章計數倒退 → 不簽發；失敗即燒掉該挑戰（同一挑戰不能再用真斷言補簽）",
    `${rogue.status} ${after.status} ${n}/${before}`);
}

// ── 2. F-02：Challenge 不得跨 Session、跨操作 ──────────────────────────────────────
{
  const other = await new Browser().login(au[A]); // 同一位員工的另一個 session
  const i1 = await propose(bA, "identity.session.revoke", T1);
  const seen = await other.req("GET", `/step-up/intents/${i1}`);
  const begin1 = await (await bA.req("POST", `/step-up/intents/${i1}/begin`)).json();
  const cross = await post(other, `/step-up/intents/${i1}/finish`, { response: au[A].login(begin1) });
  check(seen.status === 404 && cross.status === 403, "H02-F-02 意圖只有提出它的 session 看得到、確認得了（同一員工另一 session 也不行）", `${seen.status} ${cross.status}`);

  const i2 = await propose(bA, "identity.session.revoke", T1);
  const i3 = await propose(bA, "identity.staff.suspended", T1);
  const begin2 = await (await bA.req("POST", `/step-up/intents/${i2}/begin`)).json();
  const swapped = await post(bA, `/step-up/intents/${i3}/finish`, { response: au[A].login(begin2) });
  const right = await post(bA, `/step-up/intents/${i2}/finish`, { response: au[A].login(begin2) });
  const g2 = right.status === 200 ? (await right.json()).grantId : "";
  check(swapped.status === 403 && !!g2 && (await owner.query(`SELECT confirmed_at FROM identity.op_intent WHERE id=$1`, [i3])).rows[0].confirmed_at === null,
    "H02-F-02 為甲操作取得的挑戰不能拿去確認乙操作（挑戰綁意圖摘要）；原操作仍可正常確認", `${swapped.status} ${right.status}`);
  const r = await post(bA, `/staff/${T1}/sessions/revoke`, { grantId: g2 });
  check(r.status === 200, "H02-F-02 正確綁定的授權單可執行對應操作");
}

// ── 3. F-03：操作參數遭修改後拒絕；不消耗授權單 ────────────────────────────────────
{
  const g = await ceremony(bA, au[A], "identity.role.grant", T1, { role_key: "content_editor" });
  const wrongRole = await post(bA, `/staff/${T1}/roles`, { roleKey: "staff_sales", grantId: g });
  const wrongTarget = await post(bA, `/staff/${T2}/roles`, { roleKey: "content_editor", grantId: g });
  const wrongAction = await post(bA, `/staff/${T1}/sessions/revoke`, { grantId: g });
  const unused = (await grantRow(g)).consumed_at === null;
  const reasons = (await owner.query(`SELECT detail->>'reason' r FROM identity.audit WHERE outcome='deny' ORDER BY id DESC LIMIT 3`)).rows.map((x: { r: string }) => x.r);
  check([wrongRole, wrongTarget, wrongAction].every((x) => x.status === 403) && unused && reasons.every((x: string) => x === "step_up_mismatch"),
    "H02-F-03 授權單綁定角色參數、目標與動作：改任何一項 → 拒絕（step_up_mismatch），且不消耗該授權單", reasons.join(","));
  const ok = await post(bA, `/staff/${T1}/roles`, { roleKey: "content_editor", grantId: g });
  check(ok.status === 200 && (await hasRole(T1, "content_editor")), "H02-F-03 參數一致 → 非敏感角色由一位有權管理者授予");
  const gs = await ceremony(bA, au[A], "identity.role.grant", T1, { role_key: "content_publisher" });
  const sens = await post(bA, `/staff/${T1}/roles`, { roleKey: "content_publisher", grantId: gs });
  check(sens.status === 409 && (await errorOf(sens)) === "requires_dual_approval" && !(await hasRole(T1, "content_publisher")) && (await grantRow(gs)).consumed_at !== null,
    "H02-F-03 敏感角色不能單人直接授予（requires_dual_approval）；合法授權但業務條件不符 → 授權單依政策燒掉");
}

// ── 4. F-04：授權單過期 ──────────────────────────────────────────────────────────
{
  const g = await ceremony(bA, au[A], "identity.session.revoke", T1);
  await admin.query("BEGIN");
  await admin.query("SET LOCAL session_replication_role = replica");
  await admin.query(`UPDATE identity.step_up_grant SET created_at = created_at - interval '6 minutes', expires_at = expires_at - interval '6 minutes' WHERE id=$1`, [g]);
  await admin.query("COMMIT");
  const r = await post(bA, `/staff/${T1}/sessions/revoke`, { grantId: g });
  check(r.status === 403 && (await lastAudit("identity.session.revoke")).detail.reason === "step_up_expired" && (await grantRow(g)).consumed_at === null,
    "H02-F-04 超過 5 分鐘的授權單拒絕（step_up_expired）");
}

// ── 5. F-05：並行消耗恰好一方成功 ──────────────────────────────────────────────────
{
  const g = await ceremony(bA, au[A], "identity.session.revoke", T1);
  const l1 = await svcLane(), l2 = await svcLane();
  await l1.c.query("BEGIN");
  const first = await l1.access.revokeSessions(bA.session, bA.csrf, T1, g);
  const second = l2.access.revokeSessions(bA.session, bA.csrf, T1, g);
  const blocked = await waitLocked(l2.pid);
  await l1.c.query("COMMIT");
  const s2 = await second;
  check(first.ok && blocked && !s2.ok && (await lastAudit("identity.session.revoke")).detail.reason === "step_up_used",
    "H02-F-05 真交錯：第一筆交易持鎖未提交時第二筆等待（同步點），提交後第二筆看到已消耗 → 拒絕", `blocked=${blocked} ${JSON.stringify(s2)}`);
  const g2 = await ceremony(bA, au[A], "identity.session.revoke", T1);
  const rs = await Promise.all([1, 2, 3].map(() => post(bA, `/staff/${T1}/sessions/revoke`, { grantId: g2 })));
  check(rs.map((x) => x.status).sort().join(",") === "200,403,403", "H02-F-05 同一授權單三個並行 HTTP 請求：恰好一個成功", rs.map((x) => x.status).join(","));
}

// ── 6. F-06：權限撤銷／再授予、憑證撤銷後，舊授權單失效 ───────────────────────────────
{
  const g = await ceremony(bA2, au[A2], "identity.session.revoke", T1);
  await revokeRole(A2, "identity_admin");
  await grantRole(A2, "identity_admin", `user:${A}`, `user:${V}`);
  const r = await post(bA2, `/staff/${T1}/sessions/revoke`, { grantId: g });
  check(r.status === 403 && (await lastAudit("identity.session.revoke")).detail.reason === "step_up_stale",
    "H02-F-06 撤銷權限後再授予：撤銷前簽的授權單不會因再授予而復活（step_up_stale）");

  const i = await propose(bA, "identity.session.revoke", T1);
  const g2 = await confirm(bA, aA2, i); // 用甲的第二把 passkey 確認
  const crdA2 = await crd(A, aA2.id);
  await owner.query(`SELECT identity.credential_revoke('bootstrap:offline', $1, 'lost_device')`, [crdA2]);
  const stillIn = (await bA.req("GET", "/me")).status;
  const r2 = await post(bA, `/staff/${T1}/sessions/revoke`, { grantId: g2 });
  check(!!g2 && (await grantRow(g2)).credential_id === crdA2 && stillIn === 200 && r2.status === 403
    && (await lastAudit("identity.session.revoke")).detail.reason === "step_up_stale",
    "H02-F-06 確認用的 passkey 被撤銷 → 以它簽的授權單失效（目前 session 用另一把登入，仍有效）", `${stillIn} ${r2.status}`);
}

// ── 7. 雙人核准：敏感角色授予（F-07／F-08／F-09／F-11）─────────────────────────────────
const request = async (b: Browser, a: SoftAuthenticator, kind: string, target: string, roleKey: string | null, reason: string) => {
  const params: Record<string, string> = { kind, reason, ...(roleKey ? { role_key: roleKey } : {}) };
  const g = await ceremony(b, a, `identity.${kind}.request`, target, params);
  const r = await post(b, "/approvals", { kind, targetStaff: target, roleKey, reason, grantId: g });
  const j = await r.json();
  return { status: r.status, id: (j.requestId ?? "") as string, error: (j.error ?? "") as string };
};
const approveGrant = async (b: Browser, a: SoftAuthenticator, requestId: string) => ceremony(b, a, "identity.approval.approve", requestId);
let R1 = "";
{
  const self = await request(bA, au[A], "role_grant", A, "content_publisher", "self promotion");
  const gSelf = await ceremony(bA, au[A], "identity.role.grant", A, { role_key: "content_editor" });
  const selfDirect = await post(bA, `/staff/${A}/roles`, { roleKey: "content_editor", grantId: gSelf });
  check(self.status === 409 && self.error === "self_target" && selfDirect.status === 409 && (await errorOf(selfDirect)) === "self_target",
    "H02-F-07 不得自我授予：敏感角色申請與非敏感直接授予，目標是自己一律拒絕", `${self.error}`);

  const r1 = await request(bA, au[A], "role_grant", T1, "content_publisher", "new publisher");
  R1 = r1.id;
  const list = await (await bV.req("GET", "/approvals")).json();
  const mine = list.find((x: { requestId: string }) => x.requestId === R1);
  check(r1.status === 200 && mine?.roleKey === "content_publisher" && mine.requestedBy === A && mine.targetStaff === T1 && !(await hasRole(T1, "content_publisher")),
    "H02-F 申請者以自己的操作 step-up 提出敏感角色申請；核准者看得到待核准清單；尚未生效", JSON.stringify(mine));

  const vi = await propose(bV, "identity.approval.approve", R1, { reason: "偷改的理由", role_key: "admin" });
  const vv = await (await bV.req("GET", `/step-up/intents/${vi}`)).json();
  const stored = (await owner.query(`SELECT * FROM identity.approval_request WHERE id=$1`, [R1])).rows[0];
  check(vv.params.reason === "new publisher" && vv.params.role_key === "content_publisher" && vv.params.target_staff === T1
    && vv.params.requested_by === A && vv.params.content_digest === stored.content_digest && vv.targetLabel === "F 合成 p",
    "H02-F-09 核准者確認頁顯示的是資料庫中的原申請內容（提出者帶入的參數被忽略）", JSON.stringify(vv.params));
  const tamper = await errOf(owner.query(`UPDATE identity.approval_request SET reason='changed' WHERE id=$1`, [R1]));
  check(tamper?.code === "42501", "H02-F-09 申請內容不可修改（連擁有者也不行）", codeOf(tamper));
  const g1 = await confirm(bV, au[V], vi);
  const r2 = await request(bA, au[A], "role_grant", T3, "content_takedown", "takedown duty");
  const wrongReq = await post(bV, `/approvals/${r2.id}/approve`, { grantId: g1 });
  check(wrongReq.status === 403 && (await grantRow(g1)).consumed_at === null, "H02-F-09 核准甲申請的授權單不能拿去核准乙申請");

  // F-11：執行失敗 → 整筆回滾（授權單、申請狀態、角色、稽核都不留下）
  await owner.query(`CREATE FUNCTION identity.f11_fail() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$ BEGIN RAISE EXCEPTION 'f11 synthetic failure'; END $$`);
  await owner.query(`CREATE TRIGGER f11_fail BEFORE INSERT ON identity.staff_role FOR EACH ROW EXECUTE FUNCTION identity.f11_fail()`);
  const failed = await post(bV, `/approvals/${R1}/approve`, { grantId: g1 });
  await owner.query(`DROP TRIGGER f11_fail ON identity.staff_role`);
  await owner.query(`DROP FUNCTION identity.f11_fail()`);
  const afterFail = (await owner.query(`SELECT status FROM identity.approval_request WHERE id=$1`, [R1])).rows[0].status;
  const allowAud = (await owner.query(`SELECT count(*)::int n FROM identity.audit WHERE action='identity.approval.approve' AND outcome='allow'`)).rows[0].n;
  check(failed.status === 500 && afterFail === "pending" && (await grantRow(g1)).consumed_at === null && !(await hasRole(T1, "content_publisher")) && allowAud === 0,
    "H02-F-11 雙人核准執行中途失敗：整筆回滾（申請仍待核准、核准授權單未消耗、角色未授予、無成功稽核）", `${failed.status} ${afterFail}`);
  const ok = await post(bV, `/approvals/${R1}/approve`, { grantId: g1 });
  const role = (await owner.query(`SELECT granted_by, approved_by FROM identity.staff_role WHERE staff_id=$1 AND role_key='content_publisher' AND revoked_at IS NULL`, [T1])).rows[0];
  const req = (await owner.query(`SELECT status, approved_by, approve_grant_id FROM identity.approval_request WHERE id=$1`, [R1])).rows[0];
  check(ok.status === 200 && role?.granted_by === `user:${A}` && role.approved_by === `user:${V}` && req.status === "executed" && req.approved_by === V && String(req.approve_grant_id) === g1,
    "H02-F 核准者以自己的 step-up 核准原申請：同一交易內授予角色（申請者＋核准者留存）、申請結案、留存雙方授權單", JSON.stringify({ role, req }));
  const twice = await post(bV, `/approvals/${R1}/approve`, { grantId: await approveGrant(bV, au[V], R1) });
  check(twice.status === 409 && (await errorOf(twice)) === "request_closed", "H02-F 已執行的申請不能再核准");

  // F-08：自我核准、核准者即被授予者
  await grantRole(A2, "identity_approver", `user:${A}`, `user:${V}`); // 乙同時是管理者與核准者
  const r3 = await request(bA2, au[A2], "role_grant", T3, "content_publisher", "publisher for r");
  const selfAppr = await post(bA2, `/approvals/${r3.id}/approve`, { grantId: await approveGrant(bA2, au[A2], r3.id) });
  const r4 = await request(bA, au[A], "role_grant", V2, "identity_admin", "approver becomes admin");
  const selfTarget = await post(bV2, `/approvals/${r4.id}/approve`, { grantId: await approveGrant(bV2, au[V2], r4.id) });
  check(selfAppr.status === 409 && (await errorOf(selfAppr)) === "self_approval" && selfTarget.status === 409 && (await errorOf(selfTarget)) === "self_target"
    && !(await hasRole(T3, "content_publisher")) && !(await hasRole(V2, "identity_admin")),
    "H02-F-08 不得自我核准：申請者核准自己的申請、核准者核准授予自己的申請 → 拒絕");
}

// ── 8. F-12／F-13：帳號復原須雙人；復原後舊憑證、session、邀請全部失效 ─────────────────────
{
  const bT2 = await new Browser().login(au[T2]);
  const oldInvite = await offlineInvite(T2);
  const gi = await ceremony(bA, au[A], "identity.enrollment.issue", T2);
  const direct = await post(bA, `/staff/${T2}/enrollment`, { grantId: gi });
  const rec = await request(bA, au[A], "account_recovery", T2, null, "lost both devices");
  const notApprover = await propose(bA, "identity.approval.approve", rec.id);
  const r7 = await request(bA2, au[A2], "account_recovery", T3, null, "recovery for r");
  const selfAppr = await post(bA2, `/approvals/${r7.id}/approve`, { grantId: await approveGrant(bA2, au[A2], r7.id) });
  check(direct.status === 409 && (await errorOf(direct)) === "not_first_enrollment" && rec.status === 200 && notApprover === ""
    && selfAppr.status === 409 && (await errorOf(selfAppr)) === "self_approval" && (await bT2.req("GET", "/me")).status === 200,
    "H02-F-12 帳號復原不能單人完成：直接重發邀請被拒、申請者沒有核准權、同時持有兩種角色者也不能核准自己的申請");

  const ok = await post(bV, `/approvals/${rec.id}/approve`, { grantId: await approveGrant(bV, au[V], rec.id) });
  const j = await ok.json();
  tokens.push(j.enrollmentToken ?? "");
  const live = (await owner.query(`SELECT count(*)::int n FROM identity.staff_credential WHERE staff_id=$1 AND revoked_at IS NULL`, [T2])).rows[0].n;
  const oldLogin = await errOf(new Browser().login(au[T2]));
  const oldInv = await registerViaHttp(oldInvite, new SoftAuthenticator(-7, ORIGIN));
  check(ok.status === 200 && typeof j.enrollmentToken === "string" && live === 0 && (await bT2.req("GET", "/me")).status === 401 && oldLogin !== null && oldInv === 400,
    "H02-F-13 復原核准後：舊 passkey 全部撤銷、舊 session 立即失效、舊 passkey 不能登入、先前未用的邀請作廢", `${ok.status} live=${live} inv=${oldInv}`);
  const fresh = new SoftAuthenticator(-7, ORIGIN);
  const reg = await registerViaHttp(j.enrollmentToken, fresh);
  const me = await (await (await new Browser().login(fresh)).req("GET", "/me")).json();
  const inv = (await owner.query(`SELECT issued_by FROM identity.staff_enrollment WHERE staff_id=$1 ORDER BY issued_at DESC LIMIT 1`, [T2])).rows[0];
  check(reg === 204 && me.staffId === T2 && inv.issued_by === `user:${A}`, "H02-F-13 復原用的新邀請（一次性 token 只回傳給核准者一次）可綁新 passkey 並登入", `${reg}`);
}

// ── 9. F-14：停權員工復權須雙人；復權不復活舊 session；離職不得復權 ─────────────────────
{
  const bT3 = await new Browser().login(au[T3]);
  const gs = await ceremony(bA, au[A], "identity.staff.suspended", T3);
  await post(bA, `/staff/${T3}/status`, { status: "suspended", grantId: gs });
  const suspended = (await status(T3)) === "suspended" && (await bT3.req("GET", "/me")).status === 401;
  const req = await request(bA, au[A], "staff_reactivate", T3, null, "back from leave");
  const ok = await post(bV2, `/approvals/${req.id}/approve`, { grantId: await approveGrant(bV2, au[V2], req.id) });
  const old = await bT3.req("GET", "/me");
  const relog = await (await (await new Browser().login(au[T3])).req("GET", "/me")).json();
  check(suspended && ok.status === 200 && (await status(T3)) === "active" && old.status === 401 && relog.staffId === T3,
    "H02-F-14 復權經雙人核准；停權時被撤銷的舊 session 不會復活，須重新以 passkey 登入", `${ok.status} ${old.status}`);
  await owner.query(`UPDATE identity.staff SET status='offboarded' WHERE id=$1`, [X]);
  const off = await request(bA, au[A], "staff_reactivate", X, null, "rehire attempt");
  check(off.status === 409 && off.error === "offboarded_final" && (await status(X)) === "offboarded", "H02-F-14 離職員工不得復權", off.error);
}

// ── 10. F-15：離線 bootstrap 不可經線上入口觸發 ───────────────────────────────────────
{
  const e1 = await errOf(svcRaw.query(`INSERT INTO identity.staff_role(id,staff_id,role_key,granted_by) VALUES ('grt_ffffffffffffffff',$1,'identity_admin','bootstrap:offline')`, [T4]));
  const e2 = await errOf(svcRaw.query(`SELECT identity.credential_revoke('bootstrap:offline','crd_ffffffffffffffff','x')`));
  const e3 = await errOf(svcRaw.query(`SELECT identity.offline_context()`));
  const http = await post(bA, "/bootstrap", { staffId: T4, role: "identity_admin" });
  const viaApproval = await request(bA, au[A], "role_grant", T4, "identity_admin", "try bootstrap");
  check(denied(e1) && denied(e2) && denied(e3) && http.status === 404 && viaApproval.status === 409,
    "H02-F-15 線上沒有任何 bootstrap 路徑：服務帳號不能寫授予表、不能呼叫離線函式；HTTP 無此入口；停權者不能被申請授予", [e1, e2, e3].map(codeOf).join(" | "));
}

// ── 11. F-16：撤銷自己的 passkey 用單次授權單；不得撤銷最後一把 ─────────────────────────
{
  const crdA3 = await crd(A, aA3.id), crdA1 = await crd(A, au[A].id);
  const none = await bA.req("POST", `/credentials/${crdA3}/revoke-own`, { body: {} });
  const g = await ceremony(bA, au[A], "passkey.revoke_own", crdA3);
  const wrong = await bA.req("POST", `/credentials/${crdA1}/revoke-own`, { body: { grantId: g } });
  const ok = await bA.req("POST", `/credentials/${crdA3}/revoke-own`, { body: { grantId: g } });
  const again = await bA.req("POST", `/credentials/${crdA3}/revoke-own`, { body: { grantId: g } });
  check(none.status === 403 && wrong.status === 403 && ok.status === 204 && again.status === 403
    && (await owner.query(`SELECT revoked_at FROM identity.staff_credential WHERE id=$1`, [crdA3])).rows[0].revoked_at !== null,
    "H02-F-16 撤銷自己的 passkey：沒有授權單、授權單綁別把 passkey、重放 → 拒絕；綁定該把的單次授權單 → 成功", `${none.status} ${wrong.status} ${ok.status} ${again.status}`);
  const gl = await ceremony(bA, au[A], "passkey.revoke_own", crdA1);
  const last = await bA.req("POST", `/credentials/${crdA1}/revoke-own`, { body: { grantId: gl } });
  check(last.status === 403 && (await lastAudit("passkey.revoke_own")).detail.reason === "last_credential" && (await bA.req("GET", "/me")).status === 200,
    "H02-F-16 不得以一般自助操作撤銷最後一把 passkey");
}

// ── 12. F-17：一般後台不得代替 H02 確認操作意圖 ────────────────────────────────────
{
  const i = await propose(bA, "identity.session.revoke", T1);
  const asGrant = await post(bA, `/staff/${T1}/sessions/revoke`, { grantId: i });
  const rawId = (await owner.query(`SELECT count(*)::int n FROM identity.step_up_grant g JOIN identity.op_intent o ON o.id = g.intent_id WHERE o.id=$1`, [i])).rows[0].n;
  const e1 = await errOf(appRaw.query(`SELECT * FROM identity.step_up_propose($1,$1,'identity.session.revoke','x','{}')`, ["0".repeat(64)]));
  const e2 = await errOf(appRaw.query(`SELECT * FROM identity.step_up_finish($1,$1,'int_x',$1,'x',1,true,NULL)`, ["0".repeat(64)]));
  const e3 = await errOf(svcRaw.query(`INSERT INTO identity.step_up_grant(session_hash,op_digest,expires_at,intent_id,credential_id,challenge_hash) VALUES ($1,$1,now(),'int_x','crd_x',$1)`, ["0".repeat(64)]));
  const e4 = await errOf(svcRaw.query(`UPDATE identity.op_intent SET confirmed_at = now()`));
  check(asGrant.status === 403 && rawId === 0 && denied(e1) && denied(e2) && denied(e3) && denied(e4),
    "H02-F-17 只提出、未經 passkey 確認的意圖不是授權；一般後台連線（yy_app）不能提出或確認；服務帳號不能直接寫授權單或把意圖標成已確認",
    [e1, e2, e3, e4].map(codeOf).join(" | "));
  const grants = (await owner.query(`SELECT count(*)::int n FROM identity.step_up_grant`)).rows[0].n;
  const finishes = (await owner.query(`SELECT count(*)::int n FROM identity.audit WHERE action='step_up.finish' AND outcome='allow'`)).rows[0].n;
  const unconfirmed = (await owner.query(`SELECT count(*)::int n FROM identity.step_up_grant g JOIN identity.op_intent o ON o.id=g.intent_id WHERE o.confirmed_at IS NULL`)).rows[0].n;
  check(grants > 0 && grants === finishes && unconfirmed === 0, "H02-F-17 本次每一張授權單都來自一次成功的 passkey 確認（授權單數＝確認成功稽核數）", `${grants}/${finishes}`);
}

// ── 13. F-10：核准前申請者資格遭撤銷 → 拒絕執行 ────────────────────────────────────
{
  const r = await request(bA2, au[A2], "role_grant", T1, "content_takedown", "takedown for p");
  await revokeRole(A2, "identity_admin");
  const res = await post(bV, `/approvals/${r.id}/approve`, { grantId: await approveGrant(bV, au[V], r.id) });
  check(r.status === 200 && res.status === 409 && (await errorOf(res)) === "requester_ineligible" && !(await hasRole(T1, "content_takedown")),
    "H02-F-10 申請者在核准前失去授予權 → 核准時重新驗證資格並拒絕執行", `${r.status} ${res.status}`);
}

// ── 14. E-F01／E-F02／E-F04／E-F05 ─────────────────────────────────────────────
{
  // E-F01：失敗燒挑戰必須綁原流程（預登入瀏覽器）
  const b = new Browser();
  const opts = await (await b.req("POST", "/login/begin")).json();
  const ch = sha256hex(opts.challenge);
  const wrong = (await svcRaw.query(`SELECT identity.passkey_challenge_burn($1,'login',$2,'verification_failed') b`, [ch, sha256hex("another-browser")])).rows[0].b;
  const fin = await b.req("POST", "/login/finish", { body: au[T1].login(opts) });
  b.csrf = fin.status === 200 ? (await fin.json()).csrfToken : "";
  tokens.push(b.csrf);
  check(wrong === false && fin.status === 200, "H02-E-F01 別的流程不能燒掉這個登入挑戰（binding 不符 → 不消耗），原瀏覽器仍可完成登入");

  // E-F04：CSRF Cookie（重新整理後恢復）
  const csrfCookie = b.raw.find((c) => c.startsWith("__Host-yy_staff_csrf="))!;
  const attrs = csrfCookie.split(";").slice(1).map((x) => x.trim().toLowerCase());
  const reloaded = new Browser();
  reloaded.cookies = new Map(b.cookies);
  const noHeader = await reloaded.req("POST", "/logout", { csrf: null });
  const recovered = await reloaded.req("POST", "/logout", { csrf: reloaded.cookies.get("__Host-yy_staff_csrf") });
  check(!attrs.includes("httponly") && ["secure", "samesite=strict", "path=/"].every((x) => attrs.includes(x)) && b.cookies.get("__Host-yy_staff_csrf") === b.csrf
    && noHeader.status === 403 && recovered.status === 204 && !reloaded.cookies.has("__Host-yy_staff_csrf"),
    "H02-E-F04 CSRF token 以 __Host-、Secure、SameSite=Strict 可讀 Cookie 提供重新整理後恢復；只有 Cookie 沒有標頭 → 拒絕；登出清除", csrfCookie);

  // E-F02：no-store 在最前面（來源錯誤、格式錯誤、過大本文也不可快取）
  const evil = await bA.req("POST", "/logout", { origin: "https://evil.test" });
  const bad = await bA.req("POST", "/step-up/intents", { rawBody: "{not json" });
  const big = await bA.req("POST", "/step-up/intents", { rawBody: JSON.stringify({ x: "y".repeat(20_000) }) });
  check([evil, bad, big].every((r) => r.headers.get("cache-control") === "no-store") && evil.status === 403 && bad.status === 400 && big.status === 413,
    "H02-E-F02 外站 Origin、壞 JSON、超過 16KB 的本文：回應皆 Cache-Control: no-store，錯誤一律不洩細節", [evil, bad, big].map((r) => r.status).join(","));

  // E-F05：限流
  const lb = new Browser("/limited");
  const st: number[] = [];
  for (let k = 0; k < 4; k++) st.push((await lb.req("POST", "/login/begin")).status);
  const limited = await lb.req("POST", "/login/begin");
  check(st.join(",") === "200,200,200,429" && limited.headers.get("retry-after") !== null && limited.headers.get("cache-control") === "no-store",
    "H02-E-F05 同一來源的驗證儀式超過額度 → 429（附 Retry-After、不可快取）", st.join(","));
}

// ── 15. 稽核去敏 ───────────────────────────────────────────────────────────────
{
  const dump = (await owner.query(`SELECT string_agg(actor || ' ' || coalesce(target,'') || ' ' || detail::text, E'\\n') t FROM identity.audit`)).rows[0].t as string;
  const leaked = tokens.filter((t) => t && (dump.includes(t) || dump.includes(sha256hex(t))));
  check(leaked.length === 0 && !/[0-9a-f]{64}/.test(dump),
    "H02-F 稽核不含 session／CSRF／邀請 token 或其雜湊、不含挑戰雜湊與操作摘要（無 64 位十六進位字串）", `${tokens.length} tokens`);
}
} catch (e) {
  check(false, "H02-F99 未預期例外（後續項目未執行）", codeOf(e) + "\n" + (e as Error)?.stack);
}
server.close();
const failed = h.print();
await h.end();
process.exit(failed ? 1 : 0);
