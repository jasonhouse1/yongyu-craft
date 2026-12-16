// WO-H02-HERO-INTEGRATION-01 · I-D：入口程式跨行程端對端驗收（真 PostgreSQL，同叢集拋棄式資料庫 yy_e2e）。
// 用法（CI，在 id-int-pg-acceptance.mjs 之後，角色與密碼已由它建立）：
//   ICI_DATABASE_URL=postgresql://icci_admin:…@localhost:5432/yy_icci npx tsx prisma/site-media/entry-e2e-pg.ts
// 真實成分：H02 StaffServiceTokenService 以 Ed25519 私鑰簽出 JWS（簽發走 yy_identity_svc 登入、消耗授權單）；
// 核定章以另一把 Ed25519 簽；素材是私有庫目錄裡的真檔案；發布行程與撤下行程是兩個獨立 OS 行程，各用自己的 NOINHERIT 登入；
// 權杖公鑰由 keyread 登入（yy_identity_keyread 成員）讀。
// D 段（裁定 7773703488）：所有授權單都由真 HTTP（H02 正式 router）＋真 WebAuthn 斷言（SoftAuthenticator，ES256）儀式產生，
// 不再由擁有者插入 session／grant；公開讀取以 Prisma（PrismaSiteMediaStore，yy_app 登入）驗證入口寫入結果。
import { spawn } from "node:child_process";
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import express from "express";
import type { AddressInfo } from "node:net";
import { PgIdentityServiceTokenStore, rawPublicKey, StaffServiceTokenService } from "../../src/modules/staff-identity/service-token";
import { PgIdentityPasskeyStore } from "../../src/modules/staff-identity/pg-store";
import { StaffPasskeyService, newEnrollmentToken } from "../../src/modules/staff-identity/passkey.service";
import { PgIdentitySessionStore, StaffSessionService } from "../../src/modules/staff-identity/session.service";
import { PgIdentityAccessStore, StaffAccessService } from "../../src/modules/staff-identity/access.service";
import { PgIdentityStepUpStore, StaffStepUpService } from "../../src/modules/staff-identity/step-up.service";
import { createStaffIdentityRouter } from "../../src/modules/staff-identity/staff-identity.router";
import { SoftAuthenticator } from "../../src/modules/staff-identity/testing/soft-authenticator";
import { approvalMessage } from "../../src/modules/site-media/hero-approval";
import { heroContentHash } from "../../src/modules/site-media/hero-slot.contract";

const here = dirname(fileURLToPath(import.meta.url));
const backend = join(here, "../..");
const idDir = join(here, "../staff-identity");
const BASE = process.env.ICI_DATABASE_URL ?? "";
{
  let u: URL;
  try { u = new URL(BASE); } catch { console.error("ICI_DATABASE_URL 未設定"); process.exit(2); }
  if (!["localhost", "127.0.0.1"].includes(u.hostname) || u.pathname !== "/yy_icci") { console.error("安全閥：只接受 localhost 的 yy_icci"); process.exit(2); }
}
const DB = "yy_e2e";
const at = (role: string | null, pw?: string) => {
  const u = new URL(BASE);
  u.pathname = `/${DB}`;
  if (role) { u.username = role; u.password = pw ?? ""; }
  return u.toString();
};
const PW: Record<string, string> = { yy_identity_svc: "icci-svc-throwaway", yy_app: "icci-app-throwaway",
  yy_media_entry_publish: "icci-pub-throwaway", yy_media_entry_takedown: "icci-td-throwaway", yy_e2e_keyread: "e2e-keyread-throwaway" };
const urlAs = (r: string) => at(r, PW[r]);
const results: [string, string][] = [];
const check = (ok: boolean, name: string, detail?: unknown) => results.push([ok ? "PASS" : "FAIL", name + (!ok && detail !== undefined ? `：${JSON.stringify(detail)}` : "")]);
const sql = (dir: string, f: string) => readFileSync(join(dir, f), "utf8");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const clients: pg.Client[] = [];
const connect = async (url: string) => { const c = new pg.Client({ connectionString: url }); await c.connect(); clients.push(c); return c; };

