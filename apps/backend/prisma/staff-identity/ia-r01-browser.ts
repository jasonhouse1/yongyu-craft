// WO-H02-HERO-INTEGRATION-01 · E（裁定 7773703488）：IA-R01 雙 hostname 真瀏覽器驗收。
//
// 只在 CI 拋棄式 PostgreSQL 執行：H02_DATABASE_URL=… node --import tsx apps/backend/prisma/staff-identity/ia-r01-browser.ts
// 真實成分：Chromium（Playwright）＋CDP 虛擬驗證器（ctap2、internal、UV）；兩個 HTTPS hostname（同一 site yongyu.test）：
//   H02    https://id.yongyu.test:<p1>     —— H02 正式 router（session／CSRF／確認頁）
//   後台   https://admin.yongyu.test:<p2>  —— 業務後台替身（只能「連結」到 H02 確認頁）
// 憑證：本程序以 openssl 臨時產生自簽憑證，Chromium 以 --ignore-certificate-errors-spki-list 只信任這把公鑰
// （安全情境完整、WebAuthn 可用；不是全域忽略憑證錯誤）。DNS 以 --host-resolver-rules 映射到 127.0.0.1，不改系統設定。
// 擁有者連線只做離線開帳（員工、角色、一次性註冊碼）；passkey 註冊、登入、提出、確認、授權單全部在瀏覽器內完成。
import express from "express";
import { execFileSync } from "node:child_process";
import { createHash, X509Certificate } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:https";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { harness } from "./h02-ci-lib.mjs";
import { PgIdentityPasskeyStore } from "../../src/modules/staff-identity/pg-store";
import { StaffPasskeyService, newEnrollmentToken } from "../../src/modules/staff-identity/passkey.service";
import { PgIdentitySessionStore, StaffSessionService } from "../../src/modules/staff-identity/session.service";
import { PgIdentityAccessStore, StaffAccessService } from "../../src/modules/staff-identity/access.service";
import { PgIdentityStepUpStore, StaffStepUpService } from "../../src/modules/staff-identity/step-up.service";
import { createStaffIdentityRouter } from "../../src/modules/staff-identity/staff-identity.router";

const here = dirname(fileURLToPath(import.meta.url));
// playwright 只裝在前端工作區（@playwright/test，不為後端新增依賴）；型別也取自同一份（type-only，執行期不載入）
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const { chromium } = createRequire(join(here, "../../../frontend/package.json"))("@playwright/test") as { chromium: any };
type Ck = { name: string; domain: string; path: string; httpOnly: boolean; secure: boolean; sameSite: string };
type Fr = { url(): string; evaluate<T>(f: () => T): Promise<T> };
const EVID = process.env.IA_R01_EVIDENCE_DIR ?? join(here, "../../../../artifacts/ia-r01");
mkdirSync(EVID, { recursive: true });

const h = harness("IA-R01-");
const { check } = h;
const { owner } = await h.setup();
const svcPool = h.pool("yy_identity_svc", 8);

// ── 自簽憑證（SAN 兩個 hostname）＋ SPKI 指紋 ───────────────────────────────────────────
const certDir = mkdtempSync(join(tmpdir(), "ia-r01-"));
execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "1",
  "-subj", "/CN=yongyu.test", "-addext", "subjectAltName=DNS:id.yongyu.test,DNS:admin.yongyu.test",
  "-keyout", join(certDir, "k.pem"), "-out", join(certDir, "c.pem")], { stdio: "ignore" });
const tls = { key: readFileSync(join(certDir, "k.pem")), cert: readFileSync(join(certDir, "c.pem")) };
const spki = createHash("sha256").update(new X509Certificate(tls.cert).publicKey.export({ type: "spki", format: "der" })).digest("base64");

