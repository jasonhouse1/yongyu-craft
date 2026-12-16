/**
 * I-C3／I-D：入口程式的獨立行程外殼（一次一個請求：stdin JSON → stdout JSON）。
 * 發布行程與撤下行程是兩個不同的執行檔（publish-main.ts／takedown-main.ts），各自只讀自己的環境變數：
 *   HERO_ENTRY_DATABASE_URL   本行程的入口登入（publish：yy_media_entry_publish；takedown：yy_media_entry_takedown）
 *   HERO_KEYREAD_DATABASE_URL 讀 H02 權杖公鑰的登入（NOINHERIT、恰只屬於 yy_identity_keyread；本程式會 SET ROLE）
 *   HERO_ENVIRONMENT          部署環境（須等於 site_media_settings.environment 與 H02 deployment_env）
 *   HERO_MEDIA_DIR            私有素材庫目錄（只有發布行程需要；撤下行程帶了即拒絕啟動）
 *
 * B（7773703488）加固：
 *   - 環境隔離：除上述變數外，出現任何其他 HERO_* 或看起來是秘密／他方憑證的變數（*SECRET*、*PASSWORD*、*PRIVATE*、
 *     *_TOKEN、*API_KEY*、*SIGNING*、*DATABASE_URL、*_DSN、PGPASSWORD／PGPASSFILE／PGUSER／PGSERVICE…）即拒絕啟動，
 *     只回報變數「名稱」，絕不印值；
 *   - 資源期限：請求 ≤ 64 KiB 且 5 秒內讀完；連線 5 秒；每句查詢 8 秒（另有交易內 statement_timeout 5 秒）；
 *     公鑰讀取整體 10 秒；整個行程 90 秒，逾時輸出 uncertain（可能已在交易中，交由狀態查詢核對）；
 *   - 錯誤收斂：stdout 只有原因碼，不含資料庫原始訊息、連線字串或堆疊；
 *   - keyread 登入與入口登入分別做啟動權限檢查（assertKeyreadLogin／assertEntryLogin）。
 */
import pg from "pg";
import { readTokenPublicKeys, type PublicKeyRecord } from "../../modules/staff-identity/token-verify";
import { assertKeyreadLogin, EntryStartupError, type EntryPool } from "./entry-common";

export type EntryKind = "publish" | "takedown";
export const REQUEST_MAX_BYTES = 64 * 1024;
export const REQUEST_READ_TIMEOUT_MS = 5000;
export const CONNECT_TIMEOUT_MS = 5000;
export const QUERY_TIMEOUT_MS = 8000;
export const KEYREAD_TIMEOUT_MS = 10_000;
export const PROCESS_DEADLINE_MS = 90_000;

const ALLOWED: Record<EntryKind, readonly string[]> = {
  publish: ["HERO_ENTRY_DATABASE_URL", "HERO_KEYREAD_DATABASE_URL", "HERO_ENVIRONMENT", "HERO_MEDIA_DIR"],
  takedown: ["HERO_ENTRY_DATABASE_URL", "HERO_KEYREAD_DATABASE_URL", "HERO_ENVIRONMENT"],
};
const SECRETISH = /SECRET|PASSW(OR)?D|PRIVATE|_TOKEN$|^TOKEN$|API_?KEY|ADMIN_?KEY|SIGNING|CREDENTIAL|DATABASE_URL$|_DSN$|_URL_WITH_AUTH/i;
const PG_CREDENTIAL = new Set(["PGPASSWORD", "PGPASSFILE", "PGUSER", "PGSERVICE", "PGSERVICEFILE", "PGSSLKEY", "PGSSLPASSWORD"]);

/** 純函式：回傳不該出現在此行程的環境變數「名稱」（排序後）。 */
export function environmentViolations(env: Record<string, string | undefined>, kind: EntryKind): string[] {
  const allowed = new Set(ALLOWED[kind]);
  const bad: string[] = [];
  for (const [name, value] of Object.entries(env)) {
    if (value === undefined || allowed.has(name)) continue;
    if (name.startsWith("HERO_") || PG_CREDENTIAL.has(name.toUpperCase()) || SECRETISH.test(name)) bad.push(name);
  }
  for (const name of ALLOWED[kind]) if (name !== "HERO_MEDIA_DIR" && !env[name]) bad.push(`${name}(missing)`);
  if (kind === "publish" && !env.HERO_MEDIA_DIR) bad.push("HERO_MEDIA_DIR(missing)");
  return bad.sort();
}

