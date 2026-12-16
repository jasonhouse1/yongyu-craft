// WO-H02-HERO-INTEGRATION-01 · I-Z-R2（裁定 7779647565）：h02-l「WebAuthn 挑戰單一時間來源」新舊對照驗收（真 PostgreSQL）。
//
// 只在 CI 拋棄式 PostgreSQL 執行：H02_DATABASE_URL=… node apps/backend/prisma/staff-identity/h02-l-acceptance.mjs
// 甲：只裝凍結鏈（b..k）跑同一劇本；乙：凍結鏈＋h02-l 跑同一劇本 → 行為、回傳、挑戰列、稽核、安全屬性必須一致，
// 唯一差別是時間來源（乙的 expires_at − created_at 恆等於 5 分）。
// 舊程式的偶發 23514 不作為通過條件（不以「必然出現偶發錯誤」當 gate）；甲若碰到，記錄後換新挑戰重做該步。
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { harness, INSTALL, INSTALL_FROZEN } from "./h02-ci-lib.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const h = harness("H02-L");
const { check } = h;
const hex = (n, c) => c.repeat(64).slice(0, 64 - String(n).length) + String(n);
const BEGINS = ["identity.passkey_registration_begin(text,text)", "identity.passkey_login_begin(text,text)"];

async function meta(admin) {
  return (await admin.query(`SELECT p.oid::regprocedure::text sig, pg_get_userbyid(p.proowner) owner, p.proacl::text acl, p.prosecdef,
      p.proconfig::text config, p.provolatile, pg_get_function_result(p.oid) result, p.prosrc
      FROM pg_proc p WHERE p.oid = ANY ($1::regprocedure[]) ORDER BY 1`, [BEGINS])).rows;
}

/** 同一劇本；回傳正規化結果（不含隨機值與時間絕對值） */
async function scenario(tag, list) {
  const { admin, owner } = await h.setup(list);
  const svc = await h.connect(h.urlAs("yy_identity_svc"));
  const flakes = [];
  let nCh = 0;
  const ch = () => hex(++nCh, "c");
  const call = async (sql, args) => {
    for (let i = 0; i < 3; i++) {
      try { return (await svc.query(sql, args(ch()))).rows; } catch (e) {
        if (e.code === "23514" && /webauthn_challenge_check/.test(e.message)) { flakes.push(sql.slice(16, 50)); continue; }
        throw e;
      }
    }
    throw new Error("repeated 23514");
  };
  await owner.query(`INSERT INTO identity.staff(id,display_name,created_by) VALUES ('stf_llllllllllllllll','L 合成','bootstrap:offline')`);
  const tok = "a".repeat(64);
  await owner.query(`INSERT INTO identity.staff_enrollment(id,staff_id,token_hash,issued_by,expires_at)
    VALUES ('enr_l000000000000001','stf_llllllllllllllll',$1,'bootstrap:offline',(now() AT TIME ZONE 'UTC') + interval '1 hour')`, [tok]);
  const out = {};
  // 1 註冊 begin 成功
  const r1 = (await call(`SELECT * FROM identity.passkey_registration_begin($1, $2)`, (c) => [tok, c]))[0];
  out.reg = { ok: r1.ok, staff: r1.staff_id, name: r1.display_name, handleLen: r1.user_handle?.length, exclude: r1.exclude_credential_ids };
  // 2 邀請無效
  out.regBad = (await call(`SELECT * FROM identity.passkey_registration_begin($1, $2)`, (c) => ["b".repeat(64), c]))[0].ok;
  // 3 未消耗挑戰上限 5：再 4 次成功、第 6 次拒絕
  const more = [];
  for (let i = 0; i < 5; i++) more.push((await call(`SELECT * FROM identity.passkey_registration_begin($1, $2)`, (c) => [tok, c]))[0].ok);
  out.regLimit = more;
  // 4 登入 begin
  out.login = (await call(`SELECT identity.passkey_login_begin($1, $2) v`, (c) => [c, "d".repeat(64)]))[0].v;
  // 5 挑戰列（不含時間絕對值）
  out.rows = (await owner.query(`SELECT purpose, staff_id, binding, consumed_at IS NULL open, (expires_at - created_at) = interval '5 minutes' exact5
      FROM identity.webauthn_challenge ORDER BY created_at, challenge_hash`)).rows;
  // 6 稽核（動作、結果、原因）
  out.audit = (await owner.query(`SELECT action, outcome, detail->>'reason' reason FROM identity.audit
      WHERE action LIKE 'passkey.%begin' ORDER BY id`)).rows;
  out.meta = await meta(admin);
  // 7 單一時間來源的確定性性質（只對乙判定）：N 次登入 begin，全部 exact5、零 23514
  let viol = 0, ok = 0;
  if (list.includes("h02-l.sql")) {
    for (let i = 0; i < 3000; i++) {
      try { await svc.query(`SELECT identity.passkey_login_begin($1, $2)`, [hex(i, "e"), "f".repeat(64)]); ok++; }
      catch (e) { if (e.code === "23514") viol++; else throw e; }
    }
    out.bulk = { ok, viol, notExact: Number((await owner.query(`SELECT count(*) n FROM identity.webauthn_challenge WHERE (expires_at - created_at) <> interval '5 minutes'`)).rows[0].n) };
  }
  console.log(`H02-L ${tag}：舊程式偶發重做 ${flakes.length} 次`);
  return out;
}

