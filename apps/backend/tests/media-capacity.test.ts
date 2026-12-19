import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { createApplication } from "../src/application";

const fixture = vi.hoisted(() => ({
  findMany: vi.fn(),
  url: "/media/00000000-0000-4000-8000-000000000022.mp4",
}));
vi.mock("../src/shared/db/prisma", () => ({ prisma: { work: { findMany: fixture.findMany } } }));
// 不載入未受測的會員簽發設定。若有會員驗證誤入本案例，存取未提供的匯出即失敗。
vi.mock("../src/shared/auth/jwt", () => ({}));
vi.mock("../src/modules/work/media-approvals.json", () => ({
  default: { version: 1, withdrawals: [], approvals: [{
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

it("同來源媒體查核用盡一般額度會擋下詢價與管理，另一副本獨立計數", async () => {
  const session = randomUUID();
  vi.stubEnv("ADMIN_SECRET_KEY", session);
  const servers = [create(), create()];
  const media = "/works" + fixture.url;
  fixture.findMany.mockResolvedValue([{ id: "synthetic", status: "published", coverImage: "", videoUrl: fixture.url }]);
  try {
    const [first, second] = await Promise.all(servers.map(async server => {
      if (!server.listening) await once(server, "listening");
      const address = server.address();
      if (!address || typeof address === "string") throw Error("測試服務未就緒");
      let calls = 0;
      return async (path: string, method = "GET") => {
        const response = await fetch("http://127.0.0.1:" + address.port + "/api" + path, {
          method, redirect: "error", headers: {
            "x-forwarded-for": "192.0.2." + ++calls,
            ...(path.startsWith("/admin/") && { "x-admin-key": session }),
          },
        });
        await response.arrayBuffer();
        return response;
      };
    }));
    // 無候選不進 DB。候選查詢拋錯要關閉，兩種情況依然消耗一般額度。
    expect((await first("/works/media/absent")).status).toBe(404);
    expect(fixture.findMany).not.toHaveBeenCalled();
    fixture.findMany.mockRejectedValueOnce(Error("合成資料存取失敗"));
    expect((await first(media)).status).toBe(404);
    for (let i = 0; i < 98; i++) expect((await first(media)).status).toBe(200);
    expect(fixture.findMany).toHaveBeenCalledTimes(99);
    expect(fixture.findMany).toHaveBeenLastCalledWith(expect.objectContaining({
      where: { id: { in: ["synthetic"] }, status: "published" },
    }));
    for (const blocked of [await first(media), await first("/inquiries", "POST"), await first("/admin/works?limit=0")]) {
      expect(blocked.status).toBe(429);
      expect(Number(blocked.headers.get("Retry-After"))).toBeGreaterThan(0);
      expect(blocked.headers.get("Cache-Control")).toContain("no-store");
    }
    expect(fixture.findMany).toHaveBeenCalledTimes(99);
    expect((await second(media)).status).toBe(200);
    expect(fixture.findMany).toHaveBeenCalledTimes(100);
    // 無效載荷用 400 證明已進入應用驗證，絕不建單。
    for (const [path, method] of [["/inquiries", "POST"], ["/admin/works?limit=0", "GET"]]) {
      expect((await second(path, method)).status).toBe(400);
      expect((await second(path, method)).status).toBe(429);
    }
    expect((await second(media)).status).toBe(200);
    expect(fixture.findMany).toHaveBeenCalledTimes(101);
  } finally {
    vi.unstubAllEnvs();
    await Promise.all(servers.map(server => new Promise<void>(resolve => {
      server.close(() => resolve());
      server.closeAllConnections();
    })));
  }
}, 30000);