export function assertEnvironment(kind: EntryKind, env: Record<string, string | undefined> = process.env): void {
  const bad = environmentViolations(env, kind);
  if (bad.length) {
    process.stderr.write(`environment_not_isolated: ${bad.join(", ")}\n`); // 只有名稱
    throw new EntryStartupError("environment_not_isolated");
  }
}

export function env(name: string): string {
  const v = process.env[name];
  if (!v) throw new EntryStartupError("environment_not_isolated");
  return v;
}

export function entryPool(): pg.Pool & EntryPool {
  return new pg.Pool({
    connectionString: env("HERO_ENTRY_DATABASE_URL"), max: 2, application_name: "hero-entry",
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS, query_timeout: QUERY_TIMEOUT_MS, idleTimeoutMillis: 5000,
    idle_in_transaction_session_timeout: 10_000,
  }) as pg.Pool & EntryPool;
}

function deadline<T>(p: Promise<T>, ms: number, code: string): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([p, new Promise<T>((_, rej) => { t = setTimeout(() => rej(new EntryStartupError(code)), ms); })]).finally(() => clearTimeout(t));
}

/** 每次請求現讀公鑰（撤銷／退役即時生效）；keyread 登入先過權限檢查再 SET ROLE。 */
export function tokenKeyReader(): () => Promise<PublicKeyRecord[]> {
  const url = env("HERO_KEYREAD_DATABASE_URL");
  return async () => {
    const c = new pg.Client({ connectionString: url, application_name: "hero-entry-keyread", connectionTimeoutMillis: CONNECT_TIMEOUT_MS, query_timeout: QUERY_TIMEOUT_MS });
    try {
      return await deadline((async () => {
        await c.connect();
        await assertKeyreadLogin(c);
        return readTokenPublicKeys(c);
      })(), KEYREAD_TIMEOUT_MS, "keyread_timeout");
    } finally {
      await c.end().catch(() => undefined);
    }
  };
}

export async function readStdinJson(stream: AsyncIterable<unknown> & { destroy?: () => void } = process.stdin): Promise<unknown> {
  const read = (async () => {
    const chunks: Buffer[] = [];
    let n = 0;
    for await (const c of stream) {
      const b = Buffer.isBuffer(c) ? c : Buffer.from(String(c));
      n += b.length;
      if (n > REQUEST_MAX_BYTES) { stream.destroy?.(); throw new EntryStartupError("request_too_large"); }
      chunks.push(b);
    }
    return Buffer.concat(chunks).toString("utf8");
  })();
  const text = await deadline(read, REQUEST_READ_TIMEOUT_MS, "request_timeout");
  try {
    return JSON.parse(text);
  } catch {
    throw new EntryStartupError("request_malformed");
  }
}

/** 外殼：結果或原因碼寫到 stdout（單行 JSON）。絕不輸出例外原文。 */
export async function main(kind: EntryKind, run: () => Promise<unknown>, pool: () => pg.Pool | undefined = () => undefined): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const over = new Promise<unknown>((resolve) => {
      timer = setTimeout(() => resolve({ ok: false, reason: "process_deadline", attempts: 0, uncertain: true }), PROCESS_DEADLINE_MS);
    });
    const out = await Promise.race([run(), over]);
    process.stdout.write(JSON.stringify(out) + "\n");
  } catch (e) {
    const reason = e instanceof EntryStartupError ? e.code : "process_error";
    process.stdout.write(JSON.stringify({ ok: false, reason, attempts: 0, kind }) + "\n");
    process.exitCode = 2;
  } finally {
    clearTimeout(timer);
    await pool()?.end().catch(() => undefined);
  }
}
