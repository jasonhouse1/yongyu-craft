import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { mediaRevision } from "../src/modules/work/media-authority";
import ledger from "../src/modules/work/media-approvals.json";
import { createApplication } from "../src/application";
import type { Request, Response } from "express";
import { createInquiryLimits } from "../src/shared/middleware/inquiry-limits";
import { mediaParallel } from "../src/modules/work/media-access";
import { createShutdown } from "../src/shared/shutdown";

const fixture = vi.hoisted(() => ({
  findMany: vi.fn(), head: vi.fn(),
  url: "/media/00000000-0000-4000-8000-000000000022.mp4",
}));
vi.mock("../src/shared/db/prisma", () => {
  const tx = {
    work: { findMany: fixture.findMany, count: async () => 1 },
    inquiry: { create: async () => ({ id: "synthetic", createdAt: new Date() }) },
    outboxEvent: { createMany: async () => ({ count: 2 }) },
    $executeRaw: async () => 1, $queryRaw: fixture.head,
  };
  return { prisma: { ...tx, $transaction: (run: (db: typeof tx) => unknown) => run(tx) } };
});
// 不載入未受測的會員簽發設定。若有會員驗證誤入本案例，存取未提供的匯出即失敗。
vi.mock("../src/shared/auth/jwt", () => ({}));
vi.mock("../src/modules/work/media-approvals.json", () => ({
  default: { version: 1, revision: 1, withdrawals: [], approvals: [{
    workId: "synthetic", url: fixture.url, sha256: "a".repeat(64), kind: "video", scope: "public-work",
    approvedAt: "2020-01-01T00:00:00.000Z", approvedBy: "隔離測試",
  }] },
}));

// 測實際 Express 掛載順序與 Prisma 呼叫邊界。兩份獨立的應用狀態模擬兩個程序，不啟動輪詢器。
const rate = { max: 1, windowMs: 60000 };
const policy = {
  operations: { ADMIN_READ: rate, ADMIN_WRITE: rate, REVIEW_RATE: rate },
  reviewParallel: 1, submitParallel: 1, submitTotal: rate, authTotal: rate, loginAccount: rate,
};
const create = () => createApplication({ isDev: false, policy, isStopping: () => false }).app.listen(0, "127.0.0.1");

it("CAP-01～03 同來源百次查核後媒體仍限流，合法詢價與驗權管理不受影響", async () => {
  const session = randomUUID();
  vi.stubEnv("ADMIN_SECRET_KEY", session);
  fixture.head.mockResolvedValue([mediaRevision(ledger).binding]);
  const servers = [create(), create()];
  const media = "/works" + fixture.url;
  fixture.findMany.mockResolvedValue([{ id: "synthetic", status: "published", coverImage: "", videoUrl: fixture.url }]);
  try {
    const [first, second] = await Promise.all(servers.map(async server => {
      if (!server.listening) await once(server, "listening");
      const address = server.address();
      if (!address || typeof address === "string") throw Error("測試服務未就緒");
      let calls = 0;
      return async (path: string, method = "GET", valid = false, authorized = path.startsWith("/admin/")) => {
        const response = await fetch("http://127.0.0.1:" + address.port + "/api" + path, {
          method, redirect: "error",
          body: valid ? JSON.stringify({ name: "合成測試", email: "test@example.invalid", message: "容量驗收" }) : undefined,
          headers: {
            "content-type": "application/json", "x-service": "internal", "x-media-policy": "revision-v1",
            "x-real-ip": "192.0.2.2", forwarded: "for=192.0.2.1",
            "x-forwarded-for": "192.0.2." + ++calls,
            ...(authorized && { "x-admin-key": session }),
          },
        });
        await response.arrayBuffer();
        return response;
      };
    }));
    // 無候選不進 DB。候選查詢拋錯要關閉，兩種情況依然消耗媒體額度。
    expect((await first("/works/media/absent")).status).toBe(404);
    expect(fixture.findMany).not.toHaveBeenCalled();
    fixture.findMany.mockRejectedValueOnce(Error("合成資料存取失敗"));
    expect((await first(media)).status).toBe(404);
    for (let i = 0; i < 98; i++) expect((await first(media)).status).toBe(200);
    expect(fixture.findMany).toHaveBeenCalledTimes(99);
    expect(fixture.findMany).toHaveBeenLastCalledWith(expect.objectContaining({
      where: { id: { in: ["synthetic"] }, status: "published" },
    }));
    for (const blocked of [await first(media), await first(media, "HEAD"), await first(media.toUpperCase() + "/"),
      await first(media, "GET", false, true)]) {
      expect(blocked.status).toBe(429);
      expect(Number(blocked.headers.get("Retry-After"))).toBeGreaterThan(0);
      expect(blocked.headers.get("Cache-Control")).toContain("no-store");
    }
    expect(fixture.findMany).toHaveBeenCalledTimes(99);
    expect((await first("/inquiries", "POST", true)).status).toBe(201);
    expect((await first("/admin/works")).status).toBe(200);
    expect((await first("/inquiries", "POST", true)).status).toBe(429);
    expect((await first("/admin/works")).status).toBe(429);
    expect((await first("/admin/works", "POST")).status).toBe(400);
    expect((await first("/admin/inquiries?review=1", "GET", false, false)).status).toBe(401);
    expect((await first("/admin/works", "GET", false, false)).status).toBe(429);
    expect((await first("/inquiries/missing")).status).toBe(404);
    expect((await second(media)).status).toBe(200);
    expect(fixture.findMany).toHaveBeenCalledTimes(101);
    // 無效載荷用 400 證明已進入應用驗證，絕不建單。
    for (const [path, method] of [["/inquiries", "POST"], ["/admin/works?limit=0", "GET"]]) {
      expect((await second(path, method)).status).toBe(400);
      expect((await second(path, method)).status).toBe(429);
    }
    expect((await second(media)).status).toBe(200);
    expect(fixture.findMany).toHaveBeenCalledTimes(102);
  } finally {
    vi.unstubAllEnvs();
    await Promise.all(servers.map(server => new Promise<void>(resolve => {
      server.close(() => resolve());
      server.closeAllConnections();
    })));
  }
}, 30000);

