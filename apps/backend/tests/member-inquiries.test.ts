import { once } from "node:events";
import { randomUUID } from "node:crypto";
import express from "express";
import jwt from "jsonwebtoken";
import { expect, it, vi } from "vitest";
import { memberProfileRouter } from "../src/modules/member/member-profile.controller";

const test = vi.hoisted(() => ({ signing: crypto.randomUUID(), findMany: vi.fn(), count: vi.fn(), findUnique: vi.fn(), favorites: vi.fn(), work: vi.fn(), upsert: vi.fn(), remove: vi.fn() }));
vi.mock("../src/shared/auth/jwt", () => ({ JWT_SECRET: test.signing }));
vi.mock("../src/shared/db/prisma", () => ({ prisma: { inquiry: { findMany: test.findMany, count: test.count, findUnique: test.findUnique },
  favorite: { findMany: test.favorites, upsert: test.upsert, deleteMany: test.remove },
  work: { findFirst: test.work }, } }));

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

it("收藏查詢與新增限公開作品，下架後仍可移除", async () => {
  const app = express();
  app.use("/api/member", memberProfileRouter);
  const server = app.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw Error("缺少測試連接埠");
    const memberId = randomUUID();
    const claims = { memberId, email: "collector@example.invalid" };
    const request = (method: string, path = "") => fetch(
      "http://127.0.0.1:" + address.port + "/api/member/favorites" + path,
      { method, headers: { Authorization: "Bearer " + jwt.sign(claims, test.signing) } },
    );
    const row = { id: "ring", titleZh: "合成戒指", categoryId: "ring", coverImage: "/ring.webp", images: [] };
    const statuses = new Map([["ring", "published"], ["draft", "draft"]]);
    test.work.mockImplementation(async ({ where }) => statuses.get(where.id) === where.status ? row : null);
    test.favorites.mockImplementation(async ({ where, select }) => {
      expect(where).toEqual({ memberId, work: { status: "published" } });
      expect(select).toEqual({ work: { select: { id: true, titleZh: true, categoryId: true, status: true, coverImage: true, images: true, videoUrl: true } } });
      return statuses.get("ring") === where.work.status ? [{ work: { ...row, status: "published" } }] : [];
    });
    expect((await request("POST", "/ring")).status).toBe(200);
    const published = await request("GET");
    expect(published.headers.get("cache-control")).toBe("private, no-store");
    expect(await published.json()).toEqual({ items: [{ ...row, coverImage: "" }] });
    for (const status of ["archived", "draft"]) {
      statuses.set("ring", status);
      expect(await (await request("GET")).json()).toEqual({ items: [] });
      expect((await request("POST", "/ring")).status).toBe(404);
    }
    expect(test.remove).not.toHaveBeenCalled();
    statuses.set("ring", "published");
    expect(await (await request("GET")).json()).toEqual({ items: [{ ...row, coverImage: "" }] });
    statuses.set("ring", "archived");
    const draft = await request("POST", "/draft");
    const missing = await request("POST", "/missing");
    expect([draft.status, missing.status]).toEqual([404, 404]);
    expect(await draft.json()).toEqual(await missing.json());
    expect(test.upsert).toHaveBeenCalledTimes(1);
    expect((await request("DELETE", "/ring")).ok).toBe(true);
    expect(test.remove).toHaveBeenCalledWith({ where: { memberId, workId: "ring" } });
  } finally {
    server.close();
  }
});
