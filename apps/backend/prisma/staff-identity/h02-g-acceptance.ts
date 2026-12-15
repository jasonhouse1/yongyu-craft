// WO-H02-K06-IDENTITY-01 · H02-G：服務權杖簽發、公鑰單一來源、稽核去敏（B-F07）——真 PostgreSQL＋真 HTTP＋真 WebAuthn 驗收。
//
// 只在 CI 拋棄式 PostgreSQL 執行：H02_DATABASE_URL=… node --import tsx apps/backend/prisma/staff-identity/h02-g-acceptance.ts
// 每一張服務權杖都由 HTTP 完整儀式取得的授權單換得（提出 → 確認頁 → passkey 斷言 → 授權單 → 權杖）。
// 擁有者連線只用來建立合成組織、模擬離線的鑰匙登錄／退役／撤銷，以及負例。簽發私鑰只在本程序記憶體中臨時產生。
import express from "express";
import { createHash, generateKeyPairSync } from "node:crypto";
import type { AddressInfo } from "node:net";
import { harness } from "./h02-ci-lib.mjs";
import { PgIdentityPasskeyStore } from "../../src/modules/staff-identity/pg-store";
import { StaffPasskeyService, newEnrollmentToken, sha256hex } from "../../src/modules/staff-identity/passkey.service";
import { PgIdentitySessionStore, StaffSessionService } from "../../src/modules/staff-identity/session.service";
import { PgIdentityAccessStore, StaffAccessService } from "../../src/modules/staff-identity/access.service";
import { createStaffIdentityRouter } from "../../src/modules/staff-identity/staff-identity.router";
import { PgIdentityStepUpStore, StaffStepUpService } from "../../src/modules/staff-identity/step-up.service";
import {
  PgIdentityServiceTokenStore, StaffServiceTokenService, rawPublicKey, readTokenPublicKeys, serviceRequestDigest, verifyServiceToken,
} from "../../src/modules/staff-identity/service-token";
import { SoftAuthenticator } from "../../src/modules/staff-identity/testing/soft-authenticator";

const h = harness("H02-G");
const { check, errOf, codeOf, denied } = h;
const { admin, owner } = await h.setup();
const svcPool = h.pool("yy_identity_svc", 10);
const verifier = await h.connect(h.urlAs("yy_h02ci_verifier"));
const svcRaw = await h.connect(h.urlAs("yy_identity_svc"));
const appRaw = await h.connect(h.urlAs("yy_app"));
const ORIGIN = "https://admin.yongyu.test";
const CFG = { rpId: "admin.yongyu.test", rpName: "永裕工藝後台（CI）", origins: [ORIGIN] };
const K1 = generateKeyPairSync("ed25519").privateKey, K2 = generateKeyPairSync("ed25519").privateKey, K3 = generateKeyPairSync("ed25519").privateKey;
const tokenSvc = (kid: string, k: typeof K1) => new StaffServiceTokenService(new PgIdentityServiceTokenStore(svcPool), { kid, privateKey: k });
const deps = {
  passkeys: new StaffPasskeyService(CFG, new PgIdentityPasskeyStore(svcPool)),
  sessions: new StaffSessionService(new PgIdentitySessionStore(svcPool)),
  access: new StaffAccessService(new PgIdentityAccessStore(svcPool)),
  stepUp: new StaffStepUpService(CFG, new PgIdentityStepUpStore(svcPool)),
  origins: CFG.origins,
  limits: { windowMs: 60_000, max: 100_000, authMax: 100_000 },
};
const app = express();
app.use("/staff-auth", createStaffIdentityRouter({ ...deps, tokens: tokenSvc("h02-ci-key1", K1) }));
app.use("/k2", createStaffIdentityRouter({ ...deps, tokens: tokenSvc("h02-ci-key2", K2) }));
app.use("/k2-forged", createStaffIdentityRouter({ ...deps, tokens: tokenSvc("h02-ci-key2", K3) })); // claims kid 2 with a foreign private key
app.use("/no-tokens", createStaffIdentityRouter(deps));
const server = app.listen(0, "127.0.0.1");
await new Promise((x) => server.once("listening", x));
const ROOT = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const tokens: string[] = [];

