// 緊急撤下入口行程（只用 yy_media_entry_takedown 登入）。用法：tsx takedown-main.ts < request.json
import type pg from "pg";
import { HeroTakedownEntry, type TakedownRequest } from "./takedown-entry";
import { assertEnvironment, entryPool, env, main, readStdinJson, tokenKeyReader } from "./run-process";

let pool: pg.Pool | undefined;
await main("takedown", async () => {
  assertEnvironment("takedown"); // B：先確認環境隔離，才建立任何連線
  const p = entryPool();
  pool = p;
  const entry = new HeroTakedownEntry({ entry: p, readTokenKeys: tokenKeyReader(), environment: env("HERO_ENVIRONMENT") });
  await entry.init();
  const q = (await readStdinJson()) as { op: "takedown" } & TakedownRequest;
  if (q?.op === "takedown") return entry.takedown(q);
  return { ok: false, reason: "op_not_allowed_in_takedown_process", attempts: 0 };
}, () => pool);
