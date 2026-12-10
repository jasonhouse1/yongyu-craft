// SQL r4 本機驗證（PGlite：PostgreSQL 編成 WASM，記憶體內、不連任何外部資料庫）。
// 用法：node apps/backend/prisma/site-media/r4-check.mjs
// 以非 owner 的 yy_app 角色實跑；結果列出每一項 PASS/FAIL，任何 FAIL 以非零碼結束。
// 預設模式不是 G2 真 DB 驗收；真 DB 驗收由 CI PostgreSQL service container 以 R4_DATABASE_URL 執行（見下）。
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(join(here, "../../package.json"));
/**
 * 兩種執行模式（同一套檢查）：
 * - 預設：PGlite（本機預檢，非驗收）。
 * - 設定 R4_DATABASE_URL：連真 PostgreSQL（G2-R2 R2-E；僅限 CI 拋棄式 service container）。
 *   該連線必須是可建立角色的管理帳號（只用來安裝與切換身分）；所有負例仍以非 owner 的 yy_app 身分執行。
 *   安全閥：主機必須是 localhost／127.0.0.1，且資料庫名稱必須「完全等於」yy_r4ci（G2-R3 R3-A），避免誤連正式或共用資料庫。
 */
export const R4_TEST_DB = "yy_r4ci";
const url = process.env.R4_DATABASE_URL;
let db;
if (url) {
  const u = new URL(url);
  if (!["localhost", "127.0.0.1"].includes(u.hostname) || decodeURIComponent(u.pathname) !== "/" + R4_TEST_DB) {
    console.error(`R4_DATABASE_URL 只允許本機拋棄式測試資料庫（host=localhost、資料庫名＝${R4_TEST_DB}）`);
    process.exit(2);
  }
  const { default: pg } = await import(require.resolve("pg"));
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  const wrap = (c) => ({
    exec: (sql) => c.query(sql),
    query: (sql, params) => c.query(sql, params ?? []),
  });
  db = {
    ...wrap(client),
    async transaction(fn) {
      await client.query("BEGIN");
      try {
        const r = await fn(wrap(client));
        await client.query("COMMIT");
        return r;
      } catch (e) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw e;
      }
    },
  };
  const v = await client.query("SHOW server_version");
  console.log(`模式：真 PostgreSQL ${v.rows[0].server_version}`);
} else {
  let PGlite;
  try {
    ({ PGlite } = await import(require.resolve("@electric-sql/pglite")));
  } catch {
    // pnpm 未把 pglite 提升到 backend 時，退回 .pnpm 目錄
    const root = join(here, "../../../../node_modules/.pnpm/@electric-sql+pglite@0.4.3/node_modules/@electric-sql/pglite/dist/index.js");
    ({ PGlite } = await import("file:///" + root.split("\\").join("/")));
  }
  db = new PGlite();
  console.log("模式：PGlite（本機預檢，非驗收）");
}
await db.exec(`SET TimeZone = 'UTC'`); // r4 前置條件：資料庫／角色時區為 UTC
const results = [];
const ok = (name) => results.push(["PASS", name]);
const bad = (name, why) => results.push(["FAIL", name + (why ? `：${why}` : "")]);

async function as(role, sql, params) {
  // 以該角色「登入」（session user），SET ROLE 等權限檢查才與真連線一致
  await db.exec(`RESET ROLE; RESET SESSION AUTHORIZATION; SET SESSION AUTHORIZATION ${role};`);
  try { return await db.query(sql, params); } finally { await db.exec("RESET ROLE; RESET SESSION AUTHORIZATION;"); }
}
async function expectOk(name, role, sql, params) {
  try { const r = await as(role, sql, params); ok(name); return r; } catch (e) { bad(name, e.message); return null; }
}
async function expectFail(name, role, sql, params, match) {
  try { await as(role, sql, params); bad(name, "應失敗卻成功"); }
  catch (e) { if (match && !match.test(e.message + " " + (e.code ?? ""))) bad(name, `錯誤不符：${e.message}`); else ok(name); }
}
// 在單一交易內執行（測提交時不變量）
async function txAs(role, stmts) {
  await db.exec(`RESET ROLE; RESET SESSION AUTHORIZATION;`);
  return db.transaction(async (tx) => {
    await tx.exec(`SET LOCAL SESSION AUTHORIZATION ${role};`);
    for (const [sql, params] of stmts) await tx.query(sql, params ?? []);
  });
}

