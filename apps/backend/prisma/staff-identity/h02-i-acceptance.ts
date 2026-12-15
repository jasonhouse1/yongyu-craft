// WO-H02-HERO-INTEGRATION-01 · I-A：H02 補強——真 PostgreSQL＋真 HTTP＋真 WebAuthn（軟體驗證器）驗收。
//
// 只在 CI 拋棄式 PostgreSQL 執行：H02_DATABASE_URL=… node --import tsx apps/backend/prisma/staff-identity/h02-i-acceptance.ts
// 範圍（GPT #56 留言 7618898948 的 I-A）：可信確認頁／origin 隔離、本人新增 passkey、受控角色撤銷、F finish 先驗
// session/intent/CSRF 再消耗、雙人申請的申請人安全世代（撤權再授與／停權再復職／帳號復原都不得復活舊申請）、
// G 寫入守門 v2（重算 req、同交易消耗）、嚴格驗證、簽章失敗安全重做。擁有者連線只用來建立合成組織與檢查資料列。
import express from "express";
import { generateKeyPairSync } from "node:crypto";
import type { AddressInfo } from "node:net";
import { harness } from "./h02-ci-lib.mjs";
import { PgIdentityPasskeyStore } from "../../src/modules/staff-identity/pg-store";
import { StaffPasskeyService, newEnrollmentToken, sha256hex } from "../../src/modules/staff-identity/passkey.service";
import { PgIdentitySessionStore, StaffSessionService } from "../../src/modules/staff-identity/session.service";
import { PgIdentityAccessStore, StaffAccessService } from "../../src/modules/staff-identity/access.service";
import { createStaffIdentityRouter } from "../../src/modules/staff-identity/staff-identity.router";
import { PgIdentityStepUpStore, StaffStepUpService } from "../../src/modules/staff-identity/step-up.service";
import { PgIdentityOwnPasskeyStore, StaffOwnPasskeyService } from "../../src/modules/staff-identity/own-passkey.service";
import { CONFIRM_JS } from "../../src/modules/staff-identity/confirm-page";
import {
  PgIdentityServiceTokenStore, StaffServiceTokenService, rawPublicKey, readTokenPublicKeys, serviceRequestDigest, verifyServiceToken,
} from "../../src/modules/staff-identity/service-token";
import { SoftAuthenticator } from "../../src/modules/staff-identity/testing/soft-authenticator";

const h = harness("H02-I");
const { check, errOf, codeOf } = h;
const { owner } = await h.setup();
const svcPool = h.pool("yy_identity_svc", 10);
const verifier = await h.connect(h.urlAs("yy_h02ci_verifier"));
const ORIGIN = "https://admin.yongyu.test";
const BUSINESS = "https://ops.yongyu.test";
const CFG = { rpId: "admin.yongyu.test", rpName: "永裕工藝後台（CI）", origins: [ORIGIN] };
const K1 = generateKeyPairSync("ed25519").privateKey;
const tokenStore = new PgIdentityServiceTokenStore(svcPool);
const deps = {
  passkeys: new StaffPasskeyService(CFG, new PgIdentityPasskeyStore(svcPool)),
  sessions: new StaffSessionService(new PgIdentitySessionStore(svcPool)),
  access: new StaffAccessService(new PgIdentityAccessStore(svcPool)),
  stepUp: new StaffStepUpService(CFG, new PgIdentityStepUpStore(svcPool)),
  ownPasskeys: new StaffOwnPasskeyService(CFG, new PgIdentityOwnPasskeyStore(svcPool)),
  origins: CFG.origins,
  businessOrigins: [BUSINESS],
  limits: { windowMs: 60_000, max: 100_000, authMax: 100_000 },
};
const app = express();
app.use("/staff-auth", createStaffIdentityRouter({ ...deps, tokens: new StaffServiceTokenService(tokenStore, { kid: "h02-ci-key1", privateKey: K1 }) }));
app.use("/bad-sign", createStaffIdentityRouter({ ...deps, tokens: new StaffServiceTokenService(tokenStore, { kid: "h02-ci-key1", privateKey: K1 },
  () => { throw new Error("signer unavailable"); }) }));
const server = app.listen(0, "127.0.0.1");
await new Promise((x) => server.once("listening", x));
const ROOT = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const tokens: string[] = [];

