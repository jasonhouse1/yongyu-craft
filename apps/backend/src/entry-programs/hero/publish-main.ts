// 發布／回退入口行程（只用 yy_media_entry_publish 登入）。用法：tsx publish-main.ts < request.json
import type pg from "pg";
import { fsEntryMediaReader } from "./media-reader";
import { HeroPublishEntry, type PublishRequest, type RollbackRequest } from "./publish-entry";
import { assertEnvironment, entryPool, env, main, readStdinJson, tokenKeyReader } from "./run-process";

let pool: pg.Pool | undefined;
await main("publish", async () => {
  assertEnvironment("publish"); // B：先確認環境隔離，才建立任何連線
  const p = entryPool();
  pool = p;
  const entry = new HeroPublishEntry({ entry: p, readTokenKeys: tokenKeyReader(), media: fsEntryMediaReader(env("HERO_MEDIA_DIR")),
    environment: env("HERO_ENVIRONMENT") });
  await entry.init();
  const q = (await readStdinJson()) as ({ op: "publish" } & PublishRequest) | ({ op: "rollback" } & RollbackRequest);
  if (q?.op === "publish") return entry.publish(q);
  if (q?.op === "rollback") return entry.rollback(q);
  return { ok: false, reason: "op_not_allowed_in_publish_process", attempts: 0 };
}, () => pool);
