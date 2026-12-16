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
import { verifyServiceToken, type PublicKeyRecord, type ServiceTokenClaims, type TokenAudience, type TokenOp } from "../../modules/staff-identity/service-token";

export type Queryable = Pick<pg.Pool, "query">;
/** 單一連線（交易用）。 */
export interface EntryConnection extends Queryable {
  release(err?: boolean | Error): void;
}
export interface EntryPool extends Queryable {
  connect(): Promise<EntryConnection>;
}

export type EntryOutcome = { lockVersion: number; publishGeneration: number; auditId: string };
export type EntryResult =
  | { ok: true; outcome: EntryOutcome; attempts: number; recoveredFromStatus: boolean }
  | { ok: false; reason: string; detail?: string; attempts: number };

export type EntryStatus = "executed" | "in_progress" | "not_consumed" | "expired" | "unknown";

export const ENTRY_STATEMENT_TIMEOUT_MS = 5000;
export const MAX_SAME_TOKEN_RETRIES = 2;
export const MAX_IN_PROGRESS_POLLS = 10;
/** 暫時性錯誤：鎖逾時、語句逾時、序列化失敗、死結偵測、連線中斷（不確定是否已提交）。 */
const TRANSIENT = new Set(["55P03", "57014", "40001", "40P01"]);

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

// ── 登入身分守門（獨立憑證）──────────────────────────────────────────
/** 啟動時確認：本程式的資料庫登入就是預期的 NOINHERIT 入口角色，且隔離等級為 READ COMMITTED。 */
export async function assertEntryLogin(db: Queryable, role: string): Promise<void> {
  const r = (await db.query(`SELECT session_user::text AS s, current_user::text AS c,
      (SELECT rolinherit FROM pg_catalog.pg_roles WHERE rolname = session_user) AS inh,
      current_setting('transaction_isolation') AS iso`)).rows[0] as { s: string; c: string; inh: boolean; iso: string } | undefined;
  if (!r || r.s !== role || r.c !== role || r.inh !== false || r.iso !== "read committed") {
    throw new Error(`entry program must log in as NOINHERIT ${role} (READ COMMITTED); got ${r?.s}/${r?.c}`);
  }
}

// ── 單一交易執行＋有界重試 ───────────────────────────────────────────
const codeOf = (e: unknown) => (e && typeof e === "object" && "code" in e ? String((e as { code: unknown }).code) : "");
/** 連線層錯誤（無 SQLSTATE）：不確定是否已提交，視同暫時性，先查狀態。 */
const isTransient = (e: unknown) => TRANSIENT.has(codeOf(e)) || codeOf(e) === "" || codeOf(e).startsWith("08");

export async function readEntryStatus(db: Queryable, jti: string): Promise<{ state: EntryStatus; outcome?: EntryOutcome }> {
  const r = (await db.query(`SELECT * FROM site_media_entry_status($1)`, [jti])).rows[0] as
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
      if (!row) return { ok: false, reason: "entry_no_result", attempts };
      return { ok: true, outcome: { lockVersion: Number(row.lockVersion), publishGeneration: Number(row.publishGeneration), auditId: row.auditId }, attempts, recoveredFromStatus: false };
    } catch (e) {
      error = e;
      if (conn) {
        await conn.query("ROLLBACK").catch(() => undefined);
        conn.release(codeOf(e) === "" ? true : undefined);
      }
    }
    if (!isTransient(error)) {
      return { ok: false, reason: `entry_rejected_${codeOf(error) || "unknown"}`, detail: (error as Error)?.message, attempts };
    }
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
        return { ok: false, reason: `entry_status_${st.state}`, detail: (error as Error)?.message, attempts };
      }
      if (st.state === "in_progress") {
        if (++polls > MAX_IN_PROGRESS_POLLS) return { ok: false, reason: "entry_status_undetermined", attempts };
        await sleep(200 + Math.floor(random() * 300));
        continue;
      }
      break; // not_consumed
    }
    if (attempts > MAX_SAME_TOKEN_RETRIES) {
      return { ok: false, reason: "entry_retry_exhausted", detail: (error as Error)?.message, attempts };
    }
    await sleep(200 + Math.floor(random() * 800));
  }
}