const H = (c) => c.repeat(64);
const iso = (d) => d.toISOString();

// ── 0. 角色與安裝 ───────────────────────────────────────────────────────────
await db.exec(`
  CREATE ROLE yy_owner NOLOGIN;
  CREATE ROLE yy_media_publisher NOLOGIN NOINHERIT;
  CREATE ROLE yy_app LOGIN NOINHERIT;
  GRANT CREATE, USAGE ON SCHEMA public TO yy_owner;
  GRANT yy_media_publisher TO yy_owner;
  GRANT CREATE ON SCHEMA public TO yy_media_publisher;  -- 只為移轉函式擁有權，安裝後收回
`);
const r4 = readFileSync(join(here, "r4.sql"), "utf8");
try {
  await db.exec("SET ROLE yy_owner;");
  await db.exec(r4);
  await db.exec("RESET ROLE; REVOKE CREATE ON SCHEMA public FROM yy_media_publisher;");
  ok("DB-01 r4 以 yy_owner 安裝成功");
} catch (e) {
  bad("DB-01 r4 安裝", e.message);
  print(); process.exit(1);
}
const now = new Date();
await as("yy_owner", `INSERT INTO "site_media_settings"(environment) VALUES ('ci')`);
await as("yy_owner", `INSERT INTO "site_media_approval_keys"("keyId","publicKey","activatedAt") VALUES ('key-1','MCowBQYDK2VwAyEA', $1)`, [new Date(now.getTime() - 3600e3)]);
await as("yy_owner", `INSERT INTO "site_media_approval_keys"("keyId","publicKey","activatedAt","revokedAt") VALUES ('key-bad','MCowBQYDK2VwAyEA', $1, $1)`, [new Date(now.getTime() - 3600e3)]);

// ── 1. 角色屬性 ─────────────────────────────────────────────────────────────
{
  const r = await db.query(`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname='yy_app'`);
  r.rows[0].rolsuper === false && r.rows[0].rolbypassrls === false ? ok("DB-09 yy_app 非 superuser、無 BYPASSRLS") : bad("DB-09 yy_app 屬性");
  const m = await db.query(`SELECT pg_has_role('yy_app','yy_owner','MEMBER') o, pg_has_role('yy_app','yy_media_publisher','MEMBER') p`);
  !m.rows[0].o && !m.rows[0].p ? ok("DB-09 yy_app 不是 owner／publisher 成員") : bad("DB-09 角色繼承");
  const own = await db.query(`SELECT DISTINCT tableowner FROM pg_tables WHERE tablename LIKE 'site_media%' OR tablename='media_assets'`);
  own.rows.length === 1 && own.rows[0].tableowner === "yy_owner" ? ok("DB-09 所有表擁有者為 yy_owner") : bad("DB-09 表擁有者");
}

// ── 2. 正常流程（以 yy_app）──────────────────────────────────────────────────
const slot = "hero.ring";
await expectOk("DB-02 yy_app 經入口建立版位", "yy_app", `SELECT site_media_ensure_slot($1)`, [slot]);
await expectOk("DB-02 重複建立版位為冪等", "yy_app", `SELECT site_media_ensure_slot($1)`, [slot]);
await expectFail("DB-05 yy_app 不能直接 INSERT 版位", "yy_app", `INSERT INTO "site_media_slots"("slotKey") VALUES ('x.y')`, [], /permission denied/);

const asset = (id, c) => [`INSERT INTO "media_assets"(id,"storageKey","fileHash","mimeType","byteSize",width,height,"hasAlpha","createdBy")
  VALUES ($1,$2,$3,'image/webp',100,1600,1000,true,'admin-key:request:r')`, [id, `${id}.webp`, H(c)]];
