// WO-H02-HERO-INTEGRATION-01 · I-Z-R1：R1「H02-C 偶發 webauthn_challenge_check」限定診斷（隔離、合成資料、新檔；不改任何凍結檔）。
//
// 只在 CI 拋棄式 PostgreSQL 執行：H02_DATABASE_URL=… node apps/backend/prisma/staff-identity/r1-challenge-diag.mjs
//
// 假說：凍結的 h02-c.sql 中 passkey_register_begin／passkey_login_begin 以「兩次獨立的 clock_timestamp()」分別產生
// created_at 與 expires_at（= 第二次 + 5 分），兩欄型別皆為 TIMESTAMP(3)（四捨五入到毫秒）。兩次呼叫若跨過 0.5 ms 進位邊界，
// 存入後 expires_at − created_at = 5 分 + 1 ms，違反凍結 CHECK（expires_at <= created_at + 5 分）→ 23514。
// h02-f（step_up_begin）與 h02-i（add_own_begin）先把時間取進變數再用，不受影響。
//
// 本檔只「觀察」：D1 決定性邊界、D2 同一運算式的統計重現（隔離暫存表，複製凍結 CHECK 原文）、D3 直接呼叫凍結函式計數、
// D4 從資料庫讀凍結函式原文確認寫法。不修補；修補需改凍結契約，依裁定另行提報。
import { harness, INSTALL_FROZEN } from "./h02-ci-lib.mjs";

const h = harness("R1-診斷");
const { check } = h;
// 診斷對象是凍結鏈本身（不含 I-Z-R2 h02-l 修補層）
const { admin } = await h.setup(INSTALL_FROZEN);
const N2 = Number(process.env.R1_N2 ?? 200000);
const N3 = Number(process.env.R1_N3 ?? 9000);