// ── 兩個 HTTPS 伺服器 ─────────────────────────────────────────────────────────────
const idApp = express(), adminApp = express();
const idSrv = createServer(tls, idApp).listen(0, "127.0.0.1"), adminSrv = createServer(tls, adminApp).listen(0, "127.0.0.1");
await Promise.all([idSrv, adminSrv].map((s) => new Promise((r) => s.once("listening", r))));
const ID = `https://id.yongyu.test:${(idSrv.address() as AddressInfo).port}`;
const ADMIN = `https://admin.yongyu.test:${(adminSrv.address() as AddressInfo).port}`;
const CFG = { rpId: "id.yongyu.test", rpName: "永裕工藝 H02（IA-R01）", origins: [ID] };
/** 伺服器端紀錄：每個打到 H02 的請求的 Origin 與結果（跨 host 請求即使瀏覽器擋下回應，也看得到伺服器怎麼判） */
const idLog: { method: string; path: string; origin: string; status: number }[] = [];
idApp.use((req, res, next) => {
  res.on("finish", () => idLog.push({ method: req.method, path: req.originalUrl.split("?")[0], origin: String(req.get("origin") ?? ""), status: res.statusCode }));
  next();
});
idApp.use("/staff-auth", createStaffIdentityRouter({
  passkeys: new StaffPasskeyService(CFG, new PgIdentityPasskeyStore(svcPool)),
  sessions: new StaffSessionService(new PgIdentitySessionStore(svcPool)),
  access: new StaffAccessService(new PgIdentityAccessStore(svcPool)),
  stepUp: new StaffStepUpService(CFG, new PgIdentityStepUpStore(svcPool)),
  origins: CFG.origins,
  businessOrigins: [ADMIN],
  limits: { windowMs: 60_000, max: 100_000, authMax: 100_000 },
}));
// 只用於「開帳」頁：H02 同源的空白頁，讓瀏覽器在 H02 origin 內執行 WebAuthn（正式環境由 H02 自己的登入頁擔任）
idApp.get("/blank", (_req, res) => res.type("html").send("<!doctype html><title>H02</title><p>H02</p>"));
const confirmUrl = `${ID}/staff-auth/confirm?action=content.hero.publish&target=home.hero&p.version=v42&p.lock=7&p.generation=3&p.approval=apr42&return=/staff-auth/blank`;
adminApp.get("/admin", (_req, res) => res.type("html").send(`<!doctype html><meta charset="utf-8"><title>後台</title>
<h1>業務後台（替身）</h1><a id="go" href="${confirmUrl}">到 H02 確認發布</a>
<iframe id="frame" src="${ID}/staff-auth/confirm?intent=x" width="400" height="200"></iframe>`));

// ── 合成員工（離線開帳）────────────────────────────────────────────────────────────
const S = (c: string) => `stf_${c.repeat(16)}`;
const [A, V, P] = ["a", "v", "p"].map(S);
for (const id of [A, V, P]) await owner.query(`INSERT INTO identity.staff(id,display_name,created_by) VALUES ($1,$2,'bootstrap:offline')`, [id, `IA-R01 ${id.slice(4, 5)}`]);
let n = 0;
const role = (s: string, r: string, by: string, ap: string | null) => owner.query(
  `INSERT INTO identity.staff_role(id,staff_id,role_key,granted_by,approved_by) VALUES ($1,$2,$3,$4,$5)`, [`grt_r1${String(++n).padStart(14, "0")}`, s, r, by, ap]);
await role(A, "identity_admin", "bootstrap:offline", null);
await role(V, "identity_approver", "bootstrap:offline", null);
await role(P, "content_publisher", `user:${A}`, `user:${V}`);
const enr = newEnrollmentToken();
await owner.query(`INSERT INTO identity.staff_enrollment(id,staff_id,token_hash,issued_by,expires_at) VALUES ('enr_r1000000000000001',$1,$2,'bootstrap:offline',(now() AT TIME ZONE 'UTC') + interval '1 hour')`, [P, enr.tokenHash]);
const count = async (t: string) => (await owner.query(`SELECT count(*)::int n FROM identity.${t}`)).rows[0].n as number;