await expectOk("素材 a1 登錄", "yy_app", ...asset("a1", "a"));
await expectOk("素材 a2 登錄", "yy_app", ...asset("a2", "b"));
await expectFail("DB-07 同 bytes（fileHash）不可重複登錄", "yy_app", ...asset("a3", "a"), /duplicate|unique/);
await expectFail("DB-07 新素材不可直接 verified", "yy_app",
  `INSERT INTO "media_assets"(id,"storageKey","fileHash","mimeType","byteSize",width,height,"hasAlpha","createdBy",provenance,"provenanceRef","verifiedBy","verifiedAt")
   VALUES ('a9','a9.webp',$1,'image/webp',1,1,1,false,'x','verified','r','v',now())`, [H("9")]);
await expectFail("DB-07 核實欄位須齊備", "yy_app", `UPDATE "media_assets" SET provenance='verified' WHERE id='a1'`, [], /provenance_chk|check/i);
const verify = (id) => [`UPDATE "media_assets" SET provenance='verified',"provenanceRef"='WO-1',"verifiedBy"='user:qa',"verifiedAt"=now() WHERE id=$1`, [id]];
await expectOk("素材 a1 核實", "yy_app", ...verify("a1"));
await expectOk("素材 a2 核實", "yy_app", ...verify("a2"));
await expectFail("DB-07 素材事實不可變", "yy_app", `UPDATE "media_assets" SET "provenanceRef"='x', width=1 WHERE id='a1'`, [], /permission denied|immutable/);

const version = (id, rev, assetId, c, status = "draft") => [`INSERT INTO "site_media_versions"(id,"slotKey",revision,"assetId","assetHash","contractVersion",alt,metadata,"contentHash",status,"createdBy")
  VALUES ($1,$2,$3,$4,$5,'hero-slot/v1','鑽戒',$6,$7,$8,'admin-key:request:r')`, [id, slot, rev, assetId, H(c), JSON.stringify({ cx: 0.5 }), H(String(rev)), status]];
await expectOk("版本 v1 建立（draft）", "yy_app", ...version("v1", 1, "a1", "a"));
await expectOk("版本 v1 送審", "yy_app", `UPDATE "site_media_versions" SET status='submitted' WHERE id='v1'`);
await expectFail("DB-05 yy_app 直接把版本改 published", "yy_app", `UPDATE "site_media_versions" SET status='published' WHERE id='v1'`, [], /publish entry|permission/);
await expectFail("DB-05 yy_app 直接設發布指標", "yy_app", `UPDATE "site_media_slots" SET "publishedVersionId"='v1' WHERE "slotKey"=$1`, [slot], /permission denied/);
await expectFail("DB-05 yy_app 直接以 published 建版本", "yy_app", ...version("vX", 9, "a1", "a", "published"));
await expectFail("DB-05 yy_app 直接寫核定表", "yy_app",
  `INSERT INTO "site_media_approvals"(id,nonce,action,"slotKey","targetVersionId","contentHash",generation,environment,"keyId",approver,"decisionRef","issuedAt","expiresAt",signature)
   VALUES ('ap','nnnnnnnnnnnnnnnnnn','publish',$1,'v1',$2,0,'ci','key-1','gpt','d',now(),now()+interval '1 day',$3)`, [slot, H("1"), "A".repeat(80)], /permission denied/);
await expectFail("DB-06 yy_app 偽造 published 稽核", "yy_app",
  `INSERT INTO "site_media_audit"(id,"slotKey",action,actor,"toVersionId","approvalId") VALUES ('au','hero.ring','published','x','v1','ap')`, [], /publish entry|violates|permission/);
await expectFail("DB-09 yy_app 不能 TRUNCATE 稽核", "yy_app", `TRUNCATE "site_media_audit"`, [], /permission denied|append-only/);
await expectFail("DB-09 yy_app 不能 DISABLE TRIGGER", "yy_app", `ALTER TABLE "site_media_versions" DISABLE TRIGGER ALL`, [], /owner|permission/);
await expectFail("DB-09 yy_app 不能建表（DDL）", "yy_app", `CREATE TABLE evil(x int)`, [], /permission denied/);
await expectFail("DB-09 yy_app 不能 SET ROLE 成發布者", "yy_app", `SET ROLE yy_media_publisher`, [], /permission denied/);

