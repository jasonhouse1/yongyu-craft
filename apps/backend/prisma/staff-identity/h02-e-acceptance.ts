// WO-H02-K06-IDENTITY-01 · H02-E：RBAC、CSRF、線上管理入口——真 PostgreSQL＋真 HTTP 端對端驗收。
//
// 只在 CI 拋棄式 PostgreSQL 執行：H02_DATABASE_URL=… node --import tsx apps/backend/prisma/staff-identity/h02-e-acceptance.ts
// 服務以 yy_identity_svc 自己的登入連線；HTTP 以 express 在 127.0.0.1 隨機埠起本模組路由（不是正式 server.ts），
// 用 fetch 帶真實 Cookie／Origin／CSRF 標頭。本檔驗的是 E 段「消耗」機制：授權單由擁有者以 simulatedGrant 直接寫入
// （GPT 3f00a42：這只是 E 段消耗機制的隔離測試，不是 F 段簽發流程的證據；F 段簽發由 h02-f-acceptance.ts 走真 passkey 儀式）。
import express from "express";
import type { AddressInfo } from "node:net";
import { harness, simulatedGrant } from "./h02-ci-lib.mjs";
import { PgIdentityPasskeyStore } from "../../src/modules/staff-identity/pg-store";
import { StaffPasskeyService, newEnrollmentToken, sha256hex } from "../../src/modules/staff-identity/passkey.service";
import { PgIdentitySessionStore, StaffSessionService } from "../../src/modules/staff-identity/session.service";
import { PgIdentityAccessStore, StaffAccessService } from "../../src/modules/staff-identity/access.service";
import { createStaffIdentityRouter } from "../../src/modules/staff-identity/staff-identity.router";
import { PgIdentityStepUpStore, StaffStepUpService } from "../../src/modules/staff-identity/step-up.service";
import { SoftAuthenticator } from "../../src/modules/staff-identity/testing/soft-authenticator";

const h = harness("H02-E");
const { check, errOf, codeOf, denied } = h;
const { admin, owner } = await h.setup();
const svcPool = h.pool("yy_identity_svc", 10);
const svcRaw = await h.connect(h.urlAs("yy_identity_svc"));
const ORIGIN = "https://admin.yongyu.test";
const CFG = { rpId: "admin.yongyu.test", rpName: "永裕工藝後台（CI）", origins: [ORIGIN] };
const passkeys = new StaffPasskeyService(CFG, new PgIdentityPasskeyStore(svcPool));
const sessions = new StaffSessionService(new PgIdentitySessionStore(svcPool));
const accessStore = new PgIdentityAccessStore(svcPool);
const access = new StaffAccessService(accessStore);

const app = express();
const stepUpSvc = new StaffStepUpService(CFG, new PgIdentityStepUpStore(svcPool));
app.use("/staff-auth", createStaffIdentityRouter({ passkeys, sessions, access, stepUp: stepUpSvc, origins: CFG.origins, limits: { windowMs: 60_000, max: 100_000, authMax: 100_000 } }));
const server = app.listen(0, "127.0.0.1");
await new Promise((x) => server.once("listening", x));
const BASE = `http://127.0.0.1:${(server.address() as AddressInfo).port}/staff-auth`;

const tokens: string[] = [];
const sleep = (ms: number) => new Promise((x) => setTimeout(x, ms));