it("CAP-07 媒體計數空間飽和時保留詢價、管理和一般配額，過期後回收", () => {
  let now = 0;
  const limits = createInquiryLimits(policy, () => now);
  const req = (i: number) => ({ ip: "10.0." + Math.floor(i / 256) + "." + i % 256 }) as Request;
  const res = { set: vi.fn().mockReturnThis(), status: vi.fn().mockReturnThis(), json: vi.fn() } as unknown as Response;
  const next = vi.fn();
  for (let i = 0; i < 4095; i++) limits.media(req(i), res, next);
  expect(next).toHaveBeenCalledTimes(4095);
  limits.media(req(4095), res, next);
  expect(next).toHaveBeenCalledTimes(4095);
  expect(res.status).toHaveBeenCalledWith(429);
  limits.media(req(0), res, next);
  expect(next).toHaveBeenCalledTimes(4096);
  limits.media(req(1), res, next);
  expect(next).toHaveBeenCalledTimes(4096);
  limits.general(req(4095), res, next);
  expect(next).toHaveBeenCalledTimes(4097);
  for (const release of [limits.submit(req(4095), res), limits.operation(res, "ADMIN_READ"),
    limits.operation(res, "ADMIN_WRITE"), limits.operation(res, "REVIEW_RATE")]) {
    expect(release).toBeTypeOf("function");
    release?.();
  }
  now += 900_000;
  limits.media(req(4095), res, next);
  expect(next).toHaveBeenCalledTimes(4098);
});

it("CAP-06／08 客戶端提前離線，未完成交易仍占槽，停機先排空再斷線", async () => {
  let stopping = false;
  const { app, httpWork } = createApplication({ isDev: false, policy, isStopping: () => stopping });
  const server = app.listen(0, "127.0.0.1");
  let resume!: () => void;
  const held = new Promise<void>(resolve => { resume = resolve; });
  const abort = new AbortController();
  const disconnect = vi.fn(async () => {});
  const exit = vi.fn();
  let waiting = 0;
  const reads: Promise<unknown>[] = [];
  try {
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw Error("測試服務未就緒");
    const target = "http://127.0.0.1:" + address.port + "/api/works" + fixture.url;
    fixture.head.mockResolvedValue([mediaRevision(ledger).binding]);
    for (let i = 0; i < mediaParallel; i++) {
      fixture.findMany.mockImplementationOnce(async () => {
        waiting++;
        await held;
        waiting--;
        throw Error("合成逾時");
      });
      reads.push(fetch(target, { signal: abort.signal }).catch(() => undefined));
    }
    await vi.waitFor(() => expect(waiting).toBe(mediaParallel));
    abort.abort();
    await Promise.all(reads);
    const busy = await fetch(target);
    expect(busy.status).toBe(429);
    expect(busy.headers.get("retry-after")).toBe("1");
    const stop = createShutdown({
      graceMs: 5000, closeBudgetMs: 500, markUnready: () => { stopping = true; },
      stopScheduling() {}, closeHttp: async () => {}, drain: httpWork.drain, disconnect,
      forceClose: () => server.closeAllConnections(), exit,
    });
    const closed = stop();
    expect((await fetch(target)).status).toBe(503);
    expect(disconnect).not.toHaveBeenCalled();
    resume();
    await closed;
    expect(waiting).toBe(0);
    expect(disconnect).toHaveBeenCalledOnce();
    expect(exit).toHaveBeenCalledWith(0);
    fixture.findMany.mockResolvedValue([{ id: "synthetic", status: "published", coverImage: "", videoUrl: fixture.url }]);
    const restarted = create();
    try {
      await once(restarted, "listening");
      const addr = restarted.address();
      if (!addr || typeof addr === "string") throw Error("測試服務未就緒");
      expect((await fetch("http://127.0.0.1:" + addr.port + "/api/works" + fixture.url)).status).toBe(200);
    } finally {
      restarted.close();
      restarted.closeAllConnections();
    }
  } finally {
    resume();
    abort.abort();
    await Promise.allSettled(reads);
    server.close();
    server.closeAllConnections();
    await httpWork.drain();
  }
});
