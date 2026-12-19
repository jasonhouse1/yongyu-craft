import { fork, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";
import { expect, it } from "vitest";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client";

const mode = process.env.YY_VERSION_CHECK;
const password = process.env.YY_R5_PG_PASSWORD;
if (process.env.YY_APPROVED_LOCAL_PG !== "AP-R10-disposable-only" || !password
  || (mode !== "baseline" && mode !== "candidate")) throw Error("VERSION_CHECK_NOT_APPROVED");
for (const key of Object.keys(process.env)) if (key.startsWith("PG")) delete process.env[key];
const connection = {
  host: "127.0.0.1", port: 54329, database: "yongyu_r5_acceptance", user: "yy_r5_test",
  ssl: false, connectionTimeoutMillis: 3000, password,
};
const children = new Set<ChildProcess>();
type Reply = { http: number; version?: string; note?: string; status?: string; now: number };
type Writer = Awaited<ReturnType<typeof writer>>;

async function writer(name: string, skew: number) {
  const env: NodeJS.ProcessEnv = { YY_APPROVED_LOCAL_PG: "AP-R10-disposable-only", TSX_DISABLE_CACHE: "1" };
  for (const key of ["Path", "SystemRoot", "WINDIR", "ComSpec", "PATHEXT", "TMP", "TEMP"]) env[key] = process.env[key];
  const child = fork(fileURLToPath(new URL("./version-worker.ts", import.meta.url)), {
    execArgv: ["--import", "tsx"], env, stdio: ["ignore", "ignore", "ignore", "ipc"],
  });
  children.add(child);
  const next = async (command?: unknown) => {
    const reply = once(child, "message", { signal: AbortSignal.timeout(25000) });
    if (command !== undefined) child.send(command as object);
    const [message] = await reply;
    if (message === "worker-error") throw Error("VERSION_WORKER_FAILED");
    return message;
  };
  if (await next() !== "init" || await next({ name, password, skew }) !== "ready") throw Error("VERSION_WORKER_SETUP");
  return { name, call: (id: string, body?: object): Promise<Reply> => next({ id, body }) };
}

async function stop(child: ChildProcess) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const closed = once(child, "close");
  const timeout = setTimeout(() => child.kill(), 5000);
  try {
    if (child.connected) child.send("stop");
    const [code] = await closed;
    expect(code).toBe(0);
  } finally { clearTimeout(timeout); }
}

const epoch = Date.parse("2097-01-01T12:34:56.123Z");
const iso = (ms: number) => new Date(ms).toISOString();
const change = (at: number, note: string) => ({ status: "contacted", updatedAt: iso(at), adminNote: note });
const legacy = { status: "closed" };

