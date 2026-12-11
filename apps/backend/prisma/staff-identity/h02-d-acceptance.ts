// WO-H02-K06-IDENTITY-01 · H02-D：Session、登入、登出、停權的真 PostgreSQL 端對端驗收。
//
// 只在 CI 拋棄式 PostgreSQL 執行：H02_DATABASE_URL=… node --import tsx apps/backend/prisma/staff-identity/h02-d-acceptance.ts
// 服務以 yy_identity_svc 自己的登入連線；時間倒退只在管理連線以 session_replication_role=replica 模擬（拋棄式資料庫）。
import { randomBytes } from "node:crypto";
import { harness } from "./h02-ci-lib.mjs";
import { PgIdentityPasskeyStore } from "../../src/modules/staff-identity/pg-store";
import { PasskeyError, StaffPasskeyService, newEnrollmentToken, sha256hex } from "../../src/modules/staff-identity/passkey.service";
import { PgIdentitySessionStore, StaffSessionService } from "../../src/modules/staff-identity/session.service";
import { SoftAuthenticator } from "../../src/modules/staff-identity/testing/soft-authenticator";

const h = harness("H02-D");
const { check, errOf, codeOf, denied } = h;
const { admin, owner } = await h.setup();
const svcPool = h.pool("yy_identity_svc", 4);
const svcRaw = await h.connect(h.urlAs("yy_identity_svc"));
const ORIGIN = "https://admin.yongyu.test";
const passkeys = new StaffPasskeyService({ rpId: "admin.yongyu.test", rpName: "永裕工藝後台（CI）", origins: [ORIGIN] }, new PgIdentityPasskeyStore(svcPool));
const sessions = new StaffSessionService(new PgIdentitySessionStore(svcPool));

const S = (c: string) => `stf_${c.repeat(16)}`;
const [P, Q, R] = ["p", "q", "r"].map(S);
let n = 0;
const enroll = async (staff: string, auth: SoftAuthenticator) => {
  const t = newEnrollmentToken();
  await owner.query(`INSERT INTO identity.staff_enrollment(id,staff_id,token_hash,issued_by,expires_at) VALUES ($1,$2,$3,'bootstrap:offline',(now() AT TIME ZONE 'UTC') + interval '1 hour')`,
    [`enr_${String(++n).padStart(16, "0")}`, staff, t.tokenHash]);
  return (await passkeys.finishRegistration(t.token, auth.register(await passkeys.beginRegistration(t.token)))).credentialPk;
};
const login = async (a: SoftAuthenticator) => passkeys.finishLogin(a.login(await passkeys.beginLogin()));
const row = async (token: string) => (await owner.query(`SELECT * FROM identity.staff_session WHERE id_hash=$1`, [sha256hex(token)])).rows[0];
/** 只在拋棄式資料庫：管理連線暫停觸發器，把 session 時間整體往回推（模擬經過時間） */
const age = async (token: string, minutes: number) => {
  await admin.query("BEGIN");
  await admin.query("SET LOCAL session_replication_role = replica");
  await admin.query(`UPDATE identity.staff_session SET created_at = created_at - make_interval(mins => $2), last_seen_at = last_seen_at - make_interval(mins => $2),
                       absolute_expires_at = absolute_expires_at - make_interval(mins => $2) WHERE id_hash=$1`, [sha256hex(token), minutes]);
  await admin.query("COMMIT");
};
const tokens: string[] = [];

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
  tokens.push(r.session.token, r.session.csrfToken);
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
  const e2 = await errOf(svcRaw.query(`SELECT identity.session_lock($1)`, [sha256hex("a")]));
  check(denied(e2), "H02-D03 服務帳號不能呼叫內部 session_lock", codeOf(e2));
  const ins = (staff: string, crd: string) => owner.query(
    `INSERT INTO identity.staff_session(id_hash,staff_id,credential_id,absolute_expires_at,csrf_hash) VALUES ($1,$2,$3,(now() AT TIME ZONE 'UTC') + interval '1 hour',$4)`,
    [sha256hex(randomBytes(8).toString("hex")), staff, crd, sha256hex(randomBytes(8).toString("hex"))]);
  const e3 = await errOf(ins(P, crdQ));
  check(e3?.code === "23514", "H02-D04 session 的憑證必須屬於同一員工（即使由擁有者直接寫入）", codeOf(e3));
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
}