const browser = await chromium.launch({ args: [
  `--host-resolver-rules=MAP id.yongyu.test 127.0.0.1, MAP admin.yongyu.test 127.0.0.1`,
  `--ignore-certificate-errors-spki-list=${spki}`,
] });
try {
  const ctx = await browser.newContext({ locale: "zh-TW" });
  // tsx（esbuild keepNames）會在傳給 page.evaluate 的函式裡插入 __name(…)；瀏覽器端補一個無作用的同名函式。
  // 以 CDP 注入（不受頁面 CSP 影響），不改變任何頁面行為。
  await ctx.addInitScript({ content: "globalThis.__name = function (f) { return f; };" });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", { options: {
    protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });

  // R01-01 在 H02 origin 內用瀏覽器 WebAuthn 註冊 passkey、登入
  await page.goto(`${ID}/blank`);
  const reg: { reg: number; login: number; cookieSeen: string } = await page.evaluate(async (token: string) => {
    const b64 = (s: string) => { s = s.replace(/-/g, "+").replace(/_/g, "/"); while (s.length % 4) s += "="; return Uint8Array.from(atob(s), (c) => c.charCodeAt(0)).buffer; };
    const u64 = (b: ArrayBuffer) => { let s = ""; new Uint8Array(b).forEach((x) => (s += String.fromCharCode(x))); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
    const post = (p: string, body?: unknown, csrf?: string) => fetch(`/staff-auth${p}`, { method: "POST", credentials: "same-origin",
      headers: { "content-type": "application/json", ...(csrf ? { "X-YY-Staff-CSRF": csrf } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const o = await (await post("/register/begin", { enrollmentToken: token })).json();
    const c = (await navigator.credentials.create({ publicKey: { challenge: b64(o.challenge), rp: o.rp,
      user: { id: b64(o.user.id), name: o.user.name, displayName: o.user.displayName }, pubKeyCredParams: o.pubKeyCredParams,
      timeout: o.timeout, attestation: "none", authenticatorSelection: o.authenticatorSelection } })) as PublicKeyCredential;
    const a = c.response as AuthenticatorAttestationResponse;
    const fin = await post("/register/finish", { enrollmentToken: token, response: { id: c.id, rawId: u64(c.rawId), type: c.type, clientExtensionResults: {},
      response: { clientDataJSON: u64(a.clientDataJSON), attestationObject: u64(a.attestationObject), transports: a.getTransports() } } });
    const lo = await (await post("/login/begin")).json();
    const g = (await navigator.credentials.get({ publicKey: { challenge: b64(lo.challenge), rpId: lo.rpId, timeout: lo.timeout,
      userVerification: "required", allowCredentials: (lo.allowCredentials ?? []).map((x: { id: string }) => ({ type: "public-key", id: b64(x.id) })) } })) as PublicKeyCredential;
    const ga = g.response as AuthenticatorAssertionResponse;
    const lf = await post("/login/finish", { id: g.id, rawId: u64(g.rawId), type: g.type, clientExtensionResults: {},
      response: { clientDataJSON: u64(ga.clientDataJSON), authenticatorData: u64(ga.authenticatorData), signature: u64(ga.signature),
        userHandle: ga.userHandle ? u64(ga.userHandle) : undefined } });
    return { reg: fin.status, login: lf.status, cookieSeen: document.cookie };
  }, enr.token);
  const cookies: Ck[] = await ctx.cookies();
  const sess = cookies.find((c) => c.name === "__Host-yy_staff_session");
  const csrfC = cookies.find((c) => c.name === "__Host-yy_staff_csrf");
  check(reg.reg === 204 && reg.login === 200 && !!sess && sess.domain === "id.yongyu.test" && sess.httpOnly && sess.secure && sess.sameSite === "Strict"
      && sess.path === "/" && !!csrfC && !csrfC.httpOnly && csrfC.secure && !reg.cookieSeen.includes("yy_staff_session") && reg.cookieSeen.includes("__Host-yy_staff_csrf"),
    "R01-01 真瀏覽器＋虛擬驗證器：H02 origin 內 passkey 註冊與登入；session 為 __Host-（host-only id.yongyu.test、HttpOnly、Secure、SameSite=Strict、Path=/），腳本讀不到；CSRF cookie 只有 H02 同源可讀",
    JSON.stringify({ reg, sess, csrfC }));
  await page.screenshot({ path: join(EVID, "01-h02-login.png") });

  // R01-02 後台 hostname：瀏覽器不把 H02 cookie 給後台、後台腳本讀不到
  await page.goto(`${ADMIN}/admin`);
  const adminCookies: Ck[] = await ctx.cookies(ADMIN);
  const adminDoc = await page.evaluate(() => document.cookie);
  check(adminCookies.every((c) => !c.name.startsWith("__Host-yy_staff")) && !adminDoc.includes("yy_staff"),
    "R01-02 後台 hostname（同 site 不同 host）：瀏覽器 cookie 罐與後台 document.cookie 都沒有 H02 session／CSRF", JSON.stringify({ adminCookies, adminDoc }));

  // R01-03 iframe：後台把 H02 確認頁框進來 → 瀏覽器拒絕呈現（frame-ancestors 'none'／X-Frame-Options DENY）
  await page.waitForTimeout(800);
  const fr: Fr | undefined = page.frames().find((f: Fr) => f !== page.mainFrame());
  const framed = fr ? await fr.evaluate(() => !!document.getElementById("intent")).catch(() => false) : false;
  check(!!fr && !framed, "R01-03 後台以 iframe 嵌入 H02 確認頁 → 瀏覽器阻擋（框內沒有確認頁內容）", JSON.stringify({ frameUrl: fr?.url(), framed }));
  await page.screenshot({ path: join(EVID, "03-admin-iframe-blocked.png") });

  // R01-04 跨 host 寫入：後台頁表單 POST 到 H02（瀏覽器自動帶 cookie）→ 伺服器以 Origin 拒絕，沒有建立任何確認單
  const intents0 = await count("op_intent");
  // 真 CSRF 向量：後台頁上的表單直接 POST 到 H02（text/plain，免預檢；瀏覽器會帶同 site 的 cookie 與 Origin: admin）
  const nav = page.waitForURL(/id\.yongyu\.test/, { timeout: 10_000 }).then(() => "navigated", () => "no-nav");
  await page.evaluate((id: string) => {
    const f = document.createElement("form");
    f.method = "POST"; f.enctype = "text/plain"; f.action = `${id}/staff-auth/step-up/intents`;
    const i = document.createElement("input");
    i.name = '{"action":"content.hero.publish","target":"home.hero","params":{},"x":"'; i.value = '"}';
    f.appendChild(i); document.body.appendChild(f); f.submit();
  }, ID);
  const xr: string = await nav;
  await page.waitForTimeout(300);
  const xlog = idLog.filter((l) => l.path === "/staff-auth/step-up/intents" && l.origin === ADMIN);
  check(xlog.length >= 1 && xlog.every((l) => l.status === 403) && (await count("op_intent")) === intents0,
    "R01-04 後台頁跨 host 表單 POST（text/plain、同 site 帶 cookie，SameSite 擋不住）→ H02 依 Origin 403，確認單數不變", JSON.stringify({ xr, xlog }));

  // R01-05 CSRF：H02 同源但不帶／帶錯 X-YY-Staff-CSRF → 403；確認單數不變
  await page.goto(`${ID}/blank`);
  const cs: number[] = await page.evaluate(async () => {
    const send = (h: Record<string, string>) => fetch("/staff-auth/step-up/intents", { method: "POST", credentials: "same-origin",
      headers: { "content-type": "application/json", ...h }, body: JSON.stringify({ action: "content.hero.publish", target: "home.hero", params: {} }) }).then((r) => r.status);
    return [await send({}), await send({ "X-YY-Staff-CSRF": "A".repeat(43) })];
  });
  check(cs.every((s) => s === 403) && (await count("op_intent")) === intents0, "R01-05 H02 同源缺 CSRF 標頭／錯誤 CSRF → 403，確認單數不變", JSON.stringify(cs));

  // R01-06 可信確認頁：後台只能「連結」；在 H02 確認頁按「建立確認單」→ 顯示的是資料庫回讀的內容 → passkey 確認 → 授權單
  await page.goto(`${ADMIN}/admin`);
  const confirmResp = page.waitForResponse((r: { url(): string }) => /id\.yongyu\.test.*\/staff-auth\/confirm\?/.test(r.url()));
  await page.click("#go");
  await page.waitForURL(/id\.yongyu\.test.*\/confirm\?/);
  // 瀏覽器實際收到的確認頁回應標頭（不是 Node 端另發的請求）
  const hdr: Record<string, string> = await (await confirmResp).allHeaders();
  await page.click("#propose");
  await page.waitForSelector("#intent:not([hidden])");
  const shown: (string | null)[] = await page.$$eval("#intent-list dd", (d: Element[]) => d.map((x) => x.textContent));
  await page.screenshot({ path: join(EVID, "06a-confirm-page.png") });
  const grants0 = await count("step_up_grant");
  await page.click("#confirm");
  await page.waitForURL(/\/staff-auth\/blank#grant=/, { timeout: 15_000 });
  const grantId = decodeURIComponent(new URL(page.url()).hash.replace("#grant=", ""));
  const g = (await owner.query(`SELECT g.id, c.staff_id FROM identity.step_up_grant g JOIN identity.staff_credential c ON c.id = g.credential_id WHERE g.id::text = $1`, [grantId])).rows[0];
  const intent = (await owner.query(`SELECT action, target, params FROM identity.op_intent ORDER BY created_at DESC LIMIT 1`)).rows[0];
  check(shown.includes("content.hero.publish") && shown.includes("v42") && shown.includes("apr42") && g?.staff_id === P && (await count("step_up_grant")) === grants0 + 1
      && intent.action === "content.hero.publish" && intent.params.version === "v42"
      && /frame-ancestors 'none'/.test(hdr["content-security-policy"] ?? "") && hdr["x-frame-options"] === "DENY" && hdr["cross-origin-opener-policy"] === "same-origin",
    "R01-06 可信確認頁：後台連結 → H02 確認頁（CSP frame-ancestors 'none'、XFO DENY、COOP）→ 建立確認單 → 顯示資料庫回讀內容 → 瀏覽器 passkey 確認 → 授權單綁此員工 passkey，只交回 H02 同源路徑",
    JSON.stringify({ shown, grantId, g, hdr: { csp: hdr["content-security-policy"], xfo: hdr["x-frame-options"] } }));
  await page.screenshot({ path: join(EVID, "06b-confirmed.png") });

  // R01-07 return 參數不能把授權單帶到別的 host（//admin.yongyu.test 或絕對網址被拒，留在確認頁）
  await page.goto(confirmUrl.replace("return=/staff-auth/blank", `return=//admin.yongyu.test/steal`));
  await page.click("#propose");
  await page.waitForSelector("#intent:not([hidden])");
  await page.click("#confirm");
  await page.waitForFunction(() => /已確認|沒有完成/.test(document.getElementById("status")?.textContent ?? ""), null, { timeout: 15_000 });
  const st: string | null = await page.textContent("#status");
  check(page.url().startsWith(`${ID}/staff-auth/confirm`) && /已確認/.test(st ?? ""), "R01-07 惡意 return（//其他 host）→ 授權單不外送，頁面留在 H02 確認頁", JSON.stringify({ url: page.url(), st }));

  // R01-08 虛擬驗證器確實被使用（每次登入／確認都有簽章計數遞增）
  const creds: { credentials: { rpId: string; signCount: number }[] } = await cdp.send("WebAuthn.getCredentials", { authenticatorId });
  check(creds.credentials.length === 1 && creds.credentials[0].signCount >= 3 && creds.credentials[0].rpId === "id.yongyu.test",
    "R01-08 虛擬驗證器：恰 1 把 resident passkey（rpId id.yongyu.test），簽章計數 ≥3（登入＋兩次確認）", JSON.stringify(creds.credentials.map((c: { rpId: string; signCount: number }) => ({ rpId: c.rpId, signCount: c.signCount }))));
  writeFileSync(join(EVID, "server-log.json"), JSON.stringify(idLog, null, 1));
} catch (e) {
  check(false, "R01-99 未預期例外", (e as Error).stack);
} finally {
  await browser.close();
  idSrv.close();
  adminSrv.close();
}
const fail = h.print();
await h.end();
process.exit(fail ? 1 : 0);
