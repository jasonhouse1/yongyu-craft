// 緊急撤下入口行程（只用 yy_media_entry_takedown 登入）。用法：tsx takedown-main.ts < request.json
import { HeroTakedownEntry, type TakedownRequest } from "./takedown-entry";
import { entryPool, env, main, readStdinJson, tokenKeyReader } from "./run-process";

const pool = entryPool();
await main(async () => {
  const entry = new HeroTakedownEntry({ entry: pool, readTokenKeys: tokenKeyReader(), environment: env("HERO_ENVIRONMENT") });
  await entry.init();
  const q = (await readStdinJson()) as { op: "takedown" } & TakedownRequest;
  if (q?.op === "takedown") return entry.takedown(q);
  return { ok: false, reason: "op_not_allowed_in_takedown_process", attempts: 0 };
}, pool);
