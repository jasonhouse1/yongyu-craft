import { once } from "node:events";
import { randomUUID } from "node:crypto";
import express from "express";
import jwt from "jsonwebtoken";
import { expect, it, vi } from "vitest";
import { memberProfileRouter } from "../src/modules/member/member-profile.controller";

const test = vi.hoisted(() => ({ signing: crypto.randomUUID(), findMany: vi.fn(), count: vi.fn(), findUnique: vi.fn() }));
vi.mock("../src/shared/auth/jwt", () => ({ JWT_SECRET: test.signing }));
vi.mock("../src/shared/db/prisma", () => ({ prisma: { inquiry: { findMany: test.findMany, count: test.count, findUnique: test.findUnique } } }));

it("會員歷史不因信箱或既有資料而改變回應", async () => {
  const app = express();
  app.use("/api/member", memberProfileRouter);
  const server = app.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw Error("缺少測試連接埠");
    const path = "http://127.0.0.1:" + address.port + "/api/member/inquiries?email=other@example.invalid";
    const get = (claims: object) => fetch(path, {
      headers: { Authorization: "Bearer " + jwt.sign(claims, test.signing, { expiresIn: "1m" }) },
    });
    const denied = await fetch(path);
    expect(denied.status).toBe(401);
    expect(denied.headers.get("cache-control")).toBe("private, no-store");
    expect((await get({ memberId: randomUUID() })).status).toBe(401);
    expect(test.findMany).not.toHaveBeenCalled();
    for (const name of ['empty', 'visitor', 'legacy', 'shared', 'SHARED', 'shared']) {
      const email = name + '@example.invalid';
      test.findMany.mockResolvedValue(name === 'empty' ? [] : [{ message: '合成詢價', email }]);
      const response = await get({ memberId: randomUUID(), email });
      expect(response.status).toBe(403);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(await response.json()).toEqual({ code: "INQUIRY_HISTORY_UNAVAILABLE" });
    }
    expect(test.findMany).not.toHaveBeenCalled();
    expect(test.count).not.toHaveBeenCalled();
    expect(test.findUnique).not.toHaveBeenCalled();
  } finally {
    server.close();
  }
});