try {
  const A = await scenario("甲（凍結 b..k）", INSTALL_FROZEN);
  const B = await scenario("乙（b..k＋h02-l）", INSTALL);
  const strip = (o) => JSON.stringify({ ...o, meta: undefined, bulk: undefined, rows: o.rows.map(({ exact5, ...r }) => r) });

  check(strip(A) === strip(B) && A.reg.ok === true && A.regBad === false && JSON.stringify(A.regLimit) === "[true,true,true,true,false]" && A.login === true,
    "H02-L01 新舊對照：註冊 begin（成功／邀請無效／未消耗上限 5）、登入 begin、挑戰列（用途／對象／綁定）、稽核（動作／結果／原因）完全一致",
    JSON.stringify({ A: strip(A), B: strip(B) }));

  const keys = ["sig", "owner", "acl", "prosecdef", "config", "provolatile", "result"];
  const same = A.meta.length === 2 && B.meta.length === 2 && A.meta.every((m, i) => keys.every((k) => m[k] === B.meta[i][k]));
  check(same && B.meta.every((m) => m.prosecdef && m.owner === "yy_identity_owner" && /search_path=pg_catalog, pg_temp/.test(m.config) && /lock_timeout=3s/.test(m.config)),
    "H02-L02 安全屬性不變：兩個 begin 的簽名、owner（yy_identity_owner）、ACL、SECURITY DEFINER、search_path、lock_timeout、volatility、回傳型別新舊相同",
    JSON.stringify({ A: A.meta.map(({ prosrc, ...m }) => m), B: B.meta.map(({ prosrc, ...m }) => m) }));

  // 本體差異只在時間來源：去掉註解、空白、now_utc 宣告／賦值、兩種寫法的 VALUES 時間欄後必須相同
  const norm = (s) => s.replace(/--[^\n]*/g, "").replace(/DECLARE\s+now_utc timestamp\(3\);/g, "DECLARE").replace(/now_utc timestamp\(3\);/g, "")
    .replace(/now_utc := clock_timestamp\(\) AT TIME ZONE 'UTC';/g, "")
    .replace(/clock_timestamp\(\) AT TIME ZONE 'UTC',\s*\(clock_timestamp\(\) AT TIME ZONE 'UTC'\) \+ interval '5 minutes'/g, "T")
    .replace(/now_utc, now_utc \+ interval '5 minutes'/g, "T").replace(/DECLARE\s+BEGIN/g, "BEGIN").replace(/\s+/g, " ").trim();
  const bodyOnly = A.meta.every((m, i) => norm(m.prosrc) === norm(B.meta[i].prosrc));
  check(bodyOnly && A.meta.every((m) => /clock_timestamp\(\) AT TIME ZONE 'UTC',\s*\(clock_timestamp\(\)/.test(m.prosrc))
      && B.meta.every((m) => /now_utc, now_utc \+ interval '5 minutes'/.test(m.prosrc) && !/clock_timestamp\(\) AT TIME ZONE 'UTC',\s*\(clock_timestamp\(\)/.test(m.prosrc)),
    "H02-L03 本體差異只在時間來源：正規化後新舊本體相同；舊為兩次 clock_timestamp()，新為單一 now_utc",
    JSON.stringify(A.meta.map((m, i) => [norm(m.prosrc).length, norm(B.meta[i].prosrc).length])));

  check(B.rows.every((r) => r.exact5) && B.bulk.viol === 0 && B.bulk.notExact === 0 && B.bulk.ok === 3000,
    "H02-L04 單一時間來源性質（乙）：劇本＋3000 次登入 begin 全部 expires_at − created_at 恰為 5 分、23514 為 0（確定性：同一值導出，不可能跨進位）",
    JSON.stringify(B.bulk));

  // 決定性邊界：凍結 CHECK 原文＋timestamp(3)；舊寫法（兩值跨 0.5 ms）違規，新寫法（單一值）通過
  const admin = await h.connect(h.adminUrl);
  const def = (await admin.query(`SELECT pg_get_constraintdef(c.oid) d FROM pg_constraint c
      WHERE c.conrelid = 'identity.webauthn_challenge'::regclass AND c.contype = 'c' AND pg_get_constraintdef(c.oid) LIKE '%interval%'`)).rows[0].d;
  await admin.query(`CREATE TEMP TABLE l_edge (created_at timestamp(3) NOT NULL, expires_at timestamp(3) NOT NULL, ${def})`);
  const oldEdge = await admin.query(`INSERT INTO l_edge VALUES ('2026-01-01 00:00:00.0004'::timestamp, '2026-01-01 00:00:00.0006'::timestamp + interval '5 minutes')`).then(() => "OK", (e) => e.code);
  const newEdge = await admin.query(`DO $$ DECLARE now_utc timestamp(3) := '2026-01-01 00:00:00.0004999'::timestamp; BEGIN
      INSERT INTO l_edge VALUES (now_utc, now_utc + interval '5 minutes'); END $$`).then(() => "OK", (e) => e.code);
  check(oldEdge === "23514" && newEdge === "OK", "H02-L05 決定性邊界：舊寫法（.0004／.0006）→ 23514；新寫法（單一 timestamp(3) 值，含 .0004999 進位邊界）→ 通過",
    JSON.stringify({ oldEdge, newEdge }));

  // 檔案完整性：h02-l 不修改凍結檔（凍結 h02-c 原文仍是兩次取時）
  const frozenC = readFileSync(join(here, "h02-c.sql"), "utf8");
  check((frozenC.match(/clock_timestamp\(\) AT TIME ZONE 'UTC', \(clock_timestamp\(\) AT TIME ZONE 'UTC'\) \+ interval '5 minutes'/g) ?? []).length === 2,
    "H02-L06 凍結檔原樣：h02-c.sql 原文未改（兩處兩次取時仍在），修補只以 h02-l 覆寫層提供");
} catch (e) {
  check(false, "H02-L99 未預期例外", e.stack);
}
const fail = h.print();
await h.end();
process.exit(fail ? 1 : 0);