const approval = (over = {}) => {
  const a = { action: "publish", slotKey: slot, targetVersionId: "v1", contentHash: H("1"), generation: 0, environment: "ci",
    keyId: "key-1", nonce: "nonce-" + Math.random().toString(36).slice(2).padEnd(12, "x"), approver: "gpt-director", decisionRef: "WO-HERO",
    issuedAt: iso(new Date(now.getTime() - 60e3)), expiresAt: iso(new Date(now.getTime() + 86400e3)), signature: "A".repeat(86) + "==", ...over };
  return JSON.stringify(a);
};
const publish = (ver, lock, gen, appr, ids) =>
  [`SELECT * FROM site_media_publish($1,$2,$3,$4,$5::jsonb,$6,$7,'user:director-delegate')`, [slot, ver, lock, gen, appr, ids[0], ids[1]]];

await expectFail("DB-08 錯誤世代的核定被拒", "yy_app", ...publish("v1", 0, 0, approval({ generation: 5 }), ["ap1", "au1"]), /P0403|does not match/);
await expectFail("DB-08 跨環境核定被拒", "yy_app", ...publish("v1", 0, 0, approval({ environment: "prod" }), ["ap1", "au1"]), /P0403|does not match/);
await expectFail("DB-10 撤銷鑰匙的核定被拒", "yy_app", ...publish("v1", 0, 0, approval({ keyId: "key-bad" }), ["ap1", "au1"]), /P0403|revoked/);
await expectFail("DB-03 過期核定被拒", "yy_app", ...publish("v1", 0, 0, approval({ issuedAt: iso(new Date(now.getTime() - 3 * 86400e3)), expiresAt: iso(new Date(now.getTime() - 86400e3)) }), ["ap1", "au1"]), /P0403|expired/);
await expectFail("DB-02 舊 lockVersion → 409", "yy_app", ...publish("v1", 7, 0, approval(), ["ap1", "au1"]), /P0409|slot changed/);
await expectFail("DB-08 內容雜湊不符被拒", "yy_app", ...publish("v1", 0, 0, approval({ contentHash: H("f") }), ["ap1", "au1"]), /P0403/);
// G2-R3 PG-05：search_path 劫持——yy_app 以暫存表遮蔽設定表，入口函式不得讀到假環境
try {
  await txAs("yy_app", [
    [`CREATE TEMP TABLE "site_media_settings"(id boolean, environment text) ON COMMIT DROP`],
    [`INSERT INTO pg_temp."site_media_settings" VALUES (true, 'evil')`],
    [`GRANT ALL ON pg_temp."site_media_settings" TO PUBLIC`], // 攻擊者擁有暫存表，可自行授權給發布者
    ...[publish("v1", 0, 0, approval({ environment: "evil" }), ["apE", "auE"])],
  ]);
  bad("PG-05 暫存表劫持 search_path 應被擋卻成功發布");
} catch (e) {
  /P0403|does not match/.test(e.message + " " + (e.code ?? "")) ? ok("PG-05 暫存表無法劫持入口函式的 search_path")
    : bad("PG-05 search_path 劫持", e.message);
}
const nonce1 = "nonce-publish-v1-0001";
const r1 = await expectOk("DB-04 合法發布 v1", "yy_app", ...publish("v1", 0, 0, approval({ nonce: nonce1 }), ["ap1", "au1"]));
if (r1) (r1.rows[0].lockVersion === 1 && r1.rows[0].publishGeneration === 1) ? ok("發布後 lock=1、世代=1") : bad("發布回傳值", JSON.stringify(r1.rows[0]));

