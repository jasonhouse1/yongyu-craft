// 發布／回退入口行程（只用 yy_media_entry_publish 登入）。用法：tsx publish-main.ts < request.json
import { fsPrivateMediaStore } from "../../modules/site-media/private-media";
import { HeroPublishEntry, type PublishRequest, type RollbackRequest } from "./publish-entry";
import { entryPool, env, main, readStdinJson, tokenKeyReader } from "./run-process";

const pool = entryPool();
await main(async () => {
  const entry = new HeroPublishEntry({ entry: pool, readTokenKeys: tokenKeyReader(), media: fsPrivateMediaStore(env("HERO_MEDIA_DIR")),
    environment: env("HERO_ENVIRONMENT") });
  await entry.init();
  const q = (await readStdinJson()) as ({ op: "publish" } & PublishRequest) | ({ op: "rollback" } & RollbackRequest);
  if (q?.op === "publish") return entry.publish(q);
  if (q?.op === "rollback") return entry.rollback(q);
  return { ok: false, reason: "op_not_allowed_in_publish_process", attempts: 0 };
}, pool);
