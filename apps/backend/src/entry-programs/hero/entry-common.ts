/**
 * WO-H02-HERO-INTEGRATION-01 · I-C3：首頁主視覺入口程式共用部分（發布入口與撤下入口各自獨立部署、各用自己的登入）。
 *
 * 契約：docs/h02-identity/WO-H02-HERO-INTEGRATION-01-IC-contract.md
 *   §1 每筆入口交易只處理一次業務操作；交易保持短小——驗章、讀核定、讀素材一律在交易外先做完。
 *   §1 有界重試：55P03／57014／40001／40P01／連線中斷 → 先查 site_media_entry_status(jti)：
 *       executed 回結果；in_progress 稍後再查；not_consumed 用同一權杖再試（最多 2 次、隨機退避）；expired／unknown 停止。
 *   §4 回應遺失：不得用另一張權杖重送。
 *   §7-2 撤下理由：1..250 Unicode 字元（code point）、至少一個非空白、完整參數 JSON ≤ 1000 UTF-8 bytes，不截斷。
 * 本模組不持有任何私鑰；H02 權杖公鑰來自 identity.token_public_keys()（keyread 登入），核定公鑰來自 DB 公鑰表。
 */
import type pg from "pg";
import { verifyServiceToken, type PublicKeyRecord, type ServiceTokenClaims, type TokenAudience, type TokenOp } from "../../modules/staff-identity/token-verify";

export type Queryable = Pick<pg.Pool, "query">;
/** 單一連線（交易用）。 */
export interface EntryConnection extends Queryable {
  release(err?: boolean | Error): void;
}
export interface EntryPool extends Queryable {
  connect(): Promise<EntryConnection>;
}

export type EntryOutcome = { lockVersion: number; publishGeneration: number; auditId: string };
/**
 * B（7773703488）：對外只回原因碼（不回原始資料庫錯誤訊息）。uncertain＝無法確認交易結果（連線中斷／COMMIT 不確定且狀態
 * 查詢也失敗或逾時）：呼叫端必須保留此狀態、事後以 site_media_entry_status(jti) 核對，不得視為失敗而用新權杖重送。
 */
export type EntryResult =
  | { ok: true; outcome: EntryOutcome; attempts: number; recoveredFromStatus: boolean }
  | { ok: false; reason: string; attempts: number; uncertain?: true };

export type EntryStatus = "executed" | "in_progress" | "not_consumed" | "expired" | "unknown";

export const ENTRY_STATEMENT_TIMEOUT_MS = 5000;
export const MAX_SAME_TOKEN_RETRIES = 2;
export const MAX_IN_PROGRESS_POLLS = 10;
/** 暫時性 SQLSTATE：鎖逾時、語句逾時、序列化失敗、死結偵測、管理端關閉連線（57P01..03）。 */
const TRANSIENT = new Set(["55P03", "57014", "40001", "40P01", "57P01", "57P02", "57P03"]);
/** 一次狀態查詢的上限（毫秒）；超過視同查不到（不確定，不重送）。 */
export const ENTRY_STATUS_TIMEOUT_MS = 3000;

export const ENTRY_ROLE: Record<TokenAudience, string> = {
  "media-publish-service": "yy_media_entry_publish",
  "media-takedown-service": "yy_media_entry_takedown",
};