await expectOk("版本 v2 建立並送審", "yy_app", ...version("v2", 2, "a2", "b", "submitted"));
await expectFail("DB-08 新送審取代舊候選：同版位第二個 submitted 被拒", "yy_app", ...version("v3", 3, "a2", "b", "submitted"), /one_submitted|duplicate|unique/);
await expectFail("DB-03 nonce 重用被拒（含回滾）", "yy_app", ...publish("v2", 1, 1, approval({ targetVersionId: "v2", contentHash: H("2"), generation: 1, nonce: nonce1 }), ["ap2", "au2"]), /duplicate|unique/);
{
  const c = await db.query(`SELECT count(*)::int n FROM "site_media_approvals"`);
  c.rows[0].n === 1 ? ok("DB-03 失敗交易未留下核定紀錄") : bad("DB-03 回滾", `核定數 ${c.rows[0].n}`);
}
await expectFail("DB-08 過時核定（世代 0）不能發布 v2", "yy_app", ...publish("v2", 1, 1, approval({ targetVersionId: "v2", contentHash: H("2"), generation: 0 }), ["ap2", "au2"]), /P0403/);
await expectFail("DB-07 已被發布版本使用的素材不可取消核實", "yy_app", `UPDATE "media_assets" SET provenance='unverified',"provenanceRef"=NULL,"verifiedBy"=NULL,"verifiedAt"=NULL WHERE id='a1'`, [], /published version|permission/);
await expectOk("DB-04 合法發布 v2", "yy_app", ...publish("v2", 1, 1, approval({ targetVersionId: "v2", contentHash: H("2"), generation: 1 }), ["ap2", "au2"]));
{
  const r = await db.query(`SELECT id,status FROM "site_media_versions" ORDER BY revision`);
  JSON.stringify(r.rows) === JSON.stringify([{ id: "v1", status: "superseded" }, { id: "v2", status: "published" }]) ? ok("v1 superseded、v2 published") : bad("狀態", JSON.stringify(r.rows));
}

// ── 3. 公開讀取單一快照 ─────────────────────────────────────────────────────
{
  const r = await as("yy_app", `SELECT * FROM site_media_read_published($1)`, [slot]);
  r.rows.length === 1 && r.rows[0].versionId === "v2" && r.rows[0].approval.generation === 1 && r.rows[0].keyRevoked === false
    ? ok("R2-05 公開讀取單一快照回 v2 與其核定") : bad("公開讀取", JSON.stringify(r.rows));
}

// ── 4. 回退 ─────────────────────────────────────────────────────────────────
const rollback = (src, lock, gen, appr, ids) =>
  [`SELECT * FROM site_media_rollback($1,$2,$3,$4,$5::jsonb,$6,$7,$8,'user:director-delegate')`, [slot, src, lock, gen, appr, ids[0], ids[1], ids[2]]];
await expectOk("版本 v4 建立並送審（未發布）", "yy_app", ...version("v4", 4, "a1", "a", "submitted"));
await expectOk("v4 退回 superseded（取消候選）", "yy_app", `UPDATE "site_media_versions" SET status='superseded' WHERE id='v4'`);
await expectFail("DB-06 從未發布的版本不能回退（即使內容雜湊可能相同）", "yy_app",
  ...rollback("v4", 2, 2, approval({ action: "rollback", targetVersionId: "v4", contentHash: H("4"), generation: 2 }), ["ap3", "v5", "au3"]), /never legitimately|P0422/);
await expectOk("DB-10 合法回退到 v1（建立複本 v5）", "yy_app",
  ...rollback("v1", 2, 2, approval({ action: "rollback", targetVersionId: "v1", contentHash: H("1"), generation: 2 }), ["ap3", "v5", "au3"]));
{
  const r = await db.query(`SELECT "rollbackSourceVersionId" s, status FROM "site_media_versions" WHERE id='v5'`);
  r.rows[0]?.s === "v1" && r.rows[0]?.status === "published" ? ok("回退複本記錄結構化來源 v1") : bad("回退複本", JSON.stringify(r.rows));
}

// ── 5. 緊急撤下 ─────────────────────────────────────────────────────────────
await expectFail("R2-04 撤下需要個人身分", "yy_app", `SELECT * FROM site_media_takedown($1,3,'au4','admin-key:request:r','錯圖')`, [slot], /P0403|personal/);
await expectOk("R2-04 緊急撤下（不需替代素材）", "yy_app", `SELECT * FROM site_media_takedown($1,3,'au4','user:ceo','錯圖緊急撤下')`, [slot]);
{
  const s = await db.query(`SELECT "publishedVersionId" p, "publishGeneration" g FROM "site_media_slots"`);
  const r = await as("yy_app", `SELECT * FROM site_media_read_published($1)`, [slot]);
  s.rows[0].p === null && s.rows[0].g === 4 && r.rows.length === 0 ? ok("撤下後無發布版本、世代 +1、公開讀取為空") : bad("撤下結果", JSON.stringify(s.rows));
}

