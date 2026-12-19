import { once } from "node:events";
import express from "express";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { createHttpWork } from "../src/shared/shutdown";
import { workRouter, checkWorkMedia } from "../src/modules/work/work.controller";
import { memberProfileRouter } from "../src/modules/member/member-profile.controller";
import { mediaRevision } from "../src/modules/work/media-authority";
import { createMediaAccess, publicMedia } from "../src/modules/work/media-access";
import type { PrismaClient } from "../generated/prisma/client";

const row = {
  id: "sample", slug: "sample-slug", categoryId: "ring", titleZh: "測試", status: "published",
  coverImage: "/media/00000000-0000-4000-8000-000000000001.webp",
  images: [{ url: "/pending-image", internal: "nested-private" }], videoUrl: "/pending-video",
  createdAt: new Date(), updatedAt: new Date(),
};
const db = vi.hoisted(() => ({
  work: { findFirst: vi.fn(), findMany: vi.fn(), count: vi.fn(), update: vi.fn() },
  favorite: { findMany: vi.fn() },
}));
vi.mock("../src/shared/db/prisma", () => ({ prisma: db }));
vi.mock("../src/shared/outbox/outbox-processor", () => ({ outboxProcessor: { publish: async () => {} } }));
vi.mock("../src/shared/middleware/member-auth.middleware", () => ({
  memberAuthMiddleware(req: express.Request & { member: object }, _res: express.Response, next: express.NextFunction) {
    req.member = { memberId: "synthetic-member" };
    next();
  },
}));
const app = express();
const pending = createHttpWork();
app.locals.httpWork = pending;
app.get("/works/media/:filename", checkWorkMedia);
app.use("/works", workRouter);
app.use("/member", memberProfileRouter);
const server = app.listen(0, "127.0.0.1");
let base: string;
beforeAll(async () => {
  if (!server.listening) await once(server, "listening");
  const addr = server.address();
  if (!addr || typeof addr === "string") throw Error("測試服務未就緒");
  base = "http://127.0.0.1:" + addr.port;
  db.work.findFirst.mockImplementation(({ where }) => where.id === row.id || where.slug === row.slug ? row : null);
  db.work.findMany.mockResolvedValue([row]);
  db.work.count.mockResolvedValue(1);
  db.work.update.mockResolvedValue({});
  db.favorite.findMany.mockResolvedValue([{ work: row }]);
});
afterAll(() => new Promise<void>(resolve => server.close(() => resolve())));

const routes = ["/works", "/works/featured", "/works/search?q=test", "/works/sample", "/works/sample-slug", "/member/favorites"];
for (const route of routes) {
  it(route + " 不得回傳未核准網址及巢狀資料", async () => {
    const res = await fetch(base + route);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("no-store");
    const body = await res.json() as { items?: unknown[]; relatedWorks?: unknown[] };
    const records = body.items ?? [body, ...(body.relatedWorks ?? [])];
    expect(records).toHaveLength(body.items ? 1 : 2);
    for (const record of records) {
      expect(record).toMatchObject({ id: row.id, coverImage: "", images: [] });
      expect(record).not.toHaveProperty("videoUrl");
    }
    expect(JSON.stringify(body)).not.toMatch(/nested-private|pending-|\/media\//);
  });
}

it("六個 DTO 出口每份回應只核對一次，舊清冊在主庫撤回後隱藏所有圖及相關作品圖", async () => {
  const sha256 = "a".repeat(64);
  const at = "2020-01-01T00:00:00.000Z";
  const first = { version: 1, revision: 1, withdrawals: [], approvals: [{
    workId: row.id, url: row.coverImage, sha256, kind: "image", scope: "public-work", approvedAt: at, approvedBy: "合成測試",
  }] };
  const history = [mediaRevision(first).binding];
  const tx = { $executeRaw: async () => 1, $queryRaw: vi.fn(async () => history) };
  const access = createMediaAccess(first, {
    $transaction: (read: (tx: unknown) => unknown) => read(tx),
  } as unknown as PrismaClient);
  const spy = vi.spyOn(publicMedia, "projector").mockImplementation(access.projector);
  try {
    for (const visible of [true, false]) {
      if (!visible) history.unshift(mediaRevision({ ...first, revision: 2, withdrawals: [
        { url: row.coverImage, sha256, withdrawnAt: at, reason: "測試撤回" },
      ] }).binding);
      for (const route of routes) {
        tx.$queryRaw.mockClear();
        const res = await fetch(base + route);
        expect(res.status).toBe(200);
        expect(res.headers.get("x-media-policy")).toBe("revision-v1");
        const body = await res.text();
        expect(body.includes(row.coverImage + "?v=" + sha256)).toBe(visible);
        if (!visible) expect(body).not.toContain("/media/");
        expect(tx.$queryRaw).toHaveBeenCalledOnce();
      }
    }
  } finally {
    spy.mockRestore();
  }
});

it("空白授權清冊不公開檔案決策，也不為未知檔案讀取作品", async () => {
  const before = db.work.findMany.mock.calls.length;
  const res = await fetch(base + "/works" + row.coverImage);
  expect(res.status).toBe(404);
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(await res.text()).toBe("");
  expect(db.work.findMany.mock.calls.length).toBe(before);
});

it("作品 HTTP 已回應，瀏覽數更新落定前不得排空", async () => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  db.work.update.mockReturnValueOnce(held);
  const res = await fetch(base + "/works/sample");
  expect(res.status).toBe(200);
  await res.json();
  let drained = false;
  const closing = pending.drain().then(() => { drained = true; });
  await new Promise<void>(resolve => setImmediate(resolve));
  expect(drained).toBe(false);
  release();
  await closing;
  expect(drained).toBe(true);
});
