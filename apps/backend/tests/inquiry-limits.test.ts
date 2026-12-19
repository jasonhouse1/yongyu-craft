import { randomUUID } from "node:crypto";
import { once } from "node:events";
import express from "express";
import { expect, it, vi } from "vitest";
import { adminAuthMiddleware } from "../src/shared/middleware/admin-auth.middleware";
import { adminOperation, createInquiryLimits } from "../src/shared/middleware/inquiry-limits";

it("中介層對照，手動將一般限流掛在最前時，仍會先耗共用來源額度", async () => {
  const session = randomUUID();
  vi.stubEnv("ADMIN_SECRET_KEY", session);
  let now = 0;
  const limits = createInquiryLimits(undefined, () => now);
  const app = express();
  app.locals.inquiryLimits = limits;
  app.use("/api", limits.general);
  app.use("/api/admin", adminAuthMiddleware, adminOperation);
  app.get("/api/admin/:group", (_req, res) => res.sendStatus(200));
  app.get("/api/inquiries/:id", (_req, res) => res.sendStatus(404));
  app.post("/api/inquiries", (req, res) => {
    const release = limits.submit(req, res);
    if (!release) return;
    try { res.sendStatus(201); } finally { release(); }
  });
  app.post(["/api/member/login", "/api/member/register"], limits.memberAdmission, (_req, res) => res.sendStatus(400));
  const server = app.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw Error("缺少測試連接埠");
    const base = "http://127.0.0.1:" + address.port + "/api/";
    let requests = 0;
    const call = (path: string, method = "GET", authorized = false) => {
      requests++;
      return fetch(base + path, { method, headers: {
        "x-forwarded-for": "192.0.2." + requests,
        ...(authorized && { "x-admin-key": session }),
      } });
    };
    for (let i = 0; i < 5; i++) expect((await call("inquiries/missing")).status).toBe(404);
    for (let i = 0; i < 5; i++) expect((await call("inquiries", "POST")).status).toBe(201);
    const limited = await call("inquiries", "POST");
    expect(limited.status).toBe(429);
    expect(limited.headers.get("Retry-After")).toBe("3600");
    expect(limited.headers.get("Cache-Control")).toBe("no-store");
    for (let i = 0; i < 10; i++) expect((await call("admin/works", "GET", true)).status).toBe(200);
    expect((await call("admin/inquiries", "GET", true)).status).toBe(200);
    for (let i = 0; i < 10; i++) expect((await call("admin/works")).status).toBe(401);
    expect((await call("admin/inquiries")).status).toBe(429);
    for (let i = 0; i < 10; i++) {
      expect((await call(i % 2 ? "member/login" : "member/register", "POST")).status).toBe(400);
    }
    expect((await call("member/login", "POST")).status).toBe(429);
    while (requests < 100) expect((await call("inquiries/missing")).status).toBe(404);
    expect((await call("inquiries/missing")).status).toBe(429);
    now += 900_000;
    expect((await call("admin/works")).status).toBe(401);
    expect((await call("inquiries", "POST")).status).toBe(429);
  } finally {
    server.close();
    vi.unstubAllEnvs();
  }
});

it("注入分級額度，忙碌的對帳不扣次且不影響其他操作", async () => {
  const rule = (max: number) => ({ max, windowMs: 60_000 });
  const policy = {
    operations: { ADMIN_READ: rule(12), ADMIN_WRITE: rule(4), REVIEW_RATE: rule(2) },
    reviewParallel: 1, submitParallel: 1, submitTotal: rule(8), authTotal: rule(20), loginAccount: rule(2),
  };
  expect(() => createInquiryLimits({ ...policy, reviewParallel: 0 })).toThrow("LIMIT_POLICY_INVALID");
  const limits = createInquiryLimits(policy);
  const app = express();
  let unblock!: () => void;
  const pause = new Promise<void>(resolve => { unblock = resolve; });
  let start!: () => void;
  const started = new Promise<void>(resolve => { start = resolve; });
  let scans = 0;
  app.get("/review", async (_req, res) => {
    const release = limits.operation(res, "REVIEW_RATE");
    if (!release) return;
    try {
      scans++;
      start();
      await pause;
      res.sendStatus(200);
    } finally { release(); }
  });
  app.get("/read", (_req, res) => {
    if (limits.operation(res, "ADMIN_READ")) res.sendStatus(200);
  });
  app.put("/write", (_req, res) => {
    if (limits.operation(res, "ADMIN_WRITE")) res.sendStatus(409);
  });
  const server = app.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw Error("缺少測試連接埠");
    function status(path: string, method = "GET") {
      return fetch("http://127.0.0.1:" + (address as import("node:net").AddressInfo).port + path, { method })
        .then(response => response.status);
    }
    const first = status("/review");
    await started;
    expect(await status("/review")).toBe(429);
    expect(scans).toBe(1);
    for (let i = 0; i < 12; i++) expect(await status("/read")).toBe(200);
    expect(await status("/read")).toBe(429);
    for (let i = 0; i < 4; i++) expect(await status("/write", "PUT")).toBe(409);
    expect(await status("/write", "PUT")).toBe(429);
    unblock();
    expect(await first).toBe(200);
    expect(await status("/review")).toBe(200);
    expect(await status("/review")).toBe(429);
  } finally {
    unblock();
    server.close();
  }
});