// ── 6. 不可變與提交時不變量 ─────────────────────────────────────────────────
await expectFail("DB-07 稽核不可修改", "yy_app", `UPDATE "site_media_audit" SET actor='x'`, [], /permission denied|append-only/);
await expectFail("DB-07 核定不可刪除（擁有者也不行）", "yy_owner", `DELETE FROM "site_media_approvals"`, [], /append-only/);
await expectFail("DB-07 送審後內容不可變", "yy_app", `UPDATE "site_media_versions" SET alt='改' WHERE id='v2'`, [], /immutable/);
await expectFail("DB-07 非草稿不可刪", "yy_app", `DELETE FROM "site_media_versions" WHERE id='v4'`, [], /cannot be deleted|violates/);
await expectFail("DB-10 公鑰本體不可改", "yy_owner", `UPDATE "site_media_approval_keys" SET "publicKey"='x' WHERE "keyId"='key-1'`, [], /immutable/);
await expectFail("R4-A 擁有者也不能繞過入口直接改鑰匙狀態", "yy_owner", `UPDATE "site_media_approval_keys" SET "retiredAt"=(now() AT TIME ZONE 'UTC') WHERE "keyId"='key-1'`, [], /set_key_status|key lock/);
await expectFail("R4-A yy_app 不能呼叫鑰匙狀態入口", "yy_app", `SELECT site_media_set_key_status('key-1','revoke')`, [], /permission denied/);
await expectFail("R4-A 未知動作被拒", "yy_owner", `SELECT site_media_set_key_status('key-1','delete')`, [], /P0422|unknown key action/);
await expectOk("DB-10 公鑰經入口設退役時間（輪換）", "yy_owner", `SELECT site_media_set_key_status('key-1','retire')`);
await expectFail("R4-A 重複退役被拒", "yy_owner", `SELECT site_media_set_key_status('key-1','retire')`, [], /P0422|already/);
await expectFail("DB-10 退役鑰匙不能簽新核定", "yy_app",
  ...rollback("v2", 4, 4, approval({ action: "rollback", targetVersionId: "v2", contentHash: H("2"), generation: 4 }), ["ap5", "v6", "au5"]), /P0403|retired/);
{
  const r = await db.query(`SELECT count(*)::int n FROM "site_media_approvals" WHERE "keyId"='key-1'`);
  r.rows[0].n === 3 ? ok("DB-10 退役後歷史核定仍保留（3 筆）") : bad("歷史核定", String(r.rows[0].n));
}
// 擁有者在交易中造出「指標指向非 published」→ 提交時被不變量擋下
try {
  await txAs("yy_owner", [
    [`INSERT INTO "site_media_versions"(id,"slotKey",revision,"assetId","assetHash","contractVersion",alt,metadata,"contentHash","createdBy") VALUES ('v7','hero.ring',7,'a1',$1,'hero-slot/v1','x','{}',$2,'o')`, [H("a"), H("7")]],
    [`UPDATE "site_media_slots" SET "draftVersionId"='v7'`],
    [`UPDATE "site_media_versions" SET status='submitted' WHERE id='v7'`],
  ]);
  bad("R2-03 草稿指標指向 submitted 應在提交時失敗");
} catch (e) { /draft pointer|one_submitted|unique/.test(e.message) ? ok("R2-03 草稿指標狀態不一致於提交時被擋") : bad("R2-03 不變量", e.message); }

print();
await db.end?.();
process.exit(results.some((r) => r[0] === "FAIL") ? 1 : 0);

function print() {
  for (const [s, n] of results) console.log(`${s}  ${n}`);
  const f = results.filter((r) => r[0] === "FAIL").length;
  console.log(`\n合計 ${results.length} 項：${results.length - f} PASS／${f} FAIL`);
}