it("WR-04 版本 " + mode + "，真實 Prisma、HTTP 與跨程序鎖等待", async () => {
  const reader = new PrismaClient({ adapter: new PrismaPg(connection) });
  const lock = new pg.Client(connection);
  const seed = async (id: string, at = epoch) => {
    await reader.inquiry.create({ data: {
      id, name: "本機合成測試", email: "version@example.invalid", message: "WR-04", updatedAt: new Date(at),
    } });
  };
  const read = async (id: string) => {
    const row = await reader.inquiry.findUniqueOrThrow({ where: { id } });
    return { at: row.updatedAt.getTime(), status: row.status, note: row.adminNote };
  };
  async function noEvents(label: string) {
    expect(await reader.outboxEvent.count()).toBe(0);
    console.log("PASS", label, "Outbox Δ0");
  }
  async function blocked(name: string) {
    const until = performance.now() + 10000;
    while (performance.now() < until) {
      const [result] = await reader.$queryRaw<{ waiting: boolean }[]>`
        SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname=current_database()
          AND usename=current_user AND application_name=${name} AND wait_event_type='Lock'
          AND cardinality(pg_blocking_pids(pid)) > 0) AS waiting`;
      if (result.waiting) return;
      await delay(20);
    }
    throw Error("VERSION_LOCK_NOT_OBSERVED");
  }
  async function race(id: string, a: Writer, first: object, b: Writer, second: object) {
    await lock.query("BEGIN");
    const tasks: Promise<Reply>[] = [];
    try {
      const held = await lock.query('SELECT id FROM inquiries WHERE id=$1 FOR UPDATE', [id]);
      expect(held.rowCount).toBe(1);
      tasks.push(a.call(id, first));
      await blocked(a.name);
      tasks.push(b.call(id, second));
      await blocked(b.name);
    } finally {
      await lock.query("ROLLBACK");
      await Promise.allSettled(tasks);
    }
    const replies = await Promise.all(tasks);
    console.log(id, "兩程序依序等鎖，HTTP", replies.map(r => r.http).join("/"));
    return replies.map(r => r.http);
  }
  const dbNow = async () => Number((await lock.query(
    "SELECT floor(extract(epoch from clock_timestamp()) * 1000)::bigint AS ms",
  )).rows[0].ms);

  try {
    await lock.connect();
    const guard = await lock.query(`SELECT current_database() = 'yongyu_r5_acceptance' AND current_user = 'yy_r5_test'
      AND inet_server_addr() = '127.0.0.1'::inet AND inet_server_port() = 54329
      AND current_setting('server_version_num') = '180007' AS ok`);
    if (!guard.rows[0]?.ok || await reader.inquiry.count() || await reader.outboxEvent.count()) throw Error("VERSION_DATABASE_GUARD");
    const fast = await writer("rh_fast", 86400000);
    await seed("v1");
    expect((await fast.call("v1", change(epoch, "甲"))).http).toBe(200);
    expect((await read("v1")).at).toBe(epoch + 1);
    expect((await fast.call("v1", change(epoch + 1, "乙"))).http).toBe(200);
    expect((await read("v1")).at).toBe(epoch + 2);
    expect((await fast.call("v1", legacy)).http).toBe(200);
    const after = await read("v1");
    console.log("V1", iso(epoch), iso(epoch + 1), iso(epoch + 2), iso(after.at));
    expect(after).toMatchObject({ status: "closed", note: "乙" });
    for (const at of [epoch, epoch + 1]) expect((await fast.call("v1", change(at, "舊"))).http).toBe(409);
    expect(await read("v1")).toEqual(after);
    if (mode === "baseline") {
      expect(after.at).toBeLessThan(epoch);
      await noEvents("V1 修補前已觀測倒退");
      return;
    }
    expect(after.at).toBe(epoch + 3);
    await noEvents("V1");

    const fixed = await writer("rh_fixed", epoch + 1);
    await seed("v2");
    for (const [i, patch] of [change(epoch, "甲"), change(epoch + 1, "乙"), legacy, legacy].entries()) {
      const reply = await fixed.call("v2", patch);
      expect([reply.http, reply.now]).toEqual([200, epoch + 1]);
      expect((await read("v2")).at).toBe(epoch + i + 1);
    }
    expect((await fixed.call("v2", change(epoch + 1, ""))).http).toBe(409);
    expect((await read("v2")).note).toBe("乙");
    await seed("v2-status", epoch + 1);
    for (const offset of [2, 3]) {
      expect((await fixed.call("v2-status", legacy)).http).toBe(200);
      expect((await read("v2-status")).at).toBe(epoch + offset);
    }
    await noEvents("V2 固定應用時鐘，資料庫時鐘不偽造");

    const slow = await writer("rh_slow", -86400000);
    for (const [id, first, second, expected, note, status, offset] of [
      ["v3-note", change(epoch, "甲"), legacy, [200, 200], "甲", "closed", 2],
      ["v3-status", legacy, change(epoch, "乙"), [200, 409], null, "closed", 1],
      ["v3-both", change(epoch, "甲"), change(epoch, "乙"), [200, 409], "甲", "contacted", 1],
    ] as const) {
      await seed(id);
      expect(await race(id, fast, first, slow, second)).toEqual(expected);
      expect(await read(id)).toEqual({ at: epoch + offset, note, status });
      await noEvents(id);
    }

    await seed("v4");
    for (const adminNote of ["", "新"]) {
      for (const updatedAt of [undefined, "bad", iso(epoch).replace("123Z", "1239Z")]) {
        expect((await fast.call("v4", { ...legacy, adminNote, updatedAt })).http).toBe(400);
      }
    }
    expect((await fast.call("missing", change(epoch, ""))).http).toBe(404);
    expect((await fast.call("v4", change(epoch, "甲"))).http).toBe(200);
    expect((await slow.call("v4", { ...legacy, updatedAt: iso(epoch) })).http).toBe(409);
    expect((await fast.call("v4", change(epoch + 1, ""))).http).toBe(200);
    expect((await slow.call("v4", { status: "newInquiry", updatedAt: iso(epoch + 2) })).http).toBe(200);
    expect(await read("v4")).toEqual({ note: "", at: epoch + 3, status: "newInquiry" });
    expect(await slow.call("v4")).toMatchObject({ http: 200, note: "", version: iso(epoch + 3) });
    await noEvents("V4");

    await seed("v5", Date.parse("2001-01-01T00:00:00.007Z"));
    const previous = await slow.call("v5");
    expect(previous.version).toBe("2001-01-01T00:00:00.007Z");
    const before = await dbNow();
    const result = await fast.call("v5", { ...legacy, updatedAt: previous.version });
    expect(result.http).toBe(200);
    const saved = await read("v5");
    expect(saved.at).toBeGreaterThanOrEqual(before);
    expect(saved.at).toBeLessThanOrEqual(await dbNow());
    expect(result.now - previous.now).toBeGreaterThan(170000000);
    const roundtrip = await slow.call("v5");
    expect(roundtrip.version).toBe(iso(saved.at));
    expect(await race("v5", slow, change(saved.at, "慢"), fast, change(saved.at, "快"))).toEqual([200, 409]);
    const latest = await read("v5");
    expect(latest.note).toBe("慢");
    expect(latest.at).toBeGreaterThan(saved.at);
    expect((await fast.call("v5")).version).toBe(iso(latest.at));
    await noEvents("V5 ±24h、UTC／亞洲台北與毫秒往返");
  } finally {
    const stopped = await Promise.allSettled([...children].map(stop));
    await reader.$disconnect();
    await lock.end();
    expect(stopped.every(result => result.status === "fulfilled")).toBe(true);
  }
}, 180000);