class Browser {
  cookies = new Map<string, string>();
  csrf = "";
  async req(method: string, path: string, o: { body?: unknown; base?: string } = {}) {
    const headers: Record<string, string> = { "content-type": "application/json", "sec-fetch-site": "same-origin", origin: ORIGIN };
    if (this.csrf) headers["x-yy-staff-csrf"] = this.csrf;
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

/** Full step-up over HTTP → grant id ("" on failure) */
const ceremony = async (b: Browser, a: SoftAuthenticator, action: string, target: string, params: Record<string, string> = {}) => {
  const p = await b.req("POST", "/step-up/intents", { body: { action, target, params } });
  if (p.status !== 201) return "";
  const id = (await p.json()).intentId;
  const begin = await b.req("POST", `/step-up/intents/${id}/begin`);
  if (begin.status !== 200) return "";
  const fin = await b.req("POST", `/step-up/intents/${id}/finish`, { body: { response: a.login(await begin.json()) } });
  return fin.status === 200 ? ((await fin.json()).grantId as string) : "";
};
const issue = (b: Browser, body: object, base?: string) => b.req("POST", "/service-tokens", { body, base });
const S = (c: string) => `stf_${c.repeat(16)}`;
const [A, V, P, D, E] = ["a", "v", "p", "d", "e"].map(S);
let nEnr = 0, nGrt = 0;
const grantRow = async (id: string) => (await owner.query(`SELECT * FROM identity.step_up_grant WHERE id=$1`, [id])).rows[0];
const lastAudit = async (action: string) =>
  (await owner.query(`SELECT actor, target, outcome, detail FROM identity.audit WHERE action=$1 ORDER BY id DESC LIMIT 1`, [action])).rows[0];
const tokenCount = async () => (await owner.query(`SELECT count(*)::int n FROM identity.service_token`)).rows[0].n as number;
const keys = () => readTokenPublicKeys(verifier);
const PUB = { version: "3", lock_version: "7", generation: "2", nonce: "n-abc" };
const X = (req: string, aud: "media-publish-service" | "media-takedown-service" = "media-publish-service") =>
  ({ aud, env: "ci", op: (aud === "media-takedown-service" ? "takedown" : "publish") as "publish" | "takedown", req });

try {
// ── 0. 合成組織與離線登錄的簽發鑰匙 ────────────────────────────────────────────────
const au: Record<string, SoftAuthenticator> = {};
{
  for (const id of [A, V, P, D, E]) {
    await owner.query(`INSERT INTO identity.staff(id,display_name,created_by) VALUES ($1,$2,'bootstrap:offline')`, [id, `G 合成 ${id.slice(4, 5)}`]);
    au[id] = new SoftAuthenticator(-7, ORIGIN);
    const t = newEnrollmentToken();
    tokens.push(t.token);
    await owner.query(`INSERT INTO identity.staff_enrollment(id,staff_id,token_hash,issued_by,expires_at) VALUES ($1,$2,$3,'bootstrap:offline',(now() AT TIME ZONE 'UTC') + interval '1 hour')`,
      [`enr_g${String(++nEnr).padStart(15, "0")}`, id, t.tokenHash]);
    const b = new Browser();
    const begin = await b.req("POST", "/register/begin", { body: { enrollmentToken: t.token } });
    const fin = await b.req("POST", "/register/finish", { body: { enrollmentToken: t.token, response: au[id].register(await begin.json()) } });
    if (fin.status !== 204) throw new Error(`register ${id}`);
  }
  const role = (staff: string, r: string, by: string, ap?: string) => owner.query(
    `INSERT INTO identity.staff_role(id,staff_id,role_key,granted_by,approved_by) VALUES ($1,$2,$3,$4,$5)`, [`grt_g${String(++nGrt).padStart(15, "0")}`, staff, r, by, ap ?? null]);
  await role(A, "identity_admin", "bootstrap:offline");
  await role(V, "identity_approver", "bootstrap:offline");
  await role(P, "content_publisher", `user:${A}`, `user:${V}`);
  await role(D, "content_takedown", `user:${A}`, `user:${V}`);
  await role(E, "content_editor", `user:${A}`);
  await owner.query(`INSERT INTO identity.token_signing_key(kid, public_key, activated_at) VALUES ('h02-ci-key1', $1, (now() AT TIME ZONE 'UTC') - interval '1 minute')`, [rawPublicKey(K1)]);
  const ks = await keys();
  check(ks.length === 1 && ks[0].kid === "h02-ci-key1" && ks[0].publicKey === rawPublicKey(K1) && ks[0].alg === "EdDSA" && !ks[0].retiredAt && !ks[0].revokedAt
    && (await lastAudit("token_key.register"))?.actor === "bootstrap:offline",
    "H02-G00 離線登錄簽發公鑰（私鑰不進資料庫）；入口程序以讀鑰角色從唯一來源讀到；登錄有稽核", JSON.stringify(ks));
}
const bP = await new Browser().login(au[P]);
const bD = await new Browser().login(au[D]);
const bE = await new Browser().login(au[E]);

// ── 1. 完整簽發：授權單 → 權杖；入口程序可驗證 ─────────────────────────────────────
let firstToken = "";
{
  const g = await ceremony(bP, au[P], "content.hero.publish", "home", PUB);
  const before = await tokenCount();
  const r = await issue(bP, { grantId: g, op: "publish", target: "home", params: PUB });
  const j = await r.json();
  firstToken = j.token ?? "";
  tokens.push(firstToken);
  const req = serviceRequestDigest("publish", "home", PUB);
  const v = verifyServiceToken(firstToken, await keys(), X(req));
  const row = (await owner.query(`SELECT * FROM identity.service_token WHERE jti=$1`, [j.jti])).rows[0];
  const sid = createHash("sha256").update(`yy-h02-sid/v1\n${sha256hex(bP.session)}`).digest("hex");
  check(r.status === 200 && v.ok && v.claims.sub === `user:${P}` && v.claims.op === "publish" && v.claims.aud === "media-publish-service"
    && v.claims.env === "ci" && v.claims.iss === "h02-identity" && v.claims.exp - v.claims.iat === 60 && v.claims.sid === sid,
    "H02-G-01 passkey 確認的發布意圖換得一張權杖；入口程序以唯一來源的公鑰驗章通過（iss／aud／env／op／sub／sid／60 秒）", JSON.stringify(v));
  check(!!row && String(row.grant_id) === g && row.req === req && row.kid === "h02-ci-key1" && (await grantRow(g)).consumed_at !== null
    && (await tokenCount()) === before + 1,
    "H02-G-01 同一交易內消耗授權單並記錄 jti（綁授權單、session、鑰匙、請求摘要）", JSON.stringify(row));
  const gAt = Number((await owner.query(`SELECT floor(extract(epoch FROM created_at))::bigint e FROM identity.step_up_grant WHERE id=$1`, [g])).rows[0].e);
  check(v.ok && v.claims.authAt === gAt && v.claims.authAt <= v.claims.iat && v.claims.iat - v.claims.authAt < 120,
    "H02-G-01 authAt＝passkey 確認時間（入口程序據此要求 10 分鐘內 step-up）");
  const replay = await issue(bP, { grantId: g, op: "publish", target: "home", params: PUB });
  check(replay.status === 403 && (await lastAudit("content.hero.publish")).detail.reason === "step_up_used" && (await tokenCount()) === before + 1,
    "H02-G-02 一張授權單只換一張權杖：重送被拒（step_up_used）");
  check(!verifyServiceToken(firstToken, await keys(), X(serviceRequestDigest("publish", "home", { ...PUB, version: "4" }))).ok
    && !verifyServiceToken(firstToken, await keys(), X(req, "media-takedown-service")).ok,
    "H02-G-02 權杖綁請求摘要與接收方：換別的版本或拿去撤下服務都驗不過");
}

// ── 2. 參數、操作、權限不符 → 拒絕且不消耗授權單 ─────────────────────────────────────
{
  const g = await ceremony(bP, au[P], "content.hero.publish", "home", PUB);
  const m1 = await issue(bP, { grantId: g, op: "publish", target: "home", params: { ...PUB, version: "4" } });
  const r1 = (await lastAudit("content.hero.publish")).detail.reason;
  const m2 = await issue(bP, { grantId: g, op: "rollback", target: "home", params: PUB });
  const m3 = await issue(bP, { grantId: g, op: "publish", target: "home-b", params: PUB });
  check(m1.status === 403 && r1 === "step_up_mismatch" && m2.status === 403 && m3.status === 403 && (await grantRow(g)).consumed_at === null,
    "H02-G-03 改版本參數、改操作（rollback）、改版位 → 拒絕（step_up_mismatch），授權單不消耗");
  const ok = await issue(bP, { grantId: g, op: "publish", target: "home", params: PUB });
  check(ok.status === 200, "H02-G-03 用原本確認的內容仍可換得權杖");
  tokens.push((await ok.json()).token);
  const pe = await bE.req("POST", "/step-up/intents", { body: { action: "content.hero.publish", target: "home", params: PUB } });
  const pt = await bP.req("POST", "/step-up/intents", { body: { action: "content.hero.takedown", target: "home", params: { reason: "x" } } });
  check(pe.status === 409 && (await pe.json()).error === "permission_denied" && pt.status === 409,
    "H02-G-04 內容編輯者不能發起發布；發布者不能發起撤下（發布／撤下分權）");
  const gd = await ceremony(bD, au[D], "content.hero.takedown", "home", { reason: "legal" });
  const td = await issue(bD, { grantId: gd, op: "takedown", target: "home", params: { reason: "legal" } });
  const tj = await td.json();
  tokens.push(tj.token);
  const req = serviceRequestDigest("takedown", "home", { reason: "legal" });
  const vt = verifyServiceToken(tj.token, await keys(), X(req, "media-takedown-service"));
  check(td.status === 200 && vt.ok && vt.claims.op === "takedown" && !verifyServiceToken(tj.token, await keys(), X(req)).ok,
    "H02-G-04 撤下者的權杖 aud＝media-takedown-service，不能拿去發布服務使用", JSON.stringify(vt));
  const gx = await ceremony(bD, au[D], "content.hero.takedown", "home", { reason: "x" });
  const wrongOp = await issue(bD, { grantId: gx, op: "publish", target: "home", params: { reason: "x" } });
  check(wrongOp.status === 403 && (await grantRow(gx)).consumed_at === null, "H02-G-04 撤下授權單不能換發布權杖（且不消耗）");
  const nt = await issue(bD, { grantId: gx, op: "takedown", target: "home", params: { reason: "x" } }, "/no-tokens");
  check(nt.status === 404, "H02-G-04 未持有簽發私鑰的部署不提供權杖路由（後台不持有簽發能力）");
}

// ── 3. session 撤銷、併發 ──────────────────────────────────────────────────────
{
  const b = await new Browser().login(au[P]);
  const g = await ceremony(b, au[P], "content.hero.publish", "home", PUB);
  const sessionCookie = b.session;
  await b.req("POST", "/logout");
  b.cookies.set("__Host-yy_staff_session", sessionCookie);
  const r = await issue(b, { grantId: g, op: "publish", target: "home", params: PUB });
  check(r.status === 403 && (await grantRow(g)).consumed_at === null, "H02-G-05 登出（session 撤銷）後不再簽發權杖，授權單也用不了");
  const g2 = await ceremony(bP, au[P], "content.hero.publish", "home", PUB);
  const before = await tokenCount();
  const st = await Promise.all([0, 1, 2].map(() => issue(bP, { grantId: g2, op: "publish", target: "home", params: PUB }).then((x) => x.status)));
  check(st.filter((s) => s === 200).length === 1 && st.filter((s) => s === 403).length === 2 && (await tokenCount()) === before + 1,
    "H02-G-06 同一授權單 3 個並行請求：恰好 1 張權杖", st.join(","));
}

// ── 4. 鑰匙生命週期（單一來源）───────────────────────────────────────────────────
{
  await owner.query(`UPDATE identity.token_signing_key SET retired_at = now() AT TIME ZONE 'UTC' WHERE kid='h02-ci-key1'`);
  const g = await ceremony(bP, au[P], "content.hero.publish", "home", PUB);
  const r1 = await issue(bP, { grantId: g, op: "publish", target: "home", params: PUB });
  check(r1.status === 503 && (await grantRow(g)).consumed_at === null && (await lastAudit("service_token.issue")).detail.reason === "signing_key_unavailable",
    "H02-G-07 鑰匙退役後不再以它簽發（503），授權單不消耗", String(r1.status));
  const req = serviceRequestDigest("publish", "home", PUB);
  check(verifyServiceToken(firstToken, await keys(), X(req)).ok, "H02-G-07 退役前簽出的權杖在效期內仍可驗證");
  const r2 = await issue(bP, { grantId: g, op: "publish", target: "home", params: PUB }, "/k2");
  check(r2.status === 503 && (await grantRow(g)).consumed_at === null, "H02-G-08 未登錄的新鑰匙不能簽發（503）");
  await owner.query(`INSERT INTO identity.token_signing_key(kid, public_key, activated_at) VALUES ('h02-ci-key2', $1, now() AT TIME ZONE 'UTC')`, [rawPublicKey(K2)]);
  const forged = await issue(bP, { grantId: g, op: "publish", target: "home", params: PUB }, "/k2-forged");
  check(forged.status === 503 && (await grantRow(g)).consumed_at === null, "H02-G-08 私鑰與資料庫登錄的公鑰不符 → 拒絕簽發（503），授權單不消耗");
  const r3 = await issue(bP, { grantId: g, op: "publish", target: "home", params: PUB }, "/k2");
  const t3 = (await r3.json()).token;
  tokens.push(t3);
  check(r3.status === 200 && verifyServiceToken(t3, await keys(), X(req)).ok, "H02-G-08 輪替：登錄新鑰匙後以新 kid 簽發、可驗證");
  await owner.query(`UPDATE identity.token_signing_key SET revoked_at = now() AT TIME ZONE 'UTC' WHERE kid='h02-ci-key1'`);
  const vr = verifyServiceToken(firstToken, await keys(), X(req));
  check(!vr.ok && vr.reason === "key_revoked" && (await lastAudit("token_key.revoke"))?.target === "h02-ci-key1",
    "H02-G-09 撤銷（外洩）後，該鑰匙簽過的權杖一律驗不過；撤銷有稽核", JSON.stringify(vr));
}

// ── 5. 權限矩陣與資料守門 ─────────────────────────────────────────────────────
{
  const e1 = await errOf(svcRaw.query(`SELECT * FROM identity.token_public_keys()`));
  const e2 = await errOf(svcRaw.query(`SELECT 1 FROM identity.token_signing_key`));
  const e3 = await errOf(svcRaw.query(`INSERT INTO identity.token_signing_key(kid, public_key, activated_at) VALUES ('h02-evil-key', $1, now())`, [rawPublicKey(K3)]));
  const e4 = await errOf(svcRaw.query(`SELECT 1 FROM identity.service_token`));
  check(denied(e1) && denied(e2) && denied(e3) && denied(e4), "H02-G-10 H02 服務帳號不能讀寫鑰匙表與權杖表，也不能自行登錄公鑰", [e1, e2, e3, e4].map(codeOf).join(","));
  const v1 = await errOf(verifier.query(`SELECT 1 FROM identity.token_signing_key`));
  const v2 = await errOf(verifier.query(`SELECT * FROM identity.service_token_issue('x','x',1,'publish','home','{}','h02-ci-key2','x')`));
  const v3 = await errOf(verifier.query(`SELECT * FROM identity.session_validate('x')`));
  const v4 = await errOf(verifier.query(`SELECT 1 FROM identity.audit`));
  check(denied(v1) && denied(v2) && denied(v3) && denied(v4), "H02-G-10 入口程序（讀鑰角色）只能呼叫公鑰讀取函式，其他函式與表一律拒絕", [v1, v2, v3, v4].map(codeOf).join(","));
  const a1 = await errOf(appRaw.query(`SELECT * FROM identity.token_public_keys()`));
  const a2 = await errOf(appRaw.query(`SELECT * FROM identity.service_token_issue('x','x',1,'publish','home','{}','h02-ci-key2','x')`));
  check(denied(a1) && denied(a2), "H02-G-10 一般後台（yy_app）不能簽發權杖，也不能讀公鑰", [a1, a2].map(codeOf).join(","));
  const k1 = await errOf(owner.query(`UPDATE identity.token_signing_key SET public_key=$1 WHERE kid='h02-ci-key2'`, [rawPublicKey(K3)]));
  const k2 = await errOf(owner.query(`UPDATE identity.token_signing_key SET revoked_at=NULL WHERE kid='h02-ci-key1'`));
  const k3 = await errOf(owner.query(`DELETE FROM identity.token_signing_key WHERE kid='h02-ci-key1'`));
  const k4 = await errOf(owner.query(`TRUNCATE identity.token_signing_key CASCADE`));
  const k5 = await errOf(owner.query(`INSERT INTO identity.token_signing_key(kid, public_key, activated_at, revoked_at) VALUES ('h02-ci-key3', $1, now(), now())`, [rawPublicKey(K3)]));
  check([k1, k2, k3, k4, k5].every((e) => e !== null), "H02-G-11 鑰匙列不可改公鑰、不可撤回撤銷、不可刪除／TRUNCATE、不可登錄已撤銷的鑰匙", [k1, k2, k3, k4, k5].map(codeOf).join(","));
  const t1 = await errOf(owner.query(`UPDATE identity.service_token SET req=repeat('0',64)`));
  const t2 = await errOf(owner.query(`DELETE FROM identity.service_token`));
  const t3 = await errOf(owner.query(`TRUNCATE identity.service_token`));
  const unused = await ceremony(bP, au[P], "content.hero.publish", "home", PUB);
  const t4 = await errOf(owner.query(`INSERT INTO identity.service_token(jti,kid,staff_id,session_hash,grant_id,aud,op,env,target,req,issued_at,expires_at)
    SELECT repeat('e',32),'h02-ci-key2',$2,g.session_hash,g.id,'media-publish-service','publish','ci','home',repeat('0',64),now() AT TIME ZONE 'UTC',(now() AT TIME ZONE 'UTC') + interval '60 seconds'
      FROM identity.step_up_grant g WHERE g.id=$1`, [unused, P]));
  check([t1, t2, t3].every((e) => e !== null) && t4?.code === "23514" && (await grantRow(unused)).consumed_at === null,
    "H02-G-11 權杖紀錄只能新增；連擁有者也不能偽造一筆沒有已消耗授權單支撐的權杖紀錄", [t1, t2, t3, t4].map(codeOf).join(","));
}

// ── 6. 請求摘要：TypeScript 與資料庫為同一函式 ─────────────────────────────────────
{
  const cases: [string, string, Record<string, string>][] = [
    ["publish", "home", PUB], ["takedown", "home", { reason: "法務要求下架：A=1\nB:2" }], ["rollback", "home-b", {}], ["publish", "é", { z: "", a: "ü€😀" }],
  ];
  let same = 0;
  for (const [op, target, p] of cases) {
    const db = (await owner.query(`SELECT identity.service_request_digest_v1($1,$2,$3::jsonb) d`, [op, target, JSON.stringify(p)])).rows[0].d;
    if (db === serviceRequestDigest(op, target, p)) same++;
  }
  check(same === cases.length, "H02-G-12 請求摘要 v1：資料庫與 TypeScript 對中文、換行、等號、emoji、空值、空參數完全一致", `${same}/${cases.length}`);
}

// ── 7. B-F07 稽核去敏 ───────────────────────────────────────────────────────────
{
  const a1 = await errOf(owner.query(`INSERT INTO identity.audit(actor,action,outcome,detail) VALUES ('system:test','x.y','allow','{"token":"abc"}')`));
  const a2 = await errOf(owner.query(`INSERT INTO identity.audit(actor,action,outcome,detail) VALUES ('system:test','x.y','allow',$1)`, [JSON.stringify({ reason: sha256hex("x") })]));
  const a3 = await errOf(owner.query(`INSERT INTO identity.audit(actor,action,outcome,detail) VALUES ('system:test','x.y','allow',$1)`, [JSON.stringify({ reason: tokens[0] })]));
  const a4 = await errOf(owner.query(`INSERT INTO identity.audit(actor,action,outcome,detail) VALUES ('system:test','x.y','allow','{"reason":{"nested":"x"}}')`));
  const a5 = await errOf(owner.query(`INSERT INTO identity.audit(actor,action,target,outcome) VALUES ('system:test','x.y',$1,'allow')`, [sha256hex("y")]));
  check([a1, a2, a3, a4, a5].every((e) => e?.code === "23514"),
    "H02-G-13 稽核守門：未列入白名單的欄位、雜湊、token 形狀的值、巢狀物件、雜湊當目標，連擁有者寫入都被拒", [a1, a2, a3, a4, a5].map(codeOf).join(","));
  await owner.query(`SELECT identity.audit_write('system:test', 'x.y', $1, 'deny', '{"reason":"probe"}')`, [tokens[0]]);
  await owner.query(`SELECT identity.audit_write('system:test', 'x.z', $1, 'deny', '{"reason":"probe"}')`, [firstToken.slice(0, 100)]);
  const t = (await owner.query(`SELECT target FROM identity.audit WHERE actor='system:test' ORDER BY id`)).rows.map((r: { target: string }) => r.target);
  check(t.length === 2 && t.every((x: string) => x === "redacted"), "H02-G-13 呼叫端帶入的 token 形狀目標一律存成 redacted", t.join(","));
  const iss = await lastAudit("service_token.issue");
  check(iss.outcome === "allow" || iss.detail.reason === "signing_key_unavailable", "H02-G-13 簽發稽核只記 jti／kid／aud／op／授權單 id");
  const dump = (await owner.query(`SELECT string_agg(actor || ' ' || coalesce(target,'') || ' ' || detail::text, E'\\n') t FROM identity.audit`)).rows[0].t as string;
  const parts = tokens.filter(Boolean).flatMap((x) => (x.includes(".") ? x.split(".") : [x]));
  const leaked = parts.filter((x) => x.length >= 20 && (dump.includes(x) || dump.includes(sha256hex(x))));
  check(leaked.length === 0 && !/[0-9a-f]{40}/.test(dump),
    "H02-G-13 全部稽核不含 session／CSRF／邀請 token、服務權杖的任何片段及其雜湊（無 40 位以上十六進位字串）", `${parts.length} 個片段`);
}
} catch (e) {
  check(false, "H02-G99 未預期例外（後續項目未執行）", codeOf(e) + "\n" + (e as Error)?.stack);
}
server.close();
const failed = h.print();
await h.end();
process.exit(failed ? 1 : 0);