try {
  // 凍結 CHECK 原文（直接讀資料庫，不手抄）
  const def = (await admin.query(`SELECT pg_get_constraintdef(c.oid) d FROM pg_constraint c
      WHERE c.conrelid = 'identity.webauthn_challenge'::regclass AND c.contype = 'c' AND pg_get_constraintdef(c.oid) LIKE '%interval%'`)).rows[0]?.d;
  const types = (await admin.query(`SELECT attname, format_type(atttypid, atttypmod) t FROM pg_attribute
      WHERE attrelid = 'identity.webauthn_challenge'::regclass AND attname IN ('created_at','expires_at') ORDER BY attname`)).rows;
  await admin.query(`CREATE TEMP TABLE r1_two (created_at timestamp(3) NOT NULL, expires_at timestamp(3) NOT NULL, ${def})`);
  await admin.query(`CREATE TEMP TABLE r1_one (created_at timestamp(3) NOT NULL, expires_at timestamp(3) NOT NULL, ${def})`);

  // D1 決定性邊界：第一次 .0004 → .000；第二次 .0006＋5 分 → 5:00.001
  const e1 = await admin.query(`INSERT INTO r1_two VALUES ('2026-01-01 00:00:00.0004'::timestamp, '2026-01-01 00:00:00.0006'::timestamp + interval '5 minutes')`).then(() => "OK", (e) => e.code);
  const e2 = await admin.query(`INSERT INTO r1_one VALUES ('2026-01-01 00:00:00.0004'::timestamp, '2026-01-01 00:00:00.0004'::timestamp + interval '5 minutes')`).then(() => "OK", (e) => e.code);
  check(e1 === "23514" && e2 === "OK" && types.every((r) => r.t === "timestamp(3) without time zone"),
    `R1-D1 決定性邊界（凍結 CHECK 原文＋timestamp(3)）：兩次取時跨 0.5 ms 進位 → 23514；單一時間值 → 通過`, JSON.stringify({ def, types, e1, e2 }));

  // D2 同一運算式統計重現（與凍結函式逐字相同的兩次 clock_timestamp() 寫法 vs 單一變數）
  await admin.query(`CREATE FUNCTION pg_temp.r1_probe(n int) RETURNS TABLE(two_bad int, one_bad int) LANGUAGE plpgsql AS $f$
    DECLARE a int := 0; b int := 0; x timestamp; BEGIN
      FOR i IN 1..n LOOP
        BEGIN INSERT INTO r1_two VALUES (clock_timestamp() AT TIME ZONE 'UTC', (clock_timestamp() AT TIME ZONE 'UTC') + interval '5 minutes');
        EXCEPTION WHEN check_violation THEN a := a + 1; END;
        x := clock_timestamp() AT TIME ZONE 'UTC';
        BEGIN INSERT INTO r1_one VALUES (x, x + interval '5 minutes'); EXCEPTION WHEN check_violation THEN b := b + 1; END;
      END LOOP;
      RETURN QUERY SELECT a, b; END $f$`);
  const d2 = (await admin.query(`SELECT * FROM pg_temp.r1_probe($1)`, [N2])).rows[0];
  console.log(`R1-D2 觀測：兩次取時 ${d2.two_bad}/${N2} 違規（${(100 * d2.two_bad / N2).toFixed(4)}%）；單一變數 ${d2.one_bad}/${N2}`);
  // I-Z-R2：偶發次數只作觀測紀錄，不作通過條件（不以「必然出現偶發錯誤」當 gate）；只要求單一變數寫法 0 次
  check(d2.one_bad === 0, `R1-D2 統計觀測：兩次取時寫法 ${d2.two_bad}/${N2} 次 23514（觀測值，非 gate）；單一變數 0 次`, JSON.stringify(d2));

  // D3 直接呼叫凍結函式 identity.passkey_login_begin（yy_identity_svc 登入、合成挑戰；容量上限 10000 內）
  const svc = await h.connect(h.urlAs("yy_identity_svc"));
  let ok = 0, viol = 0, other = 0;
  const otherCodes = new Set();
  for (let i = 0; i < N3; i++) {
    const ch = i.toString(16).padStart(64, "0");
    try {
      const r = await svc.query(`SELECT identity.passkey_login_begin($1, $2) v`, [ch, "b".repeat(64)]);
      if (r.rows[0].v === true) ok++; else { other++; otherCodes.add("false"); }
    } catch (e) {
      if (e.code === "23514" && /webauthn_challenge_check/.test(e.message)) viol++; else { other++; otherCodes.add(e.code); }
    }
  }
  console.log(`R1-D3 觀測：凍結 passkey_login_begin ${N3} 次 → 成功 ${ok}、webauthn_challenge_check 違規 ${viol}、其他 ${other}`);
  check(ok + viol === N3 && other === 0,  // viol 為觀測值，非 gate
    `R1-D3 凍結函式直呼（觀測）${N3} 次：成功 ${ok}、23514 webauthn_challenge_check ${viol}（${(100 * viol / N3).toFixed(3)}%），無其他錯誤`, JSON.stringify([...otherCodes]));

  // D4 凍結函式原文：login／register begin 為兩次取時；step_up／add_own begin 先取進變數
  const src = async (sig) => (await admin.query(`SELECT pg_get_functiondef($1::regprocedure) d`, [sig])).rows[0].d;
  const twoCalls = /clock_timestamp\(\) AT TIME ZONE 'UTC',\s*\(clock_timestamp\(\) AT TIME ZONE 'UTC'\) \+ interval '5 minutes'/;
  const login = await src("identity.passkey_login_begin(text,text)");
  const regs = (await admin.query(`SELECT p.oid::regprocedure::text s FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'identity' AND p.proname = 'passkey_registration_begin'`)).rows.map((r) => r.s);
  const reg = regs.length ? await src(regs[0]) : "";
  check(twoCalls.test(login) && twoCalls.test(reg), "R1-D4 凍結原文確認：passkey_login_begin、passkey_registration_begin 皆以兩次獨立 clock_timestamp() 寫入 created_at／expires_at（根因所在）",
    JSON.stringify({ regs }));
} catch (e) {
  check(false, "R1-D99 未預期例外", e.stack);
}
const fail = h.print();
await h.end();
process.exit(fail ? 1 : 0);