// ── 撤下理由（前後端同一算法）───────────────────────────────────────────
export const REASON_MAX_CHARS = 250;
export const PARAMS_MAX_BYTES = 1000;
/** Unicode 字元數＝code point 數（與 PostgreSQL length() 相同；不是 UTF-16 長度）。 */
export const codePointLength = (s: string) => [...s].length;
/** 撤下參數（req 的 p.*）：lock 與理由原文。序列化與 PostgreSQL jsonb::text 相同（鍵依長度再字典序、": "、", "）。 */
export function takedownParams(expectedLock: number, reason: string): Record<string, string> {
  return { lock: String(expectedLock), reason };
}
/** jsonb::text 的位元組數（只含字串值的扁平物件）：PG 以鍵長度、再位元組序排序，格式 {"k": "v", ...}。 */
export function jsonbTextBytes(params: Record<string, string>): number {
  const keys = Object.keys(params).sort((a, b) => {
    const la = Buffer.byteLength(a), lb = Buffer.byteLength(b);
    return la !== lb ? la - lb : Buffer.compare(Buffer.from(a), Buffer.from(b));
  });
  const body = keys.map((k) => `${JSON.stringify(k)}: ${pgJsonString(params[k])}`).join(", ");
  return Buffer.byteLength(`{${body}}`, "utf8");
}
/** PostgreSQL escape_json：" \\ \b \f \n \r \t 用短跳脫，其餘 < 0x20 用 \\u00xx；非 ASCII 原樣（UTF-8）。 */
function pgJsonString(s: string): string {
  let out = '"';
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0;
    if (ch === '"') out += '\\"';
    else if (ch === "\\") out += "\\\\";
    else if (ch === "\b") out += "\\b";
    else if (ch === "\f") out += "\\f";
    else if (ch === "\n") out += "\\n";
    else if (ch === "\r") out += "\\r";
    else if (ch === "\t") out += "\\t";
    else if (c < 0x20) out += `\\u${c.toString(16).padStart(4, "0")}`;
    else out += ch;
  }
  return out + '"';
}
export type ReasonCheck = { ok: true } | { ok: false; reason: "reason_empty" | "reason_too_long" | "params_too_large" };
export function checkTakedownReason(reason: unknown, expectedLock: number): ReasonCheck {
  if (typeof reason !== "string" || codePointLength(reason) < 1 || !/[^\s]/u.test(reason)) return { ok: false, reason: "reason_empty" };
  if (codePointLength(reason) > REASON_MAX_CHARS) return { ok: false, reason: "reason_too_long" };
  if (jsonbTextBytes(takedownParams(expectedLock, reason)) > PARAMS_MAX_BYTES) return { ok: false, reason: "params_too_large" };
  return { ok: true };
}

// ── 權杖 ─────────────────────────────────────────────────────────────
export type VerifiedToken = { claims: ServiceTokenClaims; kid: string; publicKey: string };
export function verifyEntryToken(token: unknown, keys: readonly PublicKeyRecord[], aud: TokenAudience, op: TokenOp,
  env: string, req: string, nowMs?: number): { ok: true; token: VerifiedToken } | { ok: false; reason: string } {
  const v = verifyServiceToken(token, keys, { aud, env, op, req, nowMs });
  if (!v.ok) return { ok: false, reason: `token_${v.reason}` };
  const kid = (JSON.parse(Buffer.from(String(token).split(".")[0], "base64url").toString("utf8")) as { kid: string }).kid;
  const key = keys.find((k) => k.kid === kid);
  if (!key) return { ok: false, reason: "token_unknown_key" };
  return { ok: true, token: { claims: v.claims, kid, publicKey: key.publicKey } };
}

// ── 登入身分守門（獨立憑證；B：啟動權限矩陣）────────────────────────────
/** 啟動失敗；message 只是原因碼（不含資料庫原文、連線字串或角色以外的資料）。 */
export class EntryStartupError extends Error {
  constructor(readonly code: string) { super(code); }
}
/** [schema, 名稱, 參數型別（oidvectortypes 格式）] */
const FN = {
  publish: ["public", "site_media_entry_v7_publish", "text, text, jsonb, text, text, integer, integer, jsonb, text"],
  rollback: ["public", "site_media_entry_v7_rollback", "text, text, jsonb, text, text, integer, integer, jsonb, text, text"],
  takedown: ["public", "site_media_entry_v7_takedown", "text, text, jsonb, text, integer, text"],
  status: ["public", "site_media_entry_status", "text"],
  consume: ["public", "site_media_consume_entry_token", "jsonb"],
  keys: ["identity", "token_public_keys", ""],
} as const;
/** 期望的權限矩陣（以登入角色本身 session_user 判斷；不存在的函式視同無權限）。 */
export const ENTRY_MATRIX: Record<TokenAudience, Record<keyof typeof FN, boolean>> = {
  "media-publish-service": { publish: true, rollback: true, takedown: false, status: true, consume: false, keys: false },
  "media-takedown-service": { publish: false, rollback: false, takedown: true, status: true, consume: false, keys: false },
};
/**
 * 以目錄表找函式（不用 to_regprocedure：它查名稱空間時要求 schema USAGE，入口角色對 identity 沒有、會直接報錯）。
 * 找不到＝無權限；has_function_privilege(角色, oid) 依角色本身（含 INHERIT 設定）判斷，不看目前 SET ROLE。
 */
const can = ([nsp, name, args]: readonly [string, string, string]) => `COALESCE((SELECT bool_or(has_function_privilege(session_user, p.oid, 'EXECUTE'))
      FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = '${nsp}' AND p.proname = '${name}' AND pg_catalog.oidvectortypes(p.proargtypes) = '${args}'), false)`;
