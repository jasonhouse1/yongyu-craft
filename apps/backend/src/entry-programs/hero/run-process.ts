/**
 * I-C3／I-D：入口程式的獨立行程外殼（一次一個請求：stdin JSON → stdout JSON）。
 * 發布行程與撤下行程是兩個不同的執行檔（publish-main.ts／takedown-main.ts），各自只讀自己的環境變數：
 *   HERO_ENTRY_DATABASE_URL   本行程的入口登入（publish：yy_media_entry_publish；takedown：yy_media_entry_takedown）
 *   HERO_KEYREAD_DATABASE_URL 讀 H02 權杖公鑰的登入（須為 yy_identity_keyread 成員；NOINHERIT 時本程式會 SET ROLE）
 *   HERO_ENVIRONMENT          部署環境（須等於 site_media_settings.environment 與 H02 deployment_env）
 *   HERO_MEDIA_DIR            私有素材庫目錄（只有發布行程需要）
 * 連線字串不印出；錯誤只輸出原因碼。
 */
import pg from "pg";
import { readTokenPublicKeys } from "../../modules/staff-identity/service-token";
import type { EntryPool } from "./entry-common";

export function env(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`missing ${name}`);
  return v;
}

export function entryPool(): pg.Pool & EntryPool {
  return new pg.Pool({ connectionString: env("HERO_ENTRY_DATABASE_URL"), max: 2 }) as pg.Pool & EntryPool;
}

/** 每次請求現讀公鑰（撤銷／退役即時生效）；keyread 登入是 NOINHERIT 時先 SET ROLE。 */
export function tokenKeyReader() {
  const url = env("HERO_KEYREAD_DATABASE_URL");
  return async () => {
    const c = new pg.Client({ connectionString: url });
    await c.connect();
    try {
      await c.query("SET ROLE yy_identity_keyread");
      return await readTokenPublicKeys(c);
    } finally {
      await c.end().catch(() => undefined);
    }
  };
}

export async function readStdinJson(): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

export async function main(run: () => Promise<unknown>, pool: pg.Pool): Promise<void> {
  try {
    process.stdout.write(JSON.stringify(await run()) + "\n");
  } catch (e) {
    process.stdout.write(JSON.stringify({ ok: false, reason: "process_error", detail: String((e as Error)?.message ?? e).slice(0, 200) }) + "\n");
    process.exitCode = 2;
  } finally {
    await pool.end().catch(() => undefined);
  }
}