/** 一個「瀏覽器」：自己管 Cookie，送同源 Origin 與 CSRF 標頭 */
class Browser {
  cookies = new Map<string, string>();
  raw: string[] = [];
  csrf = "";
  /** step-up grant id attached to POST bodies until a request succeeds (200) or is decided (409) */
  grant = "";
  get session() { return this.cookies.get("__Host-yy_staff_session") ?? ""; }
  async req(method: string, path: string, o: { body?: unknown; headers?: Record<string, string>; origin?: string | null; csrf?: string | null } = {}) {
    const headers: Record<string, string> = { "content-type": "application/json", "sec-fetch-site": "same-origin", ...o.headers };
    if (o.origin !== null) headers.origin = o.origin ?? ORIGIN;
    const csrf = o.csrf === undefined ? this.csrf : o.csrf;
    if (csrf) headers["x-yy-staff-csrf"] = csrf;
    if (this.cookies.size) headers.cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
    const body = method === "POST" && this.grant ? { ...((o.body as object) ?? {}), grantId: this.grant } : o.body;
    const res = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    if (this.grant && (res.status === 200 || res.status === 409)) this.grant = "";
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

const S = (c: string) => `stf_${c.repeat(16)}`;
const [A, A2, A3, V, ED, PU, TK, AD, T1, T2, T3, N1] = ["a", "b", "c", "v", "e", "p", "k", "d", "x", "y", "z", "n"].map(S);
let nEnr = 0, nGrt = 0;
const offlineInvite = async (staff: string) => {
  const t = newEnrollmentToken();
  await owner.query(`INSERT INTO identity.staff_enrollment(id,staff_id,token_hash,issued_by,expires_at) VALUES ($1,$2,$3,'bootstrap:offline',(now() AT TIME ZONE 'UTC') + interval '1 hour')`,
    [`enr_${String(++nEnr).padStart(16, "0")}`, staff, t.tokenHash]);
  return t.token;
};
const registerViaHttp = async (token: string, a: SoftAuthenticator) => {
  const b = new Browser();
  const begin = await b.req("POST", "/register/begin", { body: { enrollmentToken: token } });
  if (begin.status !== 200) return begin.status;
  const o = await begin.json();
  return (await b.req("POST", "/register/finish", { body: { enrollmentToken: token, response: a.register(o) } })).status;
};
const grantRole = async (staff: string, role: string, by: string, approver?: string) =>
  owner.query(`INSERT INTO identity.staff_role(id,staff_id,role_key,granted_by,approved_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [`grt_${String(++nGrt).padStart(16, "0")}`, staff, role, by, approver ?? null]).then((r: { rows: { id: string }[] }) => r.rows[0].id);
/** 擁有者模擬的授權單（綁 session＋動作＋目標＋參數），附到該瀏覽器下一個 POST；ageMin>5 產生已過期者 */
const stepUp = async (b: Browser, action: string, target: string, ageMin = 0) => {
  b.grant = await simulatedGrant(owner, sha256hex(b.session), action, target, {}, ageMin);
  return b.grant;
};
const status = async (id: string) => (await owner.query(`SELECT status FROM identity.staff WHERE id=$1`, [id])).rows[0].status;
const lastAudit = async (action: string) =>
  (await owner.query(`SELECT actor, target, outcome, detail FROM identity.audit WHERE action=$1 ORDER BY id DESC LIMIT 1`, [action])).rows[0];
const waitLocked = async (pid: number) => {
  for (let i = 0; i < 250; i++) {
    if ((await admin.query(`SELECT wait_event_type FROM pg_stat_activity WHERE pid=$1`, [pid])).rows[0]?.wait_event_type === "Lock") return true;
    await sleep(20);
  }
  return false;
};
const lane = async (url: string, role?: string) => {
  const c = await h.connect(url);
  if (role) await c.query(`SET ROLE ${role}`);
  return { c, pid: (await c.query("SELECT pg_backend_pid() p")).rows[0].p as number };
};

try {
// ── 0. 合成組織 ────────────────────────────────────────────────────────────────
const auth: Record<string, SoftAuthenticator> = {};
{
  for (const id of [A, A2, A3, V, ED, PU, TK, AD, T1, T2, T3, N1]) {
    await owner.query(`INSERT INTO identity.staff(id,display_name,created_by) VALUES ($1,'合成員工','bootstrap:offline')`, [id]);
  }
  for (const id of [A, A2, A3, V, ED, PU, TK, AD, T1, T2, T3]) {
    auth[id] = new SoftAuthenticator(-7, ORIGIN);
    const st = await registerViaHttp(await offlineInvite(id), auth[id]);
    if (st !== 204) throw new Error(`register ${id} ${st}`);
  }
  await grantRole(A, "identity_admin", "bootstrap:offline");
  await grantRole(V, "identity_approver", "bootstrap:offline");
  await grantRole(A2, "identity_admin", `user:${A}`, `user:${V}`);
  await grantRole(A3, "identity_admin", `user:${A}`, `user:${V}`);
  await grantRole(ED, "content_editor", `user:${A}`);
  await grantRole(PU, "content_publisher", `user:${A}`, `user:${V}`);
  await grantRole(TK, "content_takedown", `user:${A}`, `user:${V}`);
  await grantRole(AD, "admin", `user:${A}`);
  check(true, "H02-E00 合成組織：經 HTTP 以離線邀請註冊 11 位員工並授予角色（敏感角色經第二人核准）");
}
const br: Record<string, Browser> = {};
for (const id of [A, A2, A3, ED, PU, TK, AD, T1, T2, T3]) br[id] = await new Browser().login(auth[id]);

// ── 1. 真實 HTTP Cookie（D 段未完成項）────────────────────────────────────────
{
  const b = new Browser();
  const begin = await b.req("POST", "/login/begin");
  const pre = b.raw.find((c) => c.startsWith("__Host-yy_staff_prelogin="))!;
  const opts = await begin.json();
  const fin = await b.req("POST", "/login/finish", { body: auth[T3].login(opts) });
  const sc = b.raw.find((c) => c.startsWith("__Host-yy_staff_session="))!;
  const attrs = (c: string) => c.split(";").slice(1).map((x) => x.trim().toLowerCase());
  const okAttrs = (c: string) => ["httponly", "secure", "samesite=strict", "path=/"].every((x) => attrs(c).includes(x)) && !attrs(c).some((x) => x.startsWith("domain="));
  check(fin.status === 200 && okAttrs(sc) && okAttrs(pre) && !b.cookies.has("__Host-yy_staff_prelogin"),
    "H02-E01 真 HTTP：session 與預登入 Cookie 皆 __Host-、HttpOnly、Secure、SameSite=Strict、Path=/、無 Domain；完成登入後預登入 Cookie 清除", `${sc} | ${pre}`);
  check(fin.headers.get("cache-control") === "no-store", "H02-E01 身分回應不可快取（Cache-Control: no-store）");
  const body = await fin.json();
  check(typeof body.csrfToken === "string" && !JSON.stringify(body).includes(b.session), "H02-E01 回應本文只給 CSRF token，不含 session token");
  const lo = await b.req("POST", "/logout", { csrf: body.csrfToken });
  check(lo.status === 204 && !b.cookies.has("__Host-yy_staff_session"), "H02-E01 登出清除 session Cookie");

  // 登入 CSRF：外站 Origin 不能完成；拿別的瀏覽器的預登入 Cookie 不能完成
  const x = new Browser();
  const o2 = await (await x.req("POST", "/login/begin")).json();
  const foreign = await x.req("POST", "/login/finish", { body: auth[T3].login(o2), origin: "https://evil.test" });
  const y = new Browser();
  await y.req("POST", "/login/begin");
  const o3 = await (await x.req("POST", "/login/begin")).json();
  const cross = await y.req("POST", "/login/finish", { body: auth[T3].login(o3) });
  check(foreign.status === 403 && cross.status === 401, "H02-E19 登入 CSRF：外站 Origin → 403；在另一瀏覽器完成 → 401", `${foreign.status} ${cross.status}`);
}

// ── 2. E-01／E-02／E-03 ───────────────────────────────────────────────────────
{
  const anon = new Browser();
  const me = await anon.req("GET", "/me");
  const st = await anon.req("POST", `/staff/${T1}/status`, { body: { status: "suspended" } });
  const jwt = await anon.req("GET", "/me", { headers: { authorization: "Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJtZW1iZXIifQ.c2ln", "x-admin-key": "synthetic-admin-key" } });
  check(me.status === 401 && st.status === 403 && jwt.status === 401 && (await status(T1)) === "active",
    "H02-E-01 無有效 session（含顧客 JWT、Admin Key 標頭）一律拒絕", `${me.status} ${st.status} ${jwt.status}`);

  await stepUp(br[ED], "identity.staff.suspended", T1);
  const forged = await br[ED].req("POST", `/staff/${T1}/status`, {
    body: { status: "suspended", actor: `user:${A}`, staffId: A, role: "identity_admin", permission: "identity.staff.manage" },
    headers: { "x-staff-id": A, "x-actor": `user:${A}` } });
  const au = await lastAudit("identity.staff.suspended");
  check(forged.status === 403 && (await status(T1)) === "active" && au.actor === `user:${ED}` && au.outcome === "deny" && au.detail.reason === "permission_denied",
    "H02-E-02 偽造 actor／staffId／role（本文與標頭）不改變操作者：以 session 的編輯者身分判定並拒絕", JSON.stringify(au));

  const r1 = await br[ED].req("POST", `/staff/${T2}/sessions/revoke`);
  const r2 = await access.authorize(br[ED].session, null, "identity.audit.read", false);
  const r3 = await access.authorize(br[ED].session, null, "content.hero.edit", false);
  check(r1.status === 403 && r2 === null && r3 === ED, "H02-E-03 無對應權限一律拒絕；有權限者只得到自己的權限", `${r1.status} ${r2} ${r3}`);
}

// ── 3. E-04／E-05／E-06：職責分離 ─────────────────────────────────────────────
{
  const perms = async (id: string) => (await (await br[id].req("GET", "/me")).json()).permissions as string[];
  const [pa, pp, pk, pv] = [await perms(AD), await perms(PU), await perms(TK), await perms(A)];
  check(!pa.includes("content.hero.publish") && !pa.includes("content.hero.takedown") && !pa.includes("identity.role.approve") && pa.includes("identity.audit.read"),
    "H02-E-04 admin 不自動取得發布、撤下或核准權限", pa.join(","));
  check(pp.includes("content.hero.publish") && !pp.includes("content.hero.takedown"), "H02-E-05 content_publisher 不得撤下", pp.join(","));
  check(pk.includes("content.hero.takedown") && !pk.includes("content.hero.publish"), "H02-E-06 content_takedown 不得發布", pk.join(","));
  check(!pv.some((p) => p.startsWith("content.")) && !pv.includes("identity.role.approve"), "H02-E-04 身分管理者不含內容權限、不能自己核准", pv.join(","));
  const g = await Promise.all([[PU, "content.hero.publish"], [TK, "content.hero.takedown"], [A, "identity.staff.manage"]].map(([id, p]) => access.authorize(br[id].session, null, p, false)));
  check(g.every((x) => x === null), "H02-E-12 敏感權限不能走一般判定入口（必須走專用入口＋step-up）");
}

// ── 4. E-09：CSRF ─────────────────────────────────────────────────────────────
{
  const second = await new Browser().login(auth[A]);
  await stepUp(br[A], "identity.session.revoke", T2);
  const tries = [
    await br[A].req("POST", `/staff/${T2}/sessions/revoke`, { csrf: null }),
    await br[A].req("POST", `/staff/${T2}/sessions/revoke`, { csrf: "W".repeat(43) }),
    await br[A].req("POST", `/staff/${T2}/sessions/revoke`, { csrf: second.csrf }),
    await br[A].req("POST", `/staff/${T2}/sessions/revoke`, { origin: "https://evil.test" }),
    await br[A].req("POST", `/staff/${T2}/sessions/revoke`, { origin: null }),
    await br[A].req("POST", `/staff/${T2}/sessions/revoke`, { headers: { "sec-fetch-site": "cross-site" } }),
  ].map((r) => r.status);
  const open = (await owner.query(`SELECT count(*)::int n FROM identity.step_up_grant WHERE session_hash=$1 AND consumed_at IS NULL`, [sha256hex(br[A].session)])).rows[0].n;
  check(tries.every((s) => s === 403) && open === 1 && (await br[T2].req("GET", "/me")).status === 200,
    "H02-E-09 CSRF 缺少、錯誤、拿另一 session 的、外站 Origin、無 Origin、跨站 fetch metadata 全部拒絕；授權單未被消耗", tries.join(","));
  const used = br[A].grant;
  const okr = await br[A].req("POST", `/staff/${T2}/sessions/revoke`);
  const j = await okr.json();
  check(okr.status === 200 && j.sessionsRevoked >= 1 && (await br[T2].req("GET", "/me")).status === 401,
    "H02-E14 正確 CSRF＋授權單：撤銷他人全部 session，對方立即登出", JSON.stringify(j));
  br[A].grant = used;
  const replay = await br[A].req("POST", `/staff/${T2}/sessions/revoke`);
  br[A].grant = "";
  check(replay.status === 403 && (await lastAudit("identity.session.revoke")).detail.reason === "step_up_used", "H02-E-12 授權單一次性：以同一授權單重送被拒（step_up_used）");
  br[T2] = await new Browser().login(auth[T2]);
  check((await br[T2].req("GET", "/me")).status === 200, "H02-E14 撤銷 session 不影響對方憑證（可重新登入）");
}

// ── 5. E-12：敏感操作沒有正確授權單不得放行 ─────────────────────────────────────
{
  const none = await br[A].req("POST", `/staff/${T1}/status`, { body: { status: "suspended" } });
  await stepUp(br[A], "identity.staff.suspended", T2); // 綁別的目標
  const wrongTarget = await br[A].req("POST", `/staff/${T1}/status`, { body: { status: "suspended" } });
  await stepUp(br[A], "identity.staff.offboarded", T1); // 綁別的動作
  const wrongAction = await br[A].req("POST", `/staff/${T1}/status`, { body: { status: "suspended" } });
  await stepUp(br[A], "identity.staff.suspended", T1, 6); // 已過期
  const expired = await br[A].req("POST", `/staff/${T1}/status`, { body: { status: "suspended" } });
  const otherSess = await new Browser().login(auth[A]);
  br[A].grant = await stepUp(otherSess, "identity.staff.suspended", T1); // 綁同一人另一個 session
  const otherSession = await br[A].req("POST", `/staff/${T1}/status`, { body: { status: "suspended" } });
  check([none, wrongTarget, wrongAction, expired, otherSession].every((r) => r.status === 403) && (await status(T1)) === "active",
    "H02-E-12 無授權單、授權單綁別的目標／別的動作／已過期／別的 session → 一律拒絕", [none, wrongTarget, wrongAction, expired, otherSession].map((r) => r.status).join(","));

  await stepUp(br[A], "identity.staff.suspended", T1);
  const ok = await br[A].req("POST", `/staff/${T1}/status`, { body: { status: "suspended" } });
  const au = await lastAudit("identity.staff.suspended");
  check(ok.status === 200 && (await status(T1)) === "suspended" && (await br[T1].req("GET", "/me")).status === 401 && au.actor === `user:${A}`,
    "H02-E13 線上停權：權限＋CSRF＋授權單 → 停權、對方全部 session 立即失效、稽核操作者為 session 本人", JSON.stringify(au));
  await stepUp(br[A], "identity.staff.suspended", A);
  const self = await br[A].req("POST", `/staff/${A}/status`, { body: { status: "suspended" } });
  check(self.status === 409 && (await self.json()).error === "self_target" && (await status(A)) === "active", "H02-E13 不能停權自己");
  const react = await br[A].req("POST", `/staff/${T1}/status`, { body: { status: "active" } });
  check(react.status === 403 && (await status(T1)) === "suspended", "H02-E13 線上不能復權（H02-F 雙人核准）");
}

// ── 6. 撤銷他人 passkey、首次註冊邀請 ─────────────────────────────────────────
{
  const crdT2 = (await owner.query(`SELECT id FROM identity.staff_credential WHERE staff_id=$1`, [T2])).rows[0].id;
  const crdA = (await owner.query(`SELECT id FROM identity.staff_credential WHERE staff_id=$1`, [A])).rows[0].id;
  const nog = await br[A].req("POST", `/credentials/${crdT2}/revoke`);
  await stepUp(br[A], "identity.credential.revoke", crdT2);
  const ok = await br[A].req("POST", `/credentials/${crdT2}/revoke`);
  const relog = await errOf(new Browser().login(auth[T2]));
  check(nog.status === 403 && ok.status === 200 && (await br[T2].req("GET", "/me")).status === 401 && relog !== null,
    "H02-E15 撤銷他人 passkey：需授權單；撤銷後對方以該憑證建立的 session 失效、不能再登入", `${nog.status} ${ok.status}`);
  await stepUp(br[A], "identity.credential.revoke", crdA);
  const self = await br[A].req("POST", `/credentials/${crdA}/revoke`);
  check(self.status === 409 && (await self.json()).error === "self_target", "H02-E15 不能用管理入口撤銷自己的 passkey");

  const nog2 = await br[A].req("POST", `/staff/${N1}/enrollment`);
  await stepUp(br[A], "identity.enrollment.issue", N1);
  const inv = await br[A].req("POST", `/staff/${N1}/enrollment`);
  const ij = await inv.json();
  tokens.push(ij.enrollmentToken ?? "");
  const an = new SoftAuthenticator(-8, ORIGIN);
  const reg = await registerViaHttp(ij.enrollmentToken, an);
  const nb = await new Browser().login(an);
  const me = await (await nb.req("GET", "/me")).json();
  check(nog2.status === 403 && inv.status === 200 && reg === 204 && me.staffId === N1,
    "H02-E16 線上首次註冊邀請：需授權單；新員工憑邀請經 HTTP 綁定 passkey 並登入", `${nog2.status} ${inv.status} ${reg}`);
  await stepUp(br[A], "identity.enrollment.issue", T3);
  const again = await br[A].req("POST", `/staff/${T3}/enrollment`);
  check(again.status === 409 && (await again.json()).error === "not_first_enrollment", "H02-E16 已有 passkey 的員工不能線上再邀請（帳號復原屬 H02-F 雙人核准）");
  const reuse = await registerViaHttp(ij.enrollmentToken, new SoftAuthenticator(-7, ORIGIN));
  check(reuse === 400, "H02-E16 邀請只能用一次");
}

// ── 7. E-07／E-08：撤銷角色、停權後權限失效；權限檢查與寫入同交易 ──────────────────────
{
  const gED = (await owner.query(`SELECT id FROM identity.staff_role WHERE staff_id=$1 AND revoked_at IS NULL`, [ED])).rows[0].id;
  const before = await access.authorize(br[ED].session, null, "content.hero.edit", false);
  // E-08 真交錯：撤銷角色的交易持鎖未提交 → 權限判定等待（同步點）→ 提交 → 判定拒絕
  const own = await lane(h.adminUrl, "yy_identity_owner");
  const sv = await lane(h.urlAs("yy_identity_svc"));
  await own.c.query("BEGIN");
  await own.c.query(`UPDATE identity.staff_role SET revoked_at = now() AT TIME ZONE 'UTC', revoked_by = $2 WHERE id=$1`, [gED, `user:${A}`]);
  const pend = new StaffAccessService(new PgIdentityAccessStore(sv.c)).authorize(br[ED].session, null, "content.hero.edit", false);
  const blocked = await waitLocked(sv.pid);
  await own.c.query("COMMIT");
  const after = await pend;
  check(before === ED && blocked && after === null, "H02-E-07/08 撤銷角色與權限判定並行：判定等待撤銷提交後重新判定 → 拒絕", `before=${before} blocked=${blocked} after=${after}`);

  // 反方向：敏感寫入交易已通過權限檢查並持鎖 → 撤銷該管理者角色的交易必須等待
  const gA2 = (await owner.query(`SELECT id FROM identity.staff_role WHERE staff_id=$1 AND role_key='identity_admin' AND revoked_at IS NULL`, [A2])).rows[0].id;
  const gw = await stepUp(br[A2], "identity.session.revoke", T3);
  br[A2].grant = "";
  const sv2 = await lane(h.urlAs("yy_identity_svc"));
  const own2 = await lane(h.adminUrl, "yy_identity_owner");
  await sv2.c.query("BEGIN");
  const w = await new StaffAccessService(new PgIdentityAccessStore(sv2.c)).revokeSessions(br[A2].session, br[A2].csrf, T3, gw);
  const rv = errOf(own2.c.query(`UPDATE identity.staff_role SET revoked_at = now() AT TIME ZONE 'UTC', revoked_by = $2 WHERE id=$1`, [gA2, `user:${A}`]));
  const blocked2 = await waitLocked(own2.pid);
  await sv2.c.query("COMMIT");
  const eRv = await rv;
  await stepUp(br[A2], "identity.session.revoke", T3);
  const afterRevoke = await br[A2].req("POST", `/staff/${T3}/sessions/revoke`);
  check(w.ok && blocked2 && eRv === null && afterRevoke.status === 403, "H02-E-08 寫入交易持有授予列鎖時撤銷角色須等待；撤銷後同一管理者再操作 → 拒絕",
    `w=${JSON.stringify(w)} blocked=${blocked2} ${codeOf(eRv)} ${afterRevoke.status}`);

  await owner.query(`UPDATE identity.staff SET status='suspended' WHERE id=$1`, [AD]);
  check((await access.authorize(br[AD].session, null, "identity.audit.read", false)) === null && (await br[AD].req("GET", "/me")).status === 401,
    "H02-E-07 停權後權限立即失效（session 一併失效）");
}

// ── 8. 跨員工並行：兩位管理者同時互相停權／撤銷（D-F01 跨員工取鎖順序）──────────────────────
{
  br[T3] = await new Browser().login(auth[T3]);
  await stepUp(br[A], "identity.staff.suspended", A3);
  await stepUp(br[A3], "identity.staff.suspended", A);
  const res = await Promise.all([
    br[A].req("POST", `/staff/${A3}/status`, { body: { status: "suspended" } }),
    br[A3].req("POST", `/staff/${A}/status`, { body: { status: "suspended" } }),
    br[T3].req("GET", "/me"), br[T3].req("GET", "/me"),
  ]);
  const st = res.map((r) => r.status);
  const errs = (await owner.query(`SELECT count(*)::int n FROM identity.audit WHERE outcome='error'`)).rows[0].n;
  const [sA, sA3] = [await status(A), await status(A3)];
  check(st.slice(0, 2).sort().join(",") === "200,403" && [sA, sA3].sort().join(",") === "active,suspended" && !st.includes(500) && errs === 0,
    "H02-E17 兩位管理者同時互相停權：依 id 序取鎖序列化，恰好一方成功、另一方的 session 已隨停權失效，無死鎖", `${st.join(",")} ${sA}/${sA3}`);
}

// ── 9. E-10／E-11：目錄與權限矩陣 ──────────────────────────────────────────────
{
  const tables = (await admin.query(`SELECT relname FROM pg_class WHERE relnamespace='identity'::regnamespace AND relkind='r' ORDER BY 1`)).rows.map((r: { relname: string }) => r.relname);
  const tr: [string, string][] = [];
  for (const t of tables) tr.push([t, codeOf(await errOf(owner.query(`TRUNCATE identity.${t} CASCADE`)))]);
  check(tables.length === 20 && tr.every(([, c]) => c.startsWith("42501")), "H02-E-10 全部 20 張身分表（含 h02-k 安全世代 3 張）擁有者也不能 TRUNCATE（B-F06）", JSON.stringify(tr));
  const e1 = await errOf(owner.query(`INSERT INTO identity.role_permission(role_key, permission_key) VALUES ('admin','content.hero.publish')`));
  const e2 = await errOf(owner.query(`UPDATE identity.permission SET sensitive=false WHERE key='identity.staff.manage'`));
  const e3 = await errOf(svcRaw.query(`TRUNCATE identity.role_permission`));
  const e4 = await errOf(svcRaw.query(`INSERT INTO identity.step_up_grant(session_hash,op_digest,expires_at) VALUES ($1,$1,now())`, ["0".repeat(64)]));
  check(e1?.code === "42501" && e2?.code === "42501" && denied(e3) && denied(e4),
    "H02-E-10 目錄直接寫入（塞發布權給 admin、把敏感權限改成非敏感）拒絕；服務帳號不能 TRUNCATE、不能自己寫授權單", [e1, e2, e3, e4].map(codeOf).join(" | "));

  const fns = (await admin.query(`SELECT p.proname, p.prosecdef, p.proowner::regrole::text owner, coalesce(p.proconfig,'{}') cfg,
       has_function_privilege('yy_identity_svc', p.oid, 'EXECUTE') svc, has_function_privilege('yy_app', p.oid, 'EXECUTE') app,
       has_function_privilege('public', p.oid, 'EXECUTE') pub FROM pg_proc p WHERE p.pronamespace='identity'::regnamespace`)).rows;
  const exposed = fns.filter((f: any) => f.svc).map((f: any) => f.proname).sort();
  const EXPECT = ["credential_revoke_other", "passkey_challenge_burn", "passkey_login_begin", "passkey_login_credential", "passkey_login_finish",
    "passkey_registration_begin", "passkey_registration_finish", "rbac_authorize", "session_logout", "session_logout_all", "session_revoke_own_credential",
    "session_validate", "staff_enrollment_issue", "staff_sessions_revoke", "staff_set_status", "staff_whoami",
    "approval_request_approve", "approval_request_create", "approval_request_list", "staff_role_grant", "step_up_abort", "step_up_begin", "step_up_finish", "step_up_intent_view", "step_up_propose", "service_token_issue",
    "passkey_add_own_abort", "passkey_add_own_begin", "passkey_add_own_finish", "staff_role_revoke"].sort();
  check(JSON.stringify(exposed) === JSON.stringify(EXPECT), "H02-E-11 服務帳號可執行的函式恰為 30 個（passkey 6＋session 4＋RBAC/管理 6＋step-up／雙人核准 9＋權杖簽發 1＋I-A 本人加 passkey 3／撤銷角色 1）", exposed.join(","));
  const secdef = fns.filter((f: any) => f.prosecdef);
  check(secdef.every((f: any) => f.owner === "yy_identity_owner" && (f.svc || f.proname === "credential_revoke" || f.proname === "token_public_keys" || f.proname === "critical_role_commit_check")) && fns.every((f: any) => !f.app && !f.pub)
    && secdef.filter((f: any) => f.proname !== "credential_revoke").every((f: any) => f.cfg.includes("lock_timeout=3s")),
    "H02-E-11 SECURITY DEFINER 矩陣：全由擁有者持有、只開給 svc（離線撤銷、讀鑰角色的公鑰函式、h02-k 提交時延後檢查觸發器函式除外）、PUBLIC／yy_app 皆不可執行、皆帶 lock_timeout");
  const priv = (await admin.query(`SELECT count(*)::int n FROM pg_class c WHERE c.relnamespace='identity'::regnamespace AND c.relkind IN ('r','v')
      AND has_table_privilege('yy_identity_svc', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')`)).rows[0].n;
  check(priv === 0, "H02-E-11 服務帳號對任何身分表／檢視都沒有直接權限");
}

// ── 10. 稽核 ─────────────────────────────────────────────────────────────────
{
  const dump = (await owner.query(`SELECT string_agg(actor || ' ' || coalesce(target,'') || ' ' || detail::text, E'\\n') t FROM identity.audit`)).rows[0].t as string;
  const leaked = tokens.filter((t) => t && (dump.includes(t) || dump.includes(sha256hex(t))));
  check(leaked.length === 0 && !/[0-9a-f]{64}/.test(dump), "H02-E20 稽核不含任何 session／CSRF／預登入／邀請 token 或其雜湊、不含 64 位十六進位字串", `${tokens.length} tokens`);
  const allows = (await owner.query(`SELECT DISTINCT actor FROM identity.audit WHERE outcome='allow' AND action IN
      ('identity.staff.suspended','identity.session.revoke','identity.credential.revoke','identity.enrollment.issue')`)).rows.map((r: { actor: string }) => r.actor);
  check(allows.length > 0 && allows.every((a: string) => a === `user:${A}` || a === `user:${A2}` || a === `user:${A3}`),
    "H02-E20 每筆管理操作的稽核操作者都是由 session 推導的管理者本人", allows.join(","));
}
} catch (e) {
  check(false, "H02-E99 未預期例外（後續項目未執行）", codeOf(e) + "\n" + (e as Error)?.stack);
}
server.close();
const failed = h.print();
await h.end();
process.exit(failed ? 1 : 0);