export const LOGIN_FACTS_SQL = `SELECT session_user::text AS s, current_user::text AS c, r.rolinherit AS inh,
    current_setting('transaction_isolation') AS iso,
    (r.rolsuper OR r.rolcreaterole OR r.rolcreatedb OR r.rolbypassrls OR r.rolreplication) AS elevated,
    ARRAY(SELECT g.rolname::text FROM pg_catalog.pg_auth_members m JOIN pg_catalog.pg_roles g ON g.oid = m.roleid
          WHERE m.member = r.oid ORDER BY 1) AS member_of,
    ${Object.entries(FN).map(([k, f]) => `${can(f)} AS "fn_${k}"`).join(",\n    ")}
  FROM pg_catalog.pg_roles r WHERE r.rolname = session_user`;
type LoginFacts = { s: string; c: string; inh: boolean; iso: string; elevated: boolean; member_of: string[] } & Record<`fn_${keyof typeof FN}`, boolean>;

/**
 * 啟動時確認本程式的資料庫登入：
 *   - session_user＝current_user＝預期入口角色、NOINHERIT、READ COMMITTED；
 *   - 無 SUPERUSER／CREATEROLE／CREATEDB／BYPASSRLS／REPLICATION，且不屬於任何其他角色（不能經 SET ROLE 取得他方權限）；
 *   - 函式權限恰為 ENTRY_MATRIX：只能執行自己受眾的 v7 函式與狀態查詢，不能執行他方入口、舊 consume、H02 公鑰讀取。
 * 不符即 EntryStartupError("entry_login_mismatch")。
 */
export async function assertEntryLogin(db: Queryable, aud: TokenAudience): Promise<void> {
  const role = ENTRY_ROLE[aud];
  const r = (await db.query(LOGIN_FACTS_SQL)).rows[0] as LoginFacts | undefined;
  const m = ENTRY_MATRIX[aud];
  const ok = !!r && r.s === role && r.c === role && r.inh === false && r.iso === "read committed" && r.elevated === false
    && Array.isArray(r.member_of) && r.member_of.length === 0
    && (Object.keys(m) as (keyof typeof FN)[]).every((k) => r[`fn_${k}`] === m[k]);
  if (!ok) throw new EntryStartupError("entry_login_mismatch");
}

/**
 * keyread 登入（讀 H02 權杖公鑰）：不得是入口角色、無提升屬性、NOINHERIT、恰只屬於 yy_identity_keyread，
 * 自身不能執行任何 site_media 入口函式；SET ROLE 之後 current_user 必須是 yy_identity_keyread 且可讀公鑰。
 */
export async function assertKeyreadLogin(db: Queryable): Promise<void> {
  const before = (await db.query(LOGIN_FACTS_SQL)).rows[0] as LoginFacts | undefined;
  const ok = !!before && !Object.values(ENTRY_ROLE).includes(before.s) && before.s !== "yy_identity_keyread"
    && before.inh === false && before.elevated === false
    && Array.isArray(before.member_of) && before.member_of.length === 1 && before.member_of[0] === "yy_identity_keyread"
    && !before.fn_publish && !before.fn_rollback && !before.fn_takedown && !before.fn_status && !before.fn_consume;
  if (!ok) throw new EntryStartupError("keyread_login_mismatch");
  await db.query("SET ROLE yy_identity_keyread");
  const after = (await db.query(`SELECT current_user::text AS c, ${can(FN.keys).replace("session_user", "current_user")} AS k`)).rows[0] as { c: string; k: boolean } | undefined;
  if (!after || after.c !== "yy_identity_keyread" || after.k !== true) throw new EntryStartupError("keyread_login_mismatch");
}

// ── 單一交易執行＋有界重試 ───────────────────────────────────────────
const codeOf = (e: unknown) => (e && typeof e === "object" && "code" in e ? String((e as { code: unknown }).code) : "");
const SQLSTATE_SHAPE = /^[0-9A-Z]{5}$/;
/**
 * 真正的 SQLSTATE：5 碼且不是 Node 系統錯誤。Node errno 也可能剛好 5 個大寫字母（EPIPE／EPERM／EBUSY…），
 * 且帶 syscall／errno；PostgreSQL 沒有以 E 開頭的錯誤類別，故 E 開頭一律視為 Node 錯誤。
 */
const sqlStateOf = (e: unknown): string | null => {
  const c = codeOf(e);
  if (!SQLSTATE_SHAPE.test(c) || c.startsWith("E")) return null;
  if (e && typeof e === "object" && ("syscall" in e || "errno" in e)) return null;
  return c;
};
/**
 * B：結果是否可能不確定。不是 SQLSTATE 的錯誤（Node 網路錯誤 ECONNRESET／ETIMEDOUT／EPIPE…、pg 的 query read
 * timeout、連線終止，皆無 SQLSTATE）以及 08xxx 連線類別，都可能發生在 COMMIT 已送出之後 → 一律先查狀態、不盲目重送。
 */
