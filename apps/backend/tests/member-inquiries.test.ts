import { once } from "node:events";
import { randomUUID } from "node:crypto";
import express from "express";
import jwt from "jsonwebtoken";
import { expect, it, vi } from "vitest";
import { memberProfileRouter } from "../src/modules/member/member-profile.controller";

const test = vi.hoisted(() => ({ signing: crypto.randomUUID(), findMany: vi.fn(async () => []) }));
vi.mock("../src/shared/auth/jwt", () => ({ JWT_SECRET: test.signing }));
vi.mock("../src/shared/db/prisma", () => ({ prisma: { inquiry: { findMany: test.findMany } } }));

it("會員清單使用已驗證的身分，不以查詢參數換人，也不選取管理備註", async () => {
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
    const email = "test-member@example.invalid";
    const response = await get({ memberId: randomUUID(), email });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(test.findMany).toHaveBeenCalledWith({
      where: { email }, orderBy: { createdAt: "desc" },
      select: { id: true, inquiryType: true, status: true, message: true, createdAt: true },
    });
  } finally {
    server.close();
  }
});