// ── 0. 拋棄式資料庫＋兩條鏈＋j＋r7 ─────────────────────────────────────────
const maint = await connect(BASE);
await maint.query(`DROP DATABASE IF EXISTS ${DB}`);
await maint.query(`CREATE DATABASE ${DB}`);
if (!(await maint.query(`SELECT 1 FROM pg_roles WHERE rolname='yy_e2e_keyread'`)).rowCount) {
  await maint.query(`CREATE ROLE yy_e2e_keyread LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD '${PW.yy_e2e_keyread}'`);
}
const root = await connect(at(null));
await root.query(`SET TimeZone = 'UTC'`);
try {
  await root.query(`CREATE SCHEMA identity AUTHORIZATION yy_identity_owner; REVOKE ALL ON SCHEMA identity FROM PUBLIC;
    GRANT USAGE ON SCHEMA public TO yy_app; GRANT CREATE, USAGE ON SCHEMA public TO yy_owner; GRANT CREATE ON SCHEMA public TO yy_media_publisher;`);
  const a = await connect(at(null));
  await a.query(`SET TimeZone = 'UTC'; SET ROLE yy_identity_owner`);
  await a.query(`SELECT set_config('identity.deployment_env', 'ci', false)`);
  for (const f of ["h02-b.sql", "h02-c.sql", "h02-d.sql", "h02-e.sql", "h02-f.sql", "h02-g.sql", "h02-i.sql", "h02-k.sql", "h02-l.sql"]) await a.query(sql(idDir, f));
  const b = await connect(at(null));
  await b.query(`SET TimeZone = 'UTC'; SET ROLE yy_owner`);
  for (const f of ["r4.sql", "r5.sql", "r6.sql"]) await b.query(sql(here, f));
  await a.query(sql(idDir, "h02-j.sql"));
  await b.query(sql(here, "r7-h02.sql"));
  await root.query(`REVOKE CREATE ON SCHEMA public FROM yy_media_publisher`);
  await root.query(`GRANT yy_identity_keyread TO yy_e2e_keyread`);
  await root.query(`ALTER DATABASE ${DB} SET identity.deployment_env = 'ci'`);
  await root.query(`INSERT INTO "site_media_settings" (id, environment) VALUES (true, 'ci') ON CONFLICT DO NOTHING`);
  check(true, "E2E-00 拋棄式 yy_e2e：H02 鏈＋Hero 鏈＋h02-j＋r7 安裝；keyread 登入 yy_e2e_keyread（NOINHERIT，yy_identity_keyread 成員）");
} catch (e) {
  check(false, "E2E-00 安裝", (e as Error).message);
  for (const [s, n] of results) console.log(`${s} ${n}`);
  process.exit(1);
}

// ── 合成資料 ───────────────────────────────────────────────────────────
const idOwner = await connect(at(null));
await idOwner.query(`SET TimeZone = 'UTC'; SET ROLE yy_identity_owner`);
const heroOwner = await connect(at(null));
await heroOwner.query(`SET TimeZone = 'UTC'; SET ROLE yy_owner`);
const app = await connect(urlAs("yy_app"));
const A = "stf_AAAAAAAAAAAAAAAA", V = "stf_VVVVVVVVVVVVVVVV", P = "stf_PPPPPPPPPPPPPPPP", D = "stf_DDDDDDDDDDDDDDDD";
const h = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");