export const isUncertain = (e: unknown) => sqlStateOf(e) === null || codeOf(e).startsWith("08");
const isTransient = (e: unknown) => TRANSIENT.has(codeOf(e)) || isUncertain(e);
/** 對外原因碼：SQLSTATE 或「connection」，絕不帶原始訊息。 */
const codeLabel = (e: unknown) => sqlStateOf(e) ?? "connection";
function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([p, new Promise<T>((_, rej) => { t = setTimeout(() => rej(new Error("timeout")), ms); })]).finally(() => clearTimeout(t));
}

export async function readEntryStatus(db: Queryable, jti: string): Promise<{ state: EntryStatus; outcome?: EntryOutcome }> {
  const r = (await withTimeout(db.query(`SELECT * FROM site_media_entry_status($1)`, [jti]), ENTRY_STATUS_TIMEOUT_MS)).rows[0] as
    { state: EntryStatus; auditId: string | null; lockVersion: number | null; publishGeneration: number | null } | undefined;
  if (!r) return { state: "unknown" };
  if (r.state === "executed" && r.auditId) {
    return { state: "executed", outcome: { lockVersion: Number(r.lockVersion), publishGeneration: Number(r.publishGeneration), auditId: r.auditId } };
  }
  return { state: r.state };
}

export type RunDeps = { sleep?: (ms: number) => Promise<void>; random?: () => number };
const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * 以單一交易執行一次入口函式（sql 回傳 lockVersion／publishGeneration／auditId 一列）。
 * 交易內只有這一句；不在交易內等待任何外部資源。
 */
export async function runEntryTransaction(pool: EntryPool, jti: string, sql: string, params: unknown[], deps: RunDeps = {}): Promise<EntryResult> {
  const sleep = deps.sleep ?? defaultSleep;
  const random = deps.random ?? Math.random;
  let attempts = 0;
  for (;;) {
    attempts++;
    let conn: EntryConnection | undefined;
    let error: unknown;
    try {
      conn = await pool.connect();
      await conn.query("BEGIN ISOLATION LEVEL READ COMMITTED");
      await conn.query(`SET LOCAL statement_timeout = ${ENTRY_STATEMENT_TIMEOUT_MS}`);
      const row = (await conn.query(sql, params)).rows[0] as { lockVersion: number; publishGeneration: number; auditId: string } | undefined;
      await conn.query("COMMIT");
      conn.release();
      if (!row) return { ok: false, reason: "entry_no_result", attempts, uncertain: true };
      return { ok: true, outcome: { lockVersion: Number(row.lockVersion), publishGeneration: Number(row.publishGeneration), auditId: row.auditId }, attempts, recoveredFromStatus: false };
    } catch (e) {
      error = e;
      if (conn) {
        if (isUncertain(e)) conn.release(true); // 連線狀態不明：直接丟棄，不在上面送 ROLLBACK
        else {
          await conn.query("ROLLBACK").catch(() => undefined);
          conn.release();
        }
      }
    }
    if (!isTransient(error)) return { ok: false, reason: `entry_rejected_${codeLabel(error)}`, attempts };
    // 暫時性錯誤：依狀態決定，不盲目重送
    let polls = 0;
    for (;;) {
      let st: { state: EntryStatus; outcome?: EntryOutcome };
      try {
        st = await readEntryStatus(pool, jti);
      } catch {
        st = { state: "in_progress" }; // 查不到狀態 = 不確定，不重送
      }
      if (st.state === "executed" && st.outcome) return { ok: true, outcome: st.outcome, attempts, recoveredFromStatus: true };
      if (st.state === "expired" || st.state === "unknown") {
        // expired＝未消耗且已過期（確定沒執行）；unknown＝查不到這張權杖的簽發紀錄（不屬於本受眾）
        return { ok: false, reason: `entry_status_${st.state}`, attempts };
      }
      if (st.state === "in_progress") {
        if (++polls > MAX_IN_PROGRESS_POLLS) return { ok: false, reason: "entry_status_undetermined", attempts, uncertain: true };
        await sleep(200 + Math.floor(random() * 300));
        continue;
      }
      break; // not_consumed
    }
    if (attempts > MAX_SAME_TOKEN_RETRIES) return { ok: false, reason: "entry_retry_exhausted", attempts };
    await sleep(200 + Math.floor(random() * 800));
  }
}