// ── 3. 登出 ───────────────────────────────────────────────────────────────────
{
  const r = await login(ap);
  check((await sessions.logout(r.session.token)) === true && (await sessions.validate(r.session.token)) === null
    && (await row(r.session.token)).revoke_reason === "logout", "H02-D07 登出後 session 立即無效");
  check((await sessions.logout(r.session.token)) === false, "H02-D07 重複登出無作用");
  const a = await login(ap), b = await login(ap2), q = await login(aq);
  const cnt = await sessions.logoutAll(a.session.token);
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
  check(rs.every((x) => x.revoke_reason) && (await sessions.validate(q1.session.token)) === null && (await sessions.validate(q2.session.token)) === null
    && au?.detail?.sessions_revoked >= 2, "H02-D09 停權同交易撤銷該員工全部 session 並記稽核", JSON.stringify({ rs, au }));
  await owner.query(`UPDATE identity.staff SET status='active' WHERE id=$1`, [Q]);
  check((await sessions.validate(q1.session.token)) === null, "H02-D09 復權不會讓舊 session 復活");

  // 競態：停權交易尚未提交時登入 → 登入等待列鎖，提交後被拒，不留下有效 session
  const o = await passkeys.beginLogin();
  const resp = aq.login(o);
  await owner.query("BEGIN");
  await owner.query(`UPDATE identity.staff SET status='suspended' WHERE id=$1`, [Q]);
  const pending = errOf(passkeys.finishLogin(resp));
  await new Promise((x) => setTimeout(x, 400));
  await owner.query("COMMIT");
  const e = await pending;
  const live = (await owner.query(`SELECT count(*)::int n FROM identity.staff_session WHERE staff_id=$1 AND revoked_at IS NULL`, [Q])).rows[0].n;
  check(e instanceof PasskeyError && live === 0, "H02-D10 停權與登入並行：登入等待後被拒，不會留下有效 session", `${codeOf(e)} live=${live}`);

  // 競態另一方向：登入交易先持有員工列鎖並建立 session，停權等待後提交 → 新 session 一併撤銷
  await owner.query(`UPDATE identity.staff SET status='active' WHERE id=$1`, [Q]);
  const holder = await h.connect(h.adminUrl);
  await holder.query("BEGIN");
  await holder.query(`SELECT 1 FROM identity.staff WHERE id=$1 FOR SHARE`, [Q]);
  const okLogin = await login(aq);
  const susp = owner.query(`UPDATE identity.staff SET status='suspended' WHERE id=$1`, [Q]);
  await new Promise((x) => setTimeout(x, 300));
  await holder.query("COMMIT");
  await susp;
  check((await sessions.validate(okLogin.session.token)) === null, "H02-D10 先登入後停權：已建立的 session 被停權一併撤銷");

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
  check((await sessions.revokeOwnCredential(viaP2.session.token, crdQ)) === false
    && (await owner.query(`SELECT revoked_at FROM identity.staff_credential WHERE id=$1`, [crdQ])).rows[0].revoked_at === null,
    "H02-D12 不能撤銷他人的 passkey");
  check((await sessions.revokeOwnCredential(viaP2.session.token, crdP)) === true
    && (await sessions.validate(viaP.session.token)) === null && (await sessions.validate(viaP2.session.token)) !== null,
    "H02-D12 撤銷自己的另一把 passkey：以它建立的 session 同時失效，目前 session 保留");
  check((await sessions.revokeOwnCredential(viaP2.session.token, crdP2)) === false
    && (await owner.query(`SELECT revoked_at FROM identity.staff_credential WHERE id=$1`, [crdP2])).rows[0].revoked_at === null,
    "H02-D13 不能撤銷自己最後一把 passkey（避免自鎖）");
  const e = await errOf(login(ap));
  check(e instanceof PasskeyError, "H02-D13 已撤銷的 passkey 不能再登入");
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
  check(leaked.length === 0, "H02-D15 稽核不含 session／CSRF token 或其雜湊");
  const plain = (await owner.query(`SELECT count(*)::int n FROM identity.staff_session WHERE id_hash = ANY($1) OR csrf_hash = ANY($1)`, [tokens])).rows[0].n;
  check(plain === 0, "H02-D15 資料庫不存 session／CSRF 原值");
  const acts = (await owner.query(`SELECT DISTINCT action FROM identity.audit WHERE action LIKE 'session.%' OR action LIKE 'staff.%'`)).rows.map((x) => x.action).sort();
  check(["session.logout", "session.logout_all", "staff.offboarded", "staff.suspended"].every((a) => acts.includes(a)), "H02-D15 登出、全部登出、停權、離職皆有稽核", acts.join(","));
}
} catch (e) {
  check(false, "H02-D99 未預期例外（後續項目未執行）", codeOf(e) + "\n" + (e as Error)?.stack);
}
const failed = h.print();
await h.end();
process.exit(failed ? 1 : 0);