// ── D：真 HTTP＋真 WebAuthn（H02 正式 router，服務只用 yy_identity_svc 登入）──────────────
// 擁有者連線只做「離線開帳」：建員工、核定角色、發一次性註冊碼、登錄簽發公鑰（與 H02-G 相同的 bootstrap:offline）。
// passkey 註冊、登入、確認頁、step-up 儀式、授權單、服務權杖全部走 HTTP；不再由擁有者插入 session／grant。
const ORIGIN = "https://admin.yongyu.test";
const CFG = { rpId: "admin.yongyu.test", rpName: "永裕工藝後台（E2E）", origins: [ORIGIN] };
const svcPool = new pg.Pool({ connectionString: urlAs("yy_identity_svc"), max: 6 });
const h02Key = generateKeyPairSync("ed25519");
const KID = "h02-e2e-key1";
const idDeps = {
  passkeys: new StaffPasskeyService(CFG, new PgIdentityPasskeyStore(svcPool)),
  sessions: new StaffSessionService(new PgIdentitySessionStore(svcPool)),
  access: new StaffAccessService(new PgIdentityAccessStore(svcPool)),
  stepUp: new StaffStepUpService(CFG, new PgIdentityStepUpStore(svcPool)),
  origins: CFG.origins,
  limits: { windowMs: 60_000, max: 100_000, authMax: 100_000 },
  tokens: new StaffServiceTokenService(new PgIdentityServiceTokenStore(svcPool), { kid: KID, privateKey: h02Key.privateKey }),
};
const web = express();
web.use("/staff-auth", createStaffIdentityRouter(idDeps));
const server = web.listen(0, "127.0.0.1");
await new Promise((x) => server.once("listening", x));
const ROOT = `http://127.0.0.1:${(server.address() as AddressInfo).port}/staff-auth`;
class Browser {
  cookies = new Map<string, string>();
  csrf = "";
  async req(method: string, path: string, body?: unknown) {
    const headers: Record<string, string> = { "content-type": "application/json", "sec-fetch-site": "same-origin", origin: ORIGIN };
    if (this.csrf) headers["x-yy-staff-csrf"] = this.csrf;
    if (this.cookies.size) headers.cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
    const res = await fetch(ROOT + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    for (const sc of res.headers.getSetCookie()) {
      const [kv, ...attrs] = sc.split(";");
      const name = kv.slice(0, kv.indexOf("=")), val = kv.slice(kv.indexOf("=") + 1);
      if (!val || attrs.some((a) => /^\s*max-age=0\b/i.test(a) || /^\s*expires=Thu, 01 Jan 1970/i.test(a))) this.cookies.delete(name);
      else this.cookies.set(name, val);
    }
    return res;
  }
}
const au: Record<string, SoftAuthenticator> = {};
const httpLog: { ok: boolean; step: string }[] = [];
let nEnr = 0;
await idOwner.query(`INSERT INTO identity.staff(id,display_name,created_by) VALUES ($1,'E2E A','bootstrap:offline'),($2,'E2E V','bootstrap:offline'),($3,'E2E P','bootstrap:offline'),($4,'E2E D','bootstrap:offline')`, [A, V, P, D]);
for (const id of [P, D]) {
  au[id] = new SoftAuthenticator(-7, ORIGIN);
  const t = newEnrollmentToken();
  await idOwner.query(`INSERT INTO identity.staff_enrollment(id,staff_id,token_hash,issued_by,expires_at) VALUES ($1,$2,$3,'bootstrap:offline',(now() AT TIME ZONE 'UTC') + interval '1 hour')`,
    [`enr_e2${String(++nEnr).padStart(14, "0")}`, id, t.tokenHash]);
  const b = new Browser();
  const begin = await b.req("POST", "/register/begin", { enrollmentToken: t.token });
  const fin = await b.req("POST", "/register/finish", { enrollmentToken: t.token, response: au[id].register(await begin.json()) });
  httpLog.push({ ok: begin.status === 200 && fin.status === 204, step: `register ${id}` });
}
for (const [id, s, r, by, ap] of [["grt_e2AAAAAAAAAAAAAA", A, "identity_admin", "bootstrap:offline", null], ["grt_e2VVVVVVVVVVVVVV", V, "identity_approver", "bootstrap:offline", null],
  ["grt_e2PPPPPPPPPPPPPP", P, "content_publisher", `user:${A}`, `user:${V}`], ["grt_e2DDDDDDDDDDDDDD", D, "content_takedown", `user:${A}`, `user:${V}`]]) {
  await idOwner.query(`INSERT INTO identity.staff_role(id,staff_id,role_key,granted_by,approved_by) VALUES ($1,$2,$3,$4,$5)`, [id, s, r, by, ap]);
}
async function login(id: string) {
  const b = new Browser();
  const opts = await (await b.req("POST", "/login/begin")).json();
  const r = await b.req("POST", "/login/finish", au[id].login(opts));
  httpLog.push({ ok: r.status === 200, step: `login ${id}` });
  if (r.status === 200) b.csrf = (await r.json()).csrfToken;
  return b;
}
const sessP = await login(P), sessD = await login(D);
await idOwner.query(`INSERT INTO identity.token_signing_key(kid, public_key, activated_at) VALUES ($1, $2, (now() AT TIME ZONE 'UTC') - interval '1 minute')`, [KID, rawPublicKey(h02Key.privateKey)]);
const apKey = generateKeyPairSync("ed25519");
await heroOwner.query(`INSERT INTO "site_media_approval_keys"("keyId","publicKey","activatedAt") VALUES ('key-e2e',$1,(now() AT TIME ZONE 'UTC') - interval '1 hour')`,
  [apKey.publicKey.export({ format: "der", type: "spki" }).toString("base64")]);
await app.query(`SELECT site_media_ensure_slot('home.hero')`);
const mediaDir = mkdtempSync(join(tmpdir(), "yy-e2e-media-"));
mkdirSync(mediaDir, { recursive: true });

let nVer = 0, nApr = 0;
/** 完整 HTTP 儀式：提出 → 確認頁（伺服器端呈現的動作／目標／參數）→ passkey 斷言 → 授權單 → 服務權杖 */
const canon = (o: Record<string, unknown> | undefined) => JSON.stringify(Object.entries(o ?? {}).sort(([a], [b]) => (a < b ? -1 : 1)));
async function issue(op: "publish" | "rollback" | "takedown", params: Record<string, string>, b = sessP) {
  const action = `content.hero.${op}`;
  const p = await b.req("POST", "/step-up/intents", { action, target: "home.hero", params });
  if (p.status !== 201) throw new Error(`propose ${p.status}`);
  const id = (await p.json()).intentId as string;
  const view = await (await b.req("GET", `/step-up/intents/${id}`)).json();
  const viewOk = view.action === action && view.target === "home.hero" && canon(view.params) === canon(params);
  const begin = await b.req("POST", `/step-up/intents/${id}/begin`);
  const actor = b === sessD ? D : P;
  const fin = await b.req("POST", `/step-up/intents/${id}/finish`, { response: au[actor].login(await begin.json()) });
  const gid = fin.status === 200 ? (await fin.json()).grantId : "";
  const t = await b.req("POST", "/service-tokens", { grantId: gid, op, target: "home.hero", params });
  httpLog.push({ ok: viewOk && begin.status === 200 && fin.status === 200 && t.status === 200, step: `ceremony ${op}` });
  if (t.status !== 200) throw new Error(`issue refused: ${t.status}`);
  return (await t.json()).token as string;
}
const slot = async () => (await root.query(`SELECT "lockVersion" l, "publishGeneration" g FROM "site_media_slots" WHERE "slotKey"='home.hero'`)).rows[0] as { l: number; g: number };
async function mkVersion() {
  await app.query(`UPDATE "site_media_versions" SET status='superseded' WHERE "slotKey"='home.hero' AND status='submitted'`);
  const n = ++nVer;
  const bytes = Buffer.concat([Buffer.from("RIFF\0\0\0\0WEBPVP8 "), randomBytes(64)]);
  const fh = createHash("sha256").update(bytes).digest("hex");
  writeFileSync(join(mediaDir, `${fh}.webp`), bytes);
  await app.query(`INSERT INTO "media_assets"(id,"storageKey","fileHash","mimeType","byteSize",width,height,"hasAlpha","createdBy")
                   VALUES ($1,$2,$3,'image/webp',$4,1600,1000,true,'admin-key:request:e2e')`, [`ea${n}`, `${fh}.webp`, fh, bytes.length]);
  await app.query(`UPDATE "media_assets" SET provenance='verified',"provenanceRef"='WO-E2E',"verifiedBy"='user:qa',"verifiedAt"=now() WHERE id=$1`, [`ea${n}`]);
  const content = { slotKey: "home.hero", kind: "image" as const, assetId: `ea${n}`, assetHash: fh, contractVersion: "hero-slot/v1", alt: "鑽戒", metadata: { cx: 0.5 } as never };
  const ch = heroContentHash(content);
  await app.query(`INSERT INTO "site_media_versions"(id,"slotKey",revision,"assetId","assetHash","contractVersion",alt,metadata,"contentHash",status,"createdBy")
                   VALUES ($1,'home.hero',$2,$3,$4,'hero-slot/v1','鑽戒','{"cx":0.5}',$5,'submitted','admin-key:request:e2e')`, [`ev${n}`, n * 10, `ea${n}`, fh, ch]);
  return { id: `ev${n}`, contentHash: ch, file: join(mediaDir, `${fh}.webp`) };
}
function approval(action: "publish" | "rollback", target: string, contentHash: string, generation: number) {
  const u = { action, slotKey: "home.hero", generation, environment: "ci", keyId: "key-e2e", targetVersionId: target, contentHash,
    nonce: "e2e-" + randomBytes(12).toString("hex"), issuedAt: new Date(Date.now() - 60e3).toISOString(),
    expiresAt: new Date(Date.now() + 86400e3).toISOString(), decisionRef: "WO-E2E", approver: "gpt-director" };
  return { ...u, signature: sign(null, Buffer.from(approvalMessage(u)), apKey.privateKey).toString("base64") };
}

// ── 獨立行程 ───────────────────────────────────────────────────────────
type Out = { ok: boolean; reason?: string; detail?: string; attempts?: number; outcome?: { auditId: string; lockVersion: number; publishGeneration: number } };
/** 所有行程的原始 stdout＋stderr（B：之後檢查沒有任何資料庫原文或秘密外洩） */
const rawOutputs: string[] = [];
function runProc(kind: "publish" | "takedown", login: string, req: unknown,
  o: { env?: Record<string, string | undefined>; stdin?: string } = {}): Promise<Out> {
  return new Promise((resolve) => {
    const env: Record<string, string | undefined> = { PATH: process.env.PATH ?? "", HERO_ENTRY_DATABASE_URL: urlAs(login),
      HERO_KEYREAD_DATABASE_URL: urlAs("yy_e2e_keyread"), HERO_ENVIRONMENT: "ci", PGTZ: "UTC",
      ...(kind === "publish" ? { HERO_MEDIA_DIR: mediaDir } : {}), ...o.env };
    const child = spawn(process.execPath, ["--import", "tsx", join("src/entry-programs/hero", `${kind}-main.ts`)], {
      cwd: backend,
      env: Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined)) as Record<string, string>,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let out = "", err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("close", () => {
      rawOutputs.push(out + err);
      try { resolve(JSON.parse(out.trim().split("\n").pop() ?? "")); } catch { resolve({ ok: false, reason: "bad_output", detail: (out + err).slice(0, 300) }); }
    });
    child.stdin.on("error", () => undefined); // 行程可能在讀完前就以 request_too_large 結束
    child.stdin.end(o.stdin ?? JSON.stringify(req));
  });
}
const audit = async (id?: string) => (await root.query(`SELECT actor, action FROM site_media_audit WHERE id=$1`, [id ?? ""])).rows[0];
const counts = async () => (await root.query(`SELECT (SELECT count(*) FROM site_media_entry_token_uses)::int u, (SELECT count(*) FROM site_media_entry_executions)::int x`)).rows[0];

try {
  // E2E-01 發布：真簽發權杖＋真核定章＋私有庫真檔案，經獨立發布行程
  const v1 = await mkVersion();
  let s = await slot();
  const aid1 = `aprE${++nApr}`;
  const t1 = await issue("publish", { version: v1.id, lock: String(s.l), generation: String(s.g), approval: aid1 });
  const req1 = { op: "publish", token: t1, slotKey: "home.hero", versionId: v1.id, approval: approval("publish", v1.id, v1.contentHash, s.g), approvalId: aid1 };
  const r1 = await runProc("publish", "yy_media_entry_publish", req1);
  const au1 = await audit(r1.outcome?.auditId);
  check(r1.ok === true && r1.attempts === 1 && au1?.actor === `user:${P}` && au1?.action === "published",
    "E2E-01 獨立發布行程（yy_media_entry_publish）：H02 真簽發 JWS＋核定章＋私有庫素材驗證 → 單一交易發布成功，稽核 actor＝本人", { r1, au1 });

  // E2E-02 重放同一請求（另一個行程）→ DB 拒絕（replay），不重複執行
  const c0 = await counts();
  const r2 = await runProc("publish", "yy_media_entry_publish", req1);
  const c1 = await counts();
  check(r2.ok === false && c1.x === c0.x, "E2E-02 同一權杖由另一個發布行程重送 → 拒絕（候選已非 submitted 或 replay），執行紀錄不增加", { r2, c0, c1 });

  // E2E-03 憑證分離：撤下執行檔用發布登入啟動 → 拒絕啟動；發布執行檔收到 takedown → 不處理
  const r3a = await runProc("takedown", "yy_media_entry_publish", { op: "takedown", token: "x", slotKey: "home.hero", expectedLock: 0, reason: "r" });
  const r3b = await runProc("publish", "yy_media_entry_publish", { op: "takedown" });
  check(r3a.ok === false && r3a.reason === "entry_login_mismatch" && r3b.reason === "op_not_allowed_in_publish_process",
    "E2E-03 憑證分離：撤下執行檔以發布登入啟動 → 啟動檢查拒絕；發布執行檔不受理撤下", { r3a, r3b });

  // E2E-04 並行：4 個獨立發布行程同時送同一張權杖 → 恰 1 次成功
  const v2 = await mkVersion();
  s = await slot();
  const aid2 = `aprE${++nApr}`;
  const t2 = await issue("publish", { version: v2.id, lock: String(s.l), generation: String(s.g), approval: aid2 });
  const req2 = { op: "publish", token: t2, slotKey: "home.hero", versionId: v2.id, approval: approval("publish", v2.id, v2.contentHash, s.g), approvalId: aid2 };
  const before4 = await counts();
  const outs = await Promise.all(Array.from({ length: 4 }, () => runProc("publish", "yy_media_entry_publish", req2)));
  const after4 = await counts();
  check(outs.filter((o) => o.ok).length === 1 && after4.x - before4.x === 1,
    "E2E-04 並行：4 個獨立發布行程同時送同一張權杖 → 恰 1 次成功、執行紀錄 +1", { oks: outs.map((o) => o.ok ? "ok" : o.reason), before4, after4 });

  // E2E-05 素材被換：私有庫檔案位元組遭竄改 → 發布行程拒絕，權杖未消耗
  const v3 = await mkVersion();
  s = await slot();
  const aid3 = `aprE${++nApr}`;
  const t3 = await issue("publish", { version: v3.id, lock: String(s.l), generation: String(s.g), approval: aid3 });
  writeFileSync(v3.file, Buffer.from("tampered bytes"));
  const c5 = await counts();
  const r5 = await runProc("publish", "yy_media_entry_publish", { op: "publish", token: t3, slotKey: "home.hero", versionId: v3.id,
    approval: approval("publish", v3.id, v3.contentHash, s.g), approvalId: aid3 });
  const c5b = await counts();
  check(r5.ok === false && /asset_/.test(r5.reason ?? "") && c5.u === c5b.u, "E2E-05 私有庫素材遭竄改 → 發布行程在交易前拒絕（asset_*），權杖未消耗", { r5 });

  // E2E-06 回退到 v1（v2 已發布、v1 superseded）：歷史證據逐筆驗章後單一交易回退
  s = await slot();
  const aid6 = `aprE${++nApr}`;
  const t6 = await issue("rollback", { source: v1.id, lock: String(s.l), generation: String(s.g), approval: aid6 });
  const rbReq6 = { op: "rollback", token: t6, slotKey: "home.hero", sourceVersionId: v1.id,
    approval: approval("rollback", v1.id, v1.contentHash, s.g), approvalId: aid6, evidenceApprovalId: aid1 };
  // E2E-15（C）：回退前先把 v1 的私有庫檔案換掉 → 交易前拒絕、權杖未消耗；還原後同一張權杖才回退成功
  const v1Bytes = readFileSync(v1.file);
  writeFileSync(v1.file, Buffer.concat([v1Bytes, Buffer.from("x")]));
  const c15a = await counts();
  const r15 = await runProc("publish", "yy_media_entry_publish", rbReq6);
  const c15b = await counts();
  writeFileSync(v1.file, v1Bytes);
  check(r15.ok === false && /^asset_/.test(r15.reason ?? "") && c15a.u === c15b.u,
    "E2E-15 C 回退歷史素材遭竄改（多 1 byte）→ 回退行程在交易前拒絕（asset_*），權杖未消耗", { r15, c15a, c15b });
  const r6 = await runProc("publish", "yy_media_entry_publish", rbReq6);
  const au6 = await audit(r6.outcome?.auditId);
  check(r6.ok === true && au6?.action === "rolled_back" && au6?.actor === `user:${P}`, "E2E-06 回退：r7 完整歷史讀取＋一致政策（內容雜湊重算、位元組數、簽章、簽發／消耗時鑰匙效期）→ 單一交易回退成功，稽核 actor＝本人", { r6, au6 });

  // E2E-07 撤下：獨立撤下行程（yy_media_entry_takedown），理由原文（中文＋換行）進 req
  s = await slot();
  const reason = "緊急撤下：E2E 驗收\n第二行說明";
  const t7 = await issue("takedown", { lock: String(s.l), reason }, sessD);
  const r7 = await runProc("takedown", "yy_media_entry_takedown", { op: "takedown", token: t7, slotKey: "home.hero", expectedLock: s.l, reason });
  const au7 = await audit(r7.outcome?.auditId);
  check(r7.ok === true && au7?.action === "taken_down" && au7?.actor === `user:${D}`, "E2E-07 獨立撤下行程：理由原文進 req、撤下成功，actor＝撤下者本人", { r7, au7 });

  // E2E-08 鎖逾時有界重試：別的交易持有槽位鎖 3.5 秒 → 第一次 55P03 → 查狀態 not_consumed → 同一權杖重試成功
  const v4 = await mkVersion();
  s = await slot();
  const aid8 = `aprE${++nApr}`;
  const t8 = await issue("publish", { version: v4.id, lock: String(s.l), generation: String(s.g), approval: aid8 });
  const holder = await connect(at(null));
  await holder.query(`SET ROLE yy_owner`);
  await holder.query("BEGIN");
  await holder.query(`SELECT 1 FROM "site_media_slots" WHERE "slotKey"='home.hero' FOR UPDATE`);
  const p8 = runProc("publish", "yy_media_entry_publish", { op: "publish", token: t8, slotKey: "home.hero", versionId: v4.id,
    approval: approval("publish", v4.id, v4.contentHash, s.g), approvalId: aid8 });
  // 等到發布行程的第一次嘗試真的在等這把鎖，再多持 3.3 秒（> lock_timeout 3s）才放
  let waiting = false;
  for (let i = 0; i < 100 && !waiting; i++) {
    waiting = Boolean((await root.query(`SELECT 1 FROM pg_stat_activity WHERE usename='yy_media_entry_publish' AND datname=$1 AND wait_event_type='Lock'`, [DB])).rowCount);
    if (!waiting) await sleep(200);
  }
  await sleep(3300);
  await holder.query("COMMIT");
  const r8 = await p8;
  check(r8.ok === true && (r8.attempts ?? 0) >= 2, "E2E-08 鎖逾時（55P03）→ 先查 entry_status＝not_consumed → 同一權杖有界重試成功（attempts ≥ 2），沒有另發權杖", { r8 });

  // ── B（7773703488）入口安全加固：真 PostgreSQL＋獨立行程 ──
  // E2E-10 權限矩陣：keyread 登入拿來當入口登入、撤下登入拿來當發布登入 → 啟動拒絕（原因碼，不帶原文）
  const r10a = await runProc("publish", "yy_e2e_keyread", { op: "publish" });
  const r10b = await runProc("publish", "yy_media_entry_takedown", { op: "publish" });
  check(r10a.reason === "entry_login_mismatch" && r10b.reason === "entry_login_mismatch" && r10a.detail === undefined,
    "E2E-10 啟動權限矩陣：keyread／撤下登入冒充發布入口 → entry_login_mismatch（只回原因碼）", { r10a, r10b });

  // E2E-11 keyread 憑證換成入口登入 → 讀公鑰前拒絕；權杖不消耗
  const v5 = await mkVersion();
  s = await slot();
  const aid11 = `aprE${++nApr}`;
  const t11 = await issue("publish", { version: v5.id, lock: String(s.l), generation: String(s.g), approval: aid11 });
  const c11a = await counts();
  const r11 = await runProc("publish", "yy_media_entry_publish", { op: "publish", token: t11, slotKey: "home.hero", versionId: v5.id,
    approval: approval("publish", v5.id, v5.contentHash, s.g), approvalId: aid11 }, { env: { HERO_KEYREAD_DATABASE_URL: urlAs("yy_media_entry_publish") } });
  const c11b = await counts();
  check(r11.ok === false && r11.reason === "keyread_login_mismatch" && c11b.u === c11a.u,
    "E2E-11 keyread 憑證換成入口登入 → keyread_login_mismatch，權杖未消耗", { r11, c11a, c11b });

  // E2E-12 環境隔離：混入他方憑證／無關秘密 → 拒絕啟動，輸出只有名稱、沒有值
  const LEAK = "LEAKED-" + randomBytes(6).toString("hex");
  const r12 = await runProc("publish", "yy_media_entry_publish", { op: "publish" },
    { env: { DATABASE_URL: `postgresql://yy_app:${LEAK}@localhost/yy`, H02_SIGNING_PRIVATE_KEY: LEAK, PGPASSWORD: LEAK } });
  const r12b = await runProc("takedown", "yy_media_entry_takedown", { op: "takedown" }, { env: { HERO_MEDIA_DIR: mediaDir } });
  check(r12.reason === "environment_not_isolated" && r12b.reason === "environment_not_isolated" && !rawOutputs.some((x) => x.includes(LEAK)),
    "E2E-12 環境隔離：混入 DATABASE_URL／簽章私鑰／PGPASSWORD、撤下帶素材目錄 → 拒絕啟動；輸出不含任何值", { r12, r12b });

  // E2E-13 請求大小上限
  const r13 = await runProc("publish", "yy_media_entry_publish", null, { stdin: JSON.stringify({ op: "publish", pad: "x".repeat(70 * 1024) }) });
  check(r13.reason === "request_too_large", "E2E-13 請求超過 64 KiB → request_too_large（不進資料庫交易）", { r13 });

  // E2E-14 錯誤收斂：全部行程輸出沒有資料庫原文、連線字串、堆疊
  const leaks = rawOutputs.filter((x) => /ERROR:|permission denied|violates|postgres(ql)?:\/\/|throwaway|\n\s+at /i.test(x) || /"detail"/.test(x));
  check(leaks.length === 0, `E2E-14 錯誤收斂：${rawOutputs.length} 個行程輸出皆只有原因碼（無 DB 原文／連線字串／密碼／堆疊）`, leaks.slice(0, 2));

  // E2E-16（D）：再走一次完整 HTTP 儀式發布新版本 → 以 Prisma（yy_app）公開讀取與後台讀取看到同一結果
  process.env.DATABASE_URL = urlAs("yy_app");
  const { prismaSiteMediaStore } = await import("../../src/modules/site-media/prisma-store");
  const { prisma } = await import("../../src/shared/db/prisma");
  const v16 = await mkVersion();
  s = await slot();
  const aid16 = `aprE${++nApr}`;
  const t16 = await issue("publish", { version: v16.id, lock: String(s.l), generation: String(s.g), approval: aid16 });
  const ap16 = approval("publish", v16.id, v16.contentHash, s.g);
  const r16 = await runProc("publish", "yy_media_entry_publish", { op: "publish", token: t16, slotKey: "home.hero", versionId: v16.id,
    approval: ap16, approvalId: aid16 });
  const pub16 = await prismaSiteMediaStore.readPublished("home.hero");
  const adm16 = await prismaSiteMediaStore.readSlot("home.hero");
  await prisma.$disconnect();
  check(r16.ok === true && pub16?.version.id === v16.id && pub16.version.contentHash === v16.contentHash && pub16.asset.provenance === "verified"
      && pub16.event?.action === "published" && pub16.event.approval.nonce === ap16.nonce && adm16.published?.id === v16.id && adm16.slot?.lockVersion === r16.outcome?.lockVersion,
    "E2E-16 D 端對端：HTTP 儀式權杖 → 發布行程 → Prisma 公開讀取（版本／素材／發布事件核定 nonce）與後台讀取一致",
    { r16, pub: pub16?.version.id, ev: pub16?.event?.action, lock: adm16.slot?.lockVersion });

  // E2E-17（D）：授權單全部來自 HTTP＋WebAuthn——每一張授權單都綁 HTTP 註冊的 passkey 與 HTTP 登入的 session，數量＝儀式數
  const g17 = (await idOwner.query(`SELECT count(*)::int n, count(*) FILTER (WHERE c.id IS NULL OR c.public_key = decode(repeat('01',64),'hex'))::int bad
                                       FROM identity.step_up_grant g LEFT JOIN identity.staff_credential c ON c.id = g.credential_id`)).rows[0];
  const ceremonies = httpLog.filter((x) => x.step.startsWith("ceremony")).length;
  check(httpLog.every((x) => x.ok) && g17.bad === 0 && g17.n === ceremonies && ceremonies >= 8,
    `E2E-17 D 授權單來源：${ceremonies} 次 HTTP 儀式（確認頁內容相符、passkey 斷言）＝ ${g17.n} 張授權單，無任何擁有者插入`, { httpLog: httpLog.filter((x) => !x.ok), g17 });

  const fin = await counts();
  check(fin.u === fin.x, "E2E-09 全程：消耗列數＝執行紀錄列數（失敗零副作用）", fin);
} catch (e) {
  check(false, "E2E-99 未預期例外", (e as Error).stack);
}

for (const [s, n] of results) console.log(`${s} ${n}`);
const failN = results.filter(([s]) => s === "FAIL").length;
console.log(`\nI-D 入口程式跨行程驗收：${results.length - failN}/${results.length} 通過`);
for (const c of clients.reverse()) await c.end().catch(() => undefined);
server.close();
await svcPool.end().catch(() => undefined);
process.exit(failN ? 1 : 0);