class Browser {
  cookies = new Map<string, string>();
  csrf = "";
  origin = ORIGIN;
  async req(method: string, path: string, o: { body?: unknown; base?: string; csrf?: string } = {}) {
    const headers: Record<string, string> = { "content-type": "application/json", "sec-fetch-site": "same-origin", origin: this.origin };
    const c = o.csrf ?? this.csrf;
    if (c) headers["x-yy-staff-csrf"] = c;
    if (this.cookies.size) headers.cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
    const res = await fetch(ROOT + (o.base ?? "/staff-auth") + path, { method, headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
    for (const sc of res.headers.getSetCookie()) {
      const [kv, ...attrs] = sc.split(";");
      const name = kv.slice(0, kv.indexOf("=")), val = kv.slice(kv.indexOf("=") + 1);
      if (!val || attrs.some((a) => /^\s*expires=Thu, 01 Jan 1970/i.test(a) || /^\s*max-age=0\b/i.test(a))) this.cookies.delete(name);
      else { this.cookies.set(name, val); tokens.push(val); }
    }
    return res;
  }
  get session() { return this.cookies.get("__Host-yy_staff_session") ?? ""; }
  async login(a: SoftAuthenticator) {
    const opts = await (await this.req("POST", "/login/begin")).json();
    const r = await this.req("POST", "/login/finish", { body: a.login(opts) });
    if (r.status !== 200) throw new Error(`login ${r.status}`);
    this.csrf = (await r.json()).csrfToken;
    tokens.push(this.csrf);
    return this;
  }
}
const post = (b: Browser, path: string, body: unknown, base?: string) => b.req("POST", path, { body, base });

/** Full step-up over HTTP → grant id ("" on failure) */
const ceremony = async (b: Browser, a: SoftAuthenticator, action: string, target: string, params: Record<string, string> = {}) => {
  const p = await post(b, "/step-up/intents", { action, target, params });
  if (p.status !== 201) return "";
  const id = (await p.json()).intentId;
  const begin = await post(b, `/step-up/intents/${id}/begin`, {});
  if (begin.status !== 200) return "";
  const fin = await post(b, `/step-up/intents/${id}/finish`, { response: a.login(await begin.json()) });
  return fin.status === 200 ? ((await fin.json()).grantId as string) : "";
};
const request = async (b: Browser, a: SoftAuthenticator, kind: string, target: string, roleKey: string | null, reason: string) => {
  const params: Record<string, string> = { kind, reason, ...(roleKey ? { role_key: roleKey } : {}) };
  const g = await ceremony(b, a, `identity.${kind}.request`, target, params);
  const r = await post(b, "/approvals", { kind, targetStaff: target, roleKey, reason, grantId: g });
  const j = await r.json();
  return { status: r.status, id: (j.requestId ?? "") as string };
};
const approve = async (b: Browser, a: SoftAuthenticator, requestId: string) =>
  post(b, `/approvals/${requestId}/approve`, { grantId: await ceremony(b, a, "identity.approval.approve", requestId) });

const S = (c: string) => `stf_${c.repeat(16)}`;
const [A, A2, V, P, E, X] = ["a", "b", "v", "p", "e", "x"].map(S);
let nEnr = 0, nGrt = 0;
const grantRow = async (id: string) => (await owner.query(`SELECT * FROM identity.step_up_grant WHERE id=$1`, [id])).rows[0];
const lastAudit = async (action: string) =>
  (await owner.query(`SELECT actor, target, outcome, detail FROM identity.audit WHERE action=$1 ORDER BY id DESC LIMIT 1`, [action])).rows[0];
const crdPk = async (a: SoftAuthenticator) => (await owner.query(`SELECT id FROM identity.staff_credential WHERE credential_id=$1`, [a.id])).rows[0]?.id as string;
const challengeOpen = async (hash: string) =>
  (await owner.query(`SELECT consumed_at IS NULL open FROM identity.webauthn_challenge WHERE challenge_hash=$1`, [hash])).rows[0]?.open === true;
const challengeOf = (resp: { response: { clientDataJSON: string } }) =>
  sha256hex(JSON.parse(Buffer.from(resp.response.clientDataJSON, "base64url").toString()).challenge);
const PUB = { version: "3", lock_version: "7", generation: "2", nonce: "n-i" };

try {
// ── 0. 合成組織 ────────────────────────────────────────────────────────────────
const au: Record<string, SoftAuthenticator> = {};
{
  for (const id of [A, A2, V, P, E, X]) {
    await owner.query(`INSERT INTO identity.staff(id,display_name,created_by) VALUES ($1,$2,'bootstrap:offline')`, [id, `I 合成 ${id.slice(4, 5)}`]);
    au[id] = new SoftAuthenticator(-7, ORIGIN);
    const t = newEnrollmentToken();
    tokens.push(t.token);
    await owner.query(`INSERT INTO identity.staff_enrollment(id,staff_id,token_hash,issued_by,expires_at) VALUES ($1,$2,$3,'bootstrap:offline',(now() AT TIME ZONE 'UTC') + interval '1 hour')`,
      [`enr_i${String(++nEnr).padStart(15, "0")}`, id, t.tokenHash]);
    const b = new Browser();
    const begin = await post(b, "/register/begin", { enrollmentToken: t.token });
    const fin = await post(b, "/register/finish", { enrollmentToken: t.token, response: au[id].register(await begin.json()) });
    if (fin.status !== 204) throw new Error(`register ${id}`);
  }
  const role = (staff: string, r: string, by: string, ap?: string) => owner.query(
    `INSERT INTO identity.staff_role(id,staff_id,role_key,granted_by,approved_by) VALUES ($1,$2,$3,$4,$5)`, [`grt_i${String(++nGrt).padStart(15, "0")}`, staff, r, by, ap ?? null]);
  await role(A, "identity_admin", "bootstrap:offline");
  await role(V, "identity_approver", "bootstrap:offline");
  await role(A2, "identity_admin", `user:${A}`, `user:${V}`);
  await role(P, "content_publisher", `user:${A}`, `user:${V}`);
  await role(E, "content_editor", `user:${A}`);
  await owner.query(`INSERT INTO identity.token_signing_key(kid, public_key, activated_at) VALUES ('h02-ci-key1', $1, (now() AT TIME ZONE 'UTC') - interval '1 minute')`, [rawPublicKey(K1)]);
  check(true, "H02-I-00 合成組織：A、A2（身分管理）、V（第二人核准）、P（發布）、E（編輯）、X（無角色），全部以真註冊儀式建立 passkey");
}
const bA = await new Browser().login(au[A]);
const bA2 = await new Browser().login(au[A2]);
const bV = await new Browser().login(au[V]);
const bP = await new Browser().login(au[P]);
const bE = await new Browser().login(au[E]);

// ── 1. I-A1 可信確認頁與 origin 隔離 ────────────────────────────────────────────────
{
  const page = await fetch(`${ROOT}/staff-auth/confirm?action=identity.staff.suspended&target=${E}`);
  const csp = page.headers.get("content-security-policy") ?? "";
  const html = await page.text();
  check(page.status === 200 && /text\/html/.test(page.headers.get("content-type") ?? "") && /frame-ancestors 'none'/.test(csp)
    && /script-src 'self'/.test(csp) && !/unsafe-inline|unsafe-eval/.test(csp) && /default-src 'none'/.test(csp)
    && page.headers.get("x-frame-options") === "DENY" && page.headers.get("cache-control") === "no-store"
    && page.headers.get("referrer-policy") === "no-referrer" && page.headers.get("cross-origin-opener-policy") === "same-origin"
    && !/<script>[^<]/.test(html) && !/style=/.test(html) && html.includes('<script src="confirm.js">'),
    "H02-I-01 確認頁由 H02 提供：CSP 禁止內嵌腳本與被嵌入（frame-ancestors 'none'）、X-Frame-Options DENY、no-store、no-referrer、COOP", csp);
  const js = await fetch(`${ROOT}/staff-auth/confirm.js`);
  const api = await fetch(`${ROOT}/staff-auth/me`);
  check(js.status === 200 && /javascript/.test(js.headers.get("content-type") ?? "") && js.headers.get("x-content-type-options") === "nosniff"
    && /frame-ancestors 'none'/.test(api.headers.get("content-security-policy") ?? "") && api.headers.get("cross-origin-resource-policy") === "same-origin",
    "H02-I-01 腳本 nosniff；JSON API 回應同樣禁止被嵌入、CORP same-origin");
  check(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function|postMessage/.test(CONFIRM_JS)
    && /credentials: "same-origin"/.test(CONFIRM_JS) && /textContent/.test(CONFIRM_JS) && /indexOf\("\/\/"\) < 0/.test(CONFIRM_JS),
    "H02-I-02 確認頁腳本只用 textContent 顯示資料庫讀回的內容、只對同源 H02 發請求、授權單只交給同源 H02 路徑，不用 postMessage／innerHTML／eval");
  const e1 = (() => { try { createStaffIdentityRouter({ ...deps, origins: [ORIGIN, BUSINESS] }); return null; } catch (e) { return e; } })();
  const e2 = (() => { try { createStaffIdentityRouter({ ...deps, origins: [] }); return null; } catch (e) { return e; } })();
  check(e1 instanceof Error && e2 instanceof Error, "H02-I-03 H02 路由的 origin 與一般後台 origin 重疊（或為空）時拒絕啟動");
  const biz = new Browser();
  biz.cookies = new Map(bE.cookies);
  biz.csrf = bE.csrf;
  biz.origin = BUSINESS;
  const p1 = await post(biz, "/step-up/intents", { action: "content.hero.edit", target: "home" });
  const p2 = await post(biz, "/logout", {});
  check(p1.status === 403 && p2.status === 403 && (await bE.req("GET", "/me")).status === 200,
    "H02-I-04 一般後台 origin 即使帶著 H02 的 cookie 與 CSRF 也不能提出意圖或改變狀態（403）");
  const lb = new Browser();
  const opts = await (await lb.req("POST", "/login/begin")).json();
  const r = await lb.req("POST", "/login/finish", { body: au[X].login(opts) });
  const set = r.headers.getSetCookie().find((c) => c.startsWith("__Host-yy_staff_session=")) ?? "";
  check(r.status === 200 && /;\s*HttpOnly/i.test(set) && /;\s*Secure/i.test(set) && /SameSite=Strict/i.test(set) && /;\s*Path=\//i.test(set) && !/Domain=/i.test(set),
    "H02-I-04 H02 session cookie 為 __Host-（HttpOnly、Secure、SameSite=Strict、Path=/、無 Domain）：其他主機（一般後台）讀不到", set.replace(/=[^;]+/, "=…"));
}

// ── 2. I-A3 F finish：先驗 session／CSRF／意圖歸屬，才消耗挑戰 ─────────────────────────────
{
  const p = await post(bA, "/step-up/intents", { action: "identity.session.revoke", target: X });
  const id = (await p.json()).intentId;
  const begin = await post(bA, `/step-up/intents/${id}/begin`, {});
  const resp = au[A].login(await begin.json());
  const ch = challengeOf(resp);
  const wrongCsrf = await bA.req("POST", `/step-up/intents/${id}/finish`, { body: { response: resp }, csrf: "W".repeat(43) });
  const open1 = await challengeOpen(ch);
  const otherSession = await post(bV, `/step-up/intents/${id}/finish`, { response: resp });
  const open2 = await challengeOpen(ch);
  check(wrongCsrf.status === 403 && open1 && otherSession.status === 403 && open2,
    "H02-I-05 錯誤 CSRF、別人的 session 呼叫 finish → 拒絕，且挑戰不被消耗（不能替別人燒掉確認）", `${wrongCsrf.status} ${open1} ${otherSession.status} ${open2}`);
  const ok = await post(bA, `/step-up/intents/${id}/finish`, { response: resp });
  check(ok.status === 200 && !(await challengeOpen(ch)), "H02-I-05 本人以正確 session／CSRF 完成同一個挑戰 → 發出授權單，挑戰被消耗");
}

// ── 3. I-A5 本人新增 passkey ───────────────────────────────────────────────────
const au2: Record<string, SoftAuthenticator> = {};
{
  const g = await ceremony(bA, au[A], "passkey.add_own", A);
  const begin = await post(bA, "/passkeys/add/begin", { grantId: g });
  const opts = await begin.json();
  au2[A] = new SoftAuthenticator(-8, ORIGIN);
  const fin = await post(bA, "/passkeys/add/finish", { grantId: g, response: au2[A].register(opts), label: "備用鑰匙" });
  const nb = new Browser();
  let newLogin = false;
  try { await nb.login(au2[A]); newLogin = (await nb.req("GET", "/me")).status === 200; } catch { newLogin = false; }
  const row = (await owner.query(`SELECT staff_id, algorithm, label FROM identity.staff_credential WHERE credential_id=$1`, [au2[A].id])).rows[0];
  check(!!g && begin.status === 200 && opts.user?.id && fin.status === 204 && row?.staff_id === A && row.algorithm === -8 && newLogin
    && (await lastAudit("passkey.add_own"))?.outcome === "allow",
    "H02-I-06 本人新增 passkey：確認頁 step-up → 一次性授權單 → 註冊儀式 → 新鑰匙屬於本人且可登入；有稽核", `${begin.status} ${fin.status} ${newLogin}`);
  const again = await post(bA, "/passkeys/add/begin", { grantId: g });
  check(again.status === 403 && (await lastAudit("passkey.add_own")).detail.reason === "step_up_used", "H02-I-07 同一張授權單不能再開一次新增儀式（step_up_used）");
  const gOther = await ceremony(bA, au[A], "passkey.add_own", E);
  const cross = await post(bA, "/passkeys/add/begin", { grantId: gOther });
  check(!!gOther && cross.status === 403 && (await grantRow(gOther)).consumed_at === null,
    "H02-I-07 目標不是自己的 add_own 授權單 → 拒絕（不能替別人加鑰匙），授權單不被消耗");
  const noGrant = await post(bA, "/passkeys/add/begin", {});
  const eGrant = await ceremony(bE, au[E], "passkey.add_own", E);
  const stolen = await post(bA, "/passkeys/add/begin", { grantId: eGrant });
  check(noGrant.status === 403 && stolen.status === 403 && (await grantRow(eGrant)).consumed_at === null,
    "H02-I-07 沒有授權單、拿別人的授權單 → 拒絕；別人的授權單不被消耗");
  const g2 = await ceremony(bA, au[A], "passkey.add_own", A);
  const o2 = await (await post(bA, "/passkeys/add/begin", { grantId: g2 })).json();
  const extra = new SoftAuthenticator(-7, ORIGIN);
  const reg = extra.register(o2);
  const ch = challengeOf(reg);
  const wrongCsrf = await bA.req("POST", "/passkeys/add/finish", { body: { grantId: g2, response: reg }, csrf: "W".repeat(43) });
  const open = await challengeOpen(ch);
  const evil = new SoftAuthenticator(-7, "https://evil.test").register(o2);
  const forged = await post(bA, "/passkeys/add/finish", { grantId: g2, response: evil });
  const burned = !(await challengeOpen(ch));
  const late = await post(bA, "/passkeys/add/finish", { grantId: g2, response: reg });
  const n = (await owner.query(`SELECT count(*)::int n FROM identity.staff_credential WHERE staff_id=$1`, [A])).rows[0].n;
  check(wrongCsrf.status === 403 && open && forged.status === 403 && burned && late.status === 403 && n === 2,
    "H02-I-08 新增儀式：錯誤 CSRF 不消耗挑戰；來源不符的註冊回應 → 拒絕並燒掉挑戰；之後同一挑戰不能再完成；鑰匙數不變", `${wrongCsrf.status} ${open} ${forged.status} ${burned} ${late.status} ${n}`);
}

// ── 4. I-A6 受控角色撤銷 ────────────────────────────────────────────────────────
{
  const g = await ceremony(bA, au[A], "identity.role.revoke", E, { role_key: "content_editor" });
  const before = (await (await bE.req("GET", "/me")).json()).permissions as string[];
  const r = await post(bA, `/staff/${E}/roles/revoke`, { roleKey: "content_editor", grantId: g });
  const after = (await (await bE.req("GET", "/me")).json()).permissions as string[];
  const row = (await owner.query(`SELECT revoked_by FROM identity.staff_role WHERE staff_id=$1 AND role_key='content_editor'`, [E])).rows[0];
  check(r.status === 200 && before.includes("content.hero.edit") && !after.includes("content.hero.edit") && row?.revoked_by === `user:${A}`
    && (await lastAudit("identity.role.revoke"))?.outcome === "allow",
    "H02-I-09 身分管理者以 step-up 授權單撤銷他人角色：立即失去權限、記錄撤銷者、有稽核", `${before} → ${after}`);
  const gm = await ceremony(bA, au[A], "identity.role.revoke", P, { role_key: "content_editor" });
  const mism = await post(bA, `/staff/${P}/roles/revoke`, { roleKey: "content_publisher", grantId: gm });
  check(mism.status === 403 && (await grantRow(gm)).consumed_at === null && (await lastAudit("identity.role.revoke")).detail.reason === "step_up_mismatch",
    "H02-I-10 授權單綁定的角色與實際撤銷的角色不同 → 拒絕，授權單不消耗");
  const gs = await ceremony(bA, au[A], "identity.role.revoke", A, { role_key: "identity_admin" });
  const self = await post(bA, `/staff/${A}/roles/revoke`, { roleKey: "identity_admin", grantId: gs });
  const gn = await ceremony(bA, au[A], "identity.role.revoke", X, { role_key: "content_editor" });
  const none = await post(bA, `/staff/${X}/roles/revoke`, { roleKey: "content_editor", grantId: gn });
  const gl = await ceremony(bA, au[A], "identity.role.revoke", V, { role_key: "identity_approver" });
  const last = await post(bA, `/staff/${V}/roles/revoke`, { roleKey: "identity_approver", grantId: gl });
  const lastReason = (await lastAudit("identity.role.revoke")).detail.reason;
  const ge = await ceremony(bE, au[E], "identity.role.revoke", P, { role_key: "content_publisher" });
  const noPerm = await post(bE, `/staff/${P}/roles/revoke`, { roleKey: "content_publisher", grantId: ge });
  check(self.status === 409 && none.status === 409 && last.status === 409 && lastReason === "last_holder" && !ge && noPerm.status === 403,
    "H02-I-10 不能撤自己的角色、不能撤不存在的授予、線上不能撤掉最後一位第二人核准者（離線擁有者處理）、沒有管理權限的人連意圖都提不出", `${self.status} ${none.status} ${last.status} ${lastReason} ${noPerm.status}`);
}

// ── 5. I-A4 授權安全世代：授權單 ─────────────────────────────────────────────────
{
  const g1 = await ceremony(bA, au[A], "identity.session.revoke", X);
  const crd2 = await crdPk(au2[A]);
  const gr = await ceremony(bA, au[A], "passkey.revoke_own", crd2);
  const rv = await post(bA, `/credentials/${crd2}/revoke-own`, { grantId: gr });
  const use = await post(bA, `/staff/${X}/sessions/revoke`, { grantId: g1 });
  check(!!g1 && rv.status === 204 && use.status === 403 && (await lastAudit("identity.session.revoke")).detail.reason === "step_up_stale" && (await grantRow(g1)).consumed_at === null,
    "H02-I-11 簽出授權單後，本人的安全世代前進（撤銷另一把 passkey）→ 舊授權單失效（step_up_stale），即使權限沒變", `${rv.status} ${use.status}`);
  const g2 = await ceremony(bA, au[A], "identity.session.revoke", X);
  const ok = await post(bA, `/staff/${X}/sessions/revoke`, { grantId: g2 });
  check(ok.status === 200, "H02-I-11 世代前進後重新確認的授權單可正常使用");
}

// ── 6. I-A4 雙人申請：申請人資格撤銷再授與／停權再復職／帳號復原，都不得復活舊申請 ───────────────
{
  // 6a. 撤權再授與：A 提出申請 → A 的 identity_admin 被撤銷 → 經雙人核准重新授與 → 舊申請不能執行
  const r1 = await request(bA, au[A], "role_grant", E, "content_publisher", "舊申請：撤權後不得復活");
  const gx = await ceremony(bA2, au[A2], "identity.role.revoke", A, { role_key: "identity_admin" });
  const rv = await post(bA2, `/staff/${A}/roles/revoke`, { roleKey: "identity_admin", grantId: gx });
  const back = await request(bA2, au[A2], "role_grant", A, "identity_admin", "重新授與身分管理");
  const regrant = await approve(bV, au[V], back.id);
  const stale = await approve(bV, au[V], r1.id);
  const reason1 = (await lastAudit("identity.approval.approve")).detail.reason;
  check(r1.status === 200 && rv.status === 200 && regrant.status === 200 && stale.status === 409 && reason1 === "requester_ineligible",
    "H02-I-12 申請人角色被撤銷後再授與 → 撤銷前提出的申請不能被核准執行（requester_ineligible）", `${r1.status} ${rv.status} ${regrant.status} ${stale.status} ${reason1}`);
  const bA_ = await new Browser().login(au[A]);
  const r2 = await request(bA_, au[A], "role_grant", X, "content_publisher", "新申請：重新授與之後提出");
  const ok = await approve(bV, au[V], r2.id);
  check(r2.status === 200 && ok.status === 200, "H02-I-12 重新授與之後提出的新申請可正常核准執行");

  // 6b. 停權再復職：A2 提出申請 → A2 被停權 → 經雙人核准復職 → 舊申請不能執行
  const r3 = await request(bA2, au[A2], "role_grant", E, "content_takedown", "舊申請：申請人停權後不得復活");
  const gs = await ceremony(bA_, au[A], "identity.staff.suspended", A2);
  const sus = await post(bA_, `/staff/${A2}/status`, { status: "suspended", grantId: gs });
  const re = await request(bA_, au[A], "staff_reactivate", A2, null, "申請人復職");
  const reok = await approve(bV, au[V], re.id);
  const stale2 = await approve(bV, au[V], r3.id);
  const reason2 = (await lastAudit("identity.approval.approve")).detail.reason;
  check(r3.status === 200 && sus.status === 200 && reok.status === 200 && stale2.status === 409 && reason2 === "requester_ineligible",
    "H02-I-13 申請人停權後再復職 → 停權前提出的申請不能被核准執行", `${r3.status} ${sus.status} ${reok.status} ${stale2.status} ${reason2}`);
  const r3b = (await owner.query(`SELECT status FROM identity.approval_request WHERE id=$1`, [r3.id])).rows[0];
  check(r3b?.status === "pending", "H02-I-13 被拒的舊申請保持未執行（pending），不會被任何後續核准執行");

  // 6c. 帳號復原：A2 再提出申請 → A2 的帳號被復原（舊鑰匙全撤）→ 舊申請不能執行
  const bA2b = await new Browser().login(au[A2]);
  const r4 = await request(bA2b, au[A2], "role_grant", P, "content_takedown", "舊申請：申請人帳號復原後不得復活");
  const rec = await request(bA_, au[A], "account_recovery", A2, null, "申請人遺失裝置");
  const recok = await approve(bV, au[V], rec.id);
  const stale3 = await approve(bV, au[V], r4.id);
  const reason3 = (await lastAudit("identity.approval.approve")).detail.reason;
  check(r4.status === 200 && recok.status === 200 && stale3.status === 409 && reason3 === "requester_ineligible",
    "H02-I-14 申請人帳號復原（舊 passkey 全撤）後 → 復原前提出的申請不能被核准執行", `${r4.status} ${recok.status} ${stale3.status} ${reason3}`);
}

// ── 7. G：簽章失敗安全重做、寫入守門 v2、嚴格驗證 ─────────────────────────────────────
{
  const g = await ceremony(bP, au[P], "content.hero.publish", "home", PUB);
  const bad = await post(bP, "/service-tokens", { grantId: g, op: "publish", target: "home", params: PUB }, "/bad-sign");
  const badJ = await bad.json();
  const recorded = (await owner.query(`SELECT count(*)::int n FROM identity.service_token WHERE grant_id=$1`, [g])).rows[0].n;
  const retry = await post(bP, "/service-tokens", { grantId: g, op: "publish", target: "home", params: PUB });
  check(bad.status === 409 && badJ.error === "redo_intent" && !badJ.token && recorded === 1 && retry.status === 403
    && (await lastAudit("content.hero.publish")).detail.reason === "step_up_used",
    "H02-I-15 簽章在資料庫提交後失敗 → 409 redo_intent、不回權杖；授權單已用掉，重送同一張被拒（step_up_used），不重用", `${bad.status} ${recorded} ${retry.status}`);
  const g2 = await ceremony(bP, au[P], "content.hero.publish", "home", PUB);
  const ok = await post(bP, "/service-tokens", { grantId: g2, op: "publish", target: "home", params: PUB });
  const tok = (await ok.json()).token as string;
  tokens.push(tok);
  check(ok.status === 200 && !!tok, "H02-I-15 重新提出並確認的新意圖 → 正常簽發");

  const keys = await readTokenPublicKeys(verifier);
  const req = serviceRequestDigest("publish", "home", PUB);
  const base = { aud: "media-publish-service" as const, env: "ci", op: "publish" as const, req };
  const exp = JSON.parse(Buffer.from(tok.split(".")[1], "base64url").toString()).exp as number;
  const v1 = verifyServiceToken(tok, keys, base);
  const v2 = verifyServiceToken(tok, keys, { ...base, op: "rollback" });
  const v3 = verifyServiceToken(tok, keys, { ...base, nowMs: exp * 1000 });
  const v4 = verifyServiceToken(tok, keys, { ...base, nowMs: exp * 1000 - 1000 });
  check(v1.ok && !v2.ok && v2.reason === "bad_op" && !v3.ok && v3.reason === "expired" && v4.ok,
    "H02-I-16 嚴格驗證：實際簽出的權杖要符合預期操作；到 exp 那一秒即失效（無 30 秒寬限）", JSON.stringify([v2, v3]));

  const used = (await owner.query(`SELECT grant_id FROM identity.service_token WHERE grant_id=$1`, [g2])).rows[0].grant_id;
  const f1 = await errOf(owner.query(`INSERT INTO identity.service_token(jti,kid,staff_id,session_hash,grant_id,aud,op,env,target,req,issued_at,expires_at)
    SELECT repeat('d',32),'h02-ci-key1',$2,g.session_hash,g.id,'media-publish-service','publish','ci','home',$3,date_trunc('second', clock_timestamp() AT TIME ZONE 'UTC'),date_trunc('second', clock_timestamp() AT TIME ZONE 'UTC') + interval '60 seconds'
      FROM identity.step_up_grant g WHERE g.id=$1`, [used, P, req]));
  const g3 = await ceremony(bP, au[P], "content.hero.publish", "home", PUB);
  // owner, one transaction: consume the grant by hand, then try to record a token for a different request or lifetime
  const tryTx = async (reqHex: string, ttl: string) => {
    await owner.query("BEGIN");
    try {
      await owner.query(`UPDATE identity.step_up_grant SET consumed_at = clock_timestamp() AT TIME ZONE 'UTC' WHERE id=$1`, [g3]);
      await owner.query(`INSERT INTO identity.service_token(jti,kid,staff_id,session_hash,grant_id,aud,op,env,target,req,issued_at,expires_at)
        SELECT encode(uuid_send(gen_random_uuid()),'hex'),'h02-ci-key1',$2,g.session_hash,g.id,'media-publish-service','publish','ci','home',$3,
               date_trunc('second', clock_timestamp() AT TIME ZONE 'UTC'), date_trunc('second', clock_timestamp() AT TIME ZONE 'UTC') + $4::interval
          FROM identity.step_up_grant g WHERE g.id=$1`, [g3, P, reqHex, ttl]);
      return null;
    } catch (e) {
      return e;
    } finally {
      await owner.query("ROLLBACK");
    }
  };
  const t1 = await tryTx(serviceRequestDigest("publish", "home", { ...PUB, version: "9" }), "60 seconds");
  const t2 = await tryTx(req, "120 seconds");
  const t3 = await tryTx(req, "30 seconds");
  const code = (e: unknown) => (e as { code?: string } | null)?.code;
  check(code(f1) === "23514" && [t1, t2, t3].every((e) => code(e) === "23514") && (await grantRow(g3)).consumed_at === null,
    "H02-I-17 權杖寫入守門 v2：授權單須在同一交易內消耗、req 由確認過的意圖參數重算、效期恰為 60 秒；不符者連擁有者都寫不進（但不宣稱擁有者無法停用觸發器）",
    [f1, t1, t2, t3].map(codeOf).join(","));
}

// ── 8. 稽核去敏 ───────────────────────────────────────────────────────────────
{
  const dump = (await owner.query(`SELECT string_agg(actor || ' ' || coalesce(target,'') || ' ' || detail::text, E'\\n') t FROM identity.audit`)).rows[0].t as string;
  const parts = tokens.filter(Boolean).flatMap((x) => (x.includes(".") ? x.split(".") : [x]));
  const leaked = parts.filter((x) => x.length >= 20 && (dump.includes(x) || dump.includes(sha256hex(x))));
  check(leaked.length === 0 && !/[0-9a-f]{40}/.test(dump),
    "H02-I-18 全部稽核不含 session／CSRF／邀請 token、權杖片段及其雜湊（新增的 add_own／role.revoke／precheck 稽核也一樣）", `${parts.length} 個片段`);
}
} catch (e) {
  check(false, "H02-I99 未預期例外（後續項目未執行）", codeOf(e) + "\n" + (e as Error)?.stack);
}
server.close();
const failed = h.print();
await h.end();
process.exit(failed ? 1 : 0);
