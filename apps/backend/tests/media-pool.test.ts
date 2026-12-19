import { EventEmitter } from "node:events";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { expect, it, vi } from "vitest";
import { PrismaClient } from "../generated/prisma/client";
import { createMediaPolicy, mediaSelect } from "../src/modules/work/public-media";

it("兩次媒體 SELECT 占住隔離連線池時，詢價讀取必須排隊", async () => {
  const url = "/media/00000000-0000-4000-8000-000000000023.mp4";
  const sha256 = "b".repeat(64);
  const policy = createMediaPolicy({ version: 1, withdrawals: [], approvals: [{
    workId: "synthetic", url, sha256, kind: "video", scope: "public-work",
    approvedBy: "隔離測試", approvedAt: "2020-01-01T00:00:00.000Z",
  }] });
  // 真 Prisma、adapter-pg 和 pg.Pool，只替換最後一層連線。計數送達驅動的查詢，不開 socket。
  const statements: string[] = [];
  let resume!: () => void;
  const gate = new Promise<void>(resolve => { resume = resolve; });
  class OfflineClient extends EventEmitter {
    _queryable = true;
    connect(done: () => void) { queueMicrotask(done); }
    end(done: () => void) { queueMicrotask(done); }
    query({ text }: { text: string }, _values: unknown, reply: (error: Error | null, data?: object) => void) {
      if (!/^SELECT\b/.test(text)) return reply(Error("只允許合成讀取"));
      if (text.includes('"works"')) {
        statements.push("media");
        void gate.then(() => reply(null, {
          fields: ["id", "status", "coverImage", "images", "videoUrl"].map(name => ({
            name, dataTypeID: name === "images" ? 3802 : 25,
          })),
          rows: [["synthetic", "published", "", "[]", url]],
        }));
      } else if (text.includes('"inquiries"')) {
        statements.push("inquiry");
        reply(null, { fields: [{ name: "id", dataTypeID: 25 }], rows: [["synthetic"]] });
      } else reply(Error("未預期的查詢"));
    }
  }
  // PoolConfig 要求完整的 ClientBase。替身只實作池使用的回呼介面，刻意不繼承可連線的 pg.Client。
  const pool = new pg.Pool({ max: 2, Client: OfflineClient as unknown as NonNullable<pg.PoolConfig["Client"]> });
  expect(Reflect.get(pool, "Client")).toBe(OfflineClient);
  const adapter = new PrismaPg(pool);
  const inspected = await adapter.connect();
  expect(inspected.underlyingDriver()).toBe(pool);
  await inspected.dispose();
  const db = new PrismaClient({ adapter });
  const check = (path: string) => policy.resolve(path, ids =>
    db.work.findMany({ where: { id: { in: ids }, status: "published" }, select: mediaSelect }));
  const pending: Promise<unknown>[] = [];
  try {
    expect(await check("/media/absent")).toBeUndefined();
    expect(statements).toEqual([]);
    pending.push(check(url), check(url));
    await vi.waitFor(() => expect(statements).toEqual(["media", "media"]), { timeout: 5000 });
    pending.push(Promise.resolve(db.inquiry.findUnique({ where: { id: "synthetic" }, select: { id: true } })));
    await vi.waitFor(() => expect(pool.waitingCount).toBe(1), { timeout: 5000 });
    expect(pool.idleCount).toBe(0);
    expect(statements).toEqual(["media", "media"]);
    resume();
    expect(await Promise.all(pending)).toEqual([{ sha256 }, { sha256 }, { id: "synthetic" }]);
    expect(statements).toEqual(["media", "media", "inquiry"]);
    expect(pool.waitingCount).toBe(0);
  } finally {
    resume();
    await Promise.allSettled(pending);
    await db.$disconnect();
    await pool.end();
  }
}, 15000);

it("固定十條連線比較 A 與 B，媒體滿載皆留四槽，閒置時只有 A 能借給第五筆業務", async () => {
  class LocalClient extends EventEmitter {
    _queryable = true;
    connect(done: () => void) { queueMicrotask(done); }
    end(done: () => void) { queueMicrotask(done); }
  }
  const make = (max: number) => new pg.Pool({
    max, Client: LocalClient as unknown as NonNullable<pg.PoolConfig["Client"]>,
  });
  for (const separate of [false, true]) {
    const business = make(separate ? 4 : 10);
    const media = separate ? make(6) : business;
    const pools = [...new Set([business, media])];
    const files: pg.PoolClient[] = [];
    const held: pg.PoolClient[] = [];
    try {
      for (let i = 0; i < 6; i++) files.push(await media.connect());
      for (let i = 0; i < 4; i++) held.push(await business.connect());
      expect(pools.reduce((n, pool) => n + pool.totalCount, 0)).toBe(10);
      expect(business.waitingCount).toBe(0);
      for (const client of files.splice(0)) client.release();
      const fifth = business.connect();
      await new Promise<void>(resolve => setImmediate(resolve));
      expect(business.waitingCount).toBe(separate ? 1 : 0);
      if (separate) held.pop()!.release();
      held.push(await fifth);
      expect(business.waitingCount).toBe(0);
    } finally {
      for (const client of [...files, ...held]) client.release();
      await Promise.all(pools.map(pool => pool.end()));
    }
    for (const pool of pools) expect(pool.totalCount).toBe(0);
  }
});
