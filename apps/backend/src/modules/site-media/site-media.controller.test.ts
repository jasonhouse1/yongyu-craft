import type { AddressInfo } from "node:net";
import express from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadApprovalKeyState } from "./hero-approval";
import { buildSiteMediaRouters } from "./site-media.controller";
import { createSiteMediaService } from "./site-media.service";
import { MemoryStore } from "./testing/memory-store";

const ADMIN = "test-admin-key-not-real";
let base = "";
let close: () => void;

beforeAll(async () => {
  process.env.ADMIN_SECRET_KEY = ADMIN;
  // 與正式組裝相同的預設：寫入關閉、身分不可用、公鑰未設定
  const svc = createSiteMediaService({
    store: new MemoryStore(),
    assets: { load: async () => { throw new Error("should not fetch"); } },
    approvalKey: loadApprovalKeyState(undefined),
    writesEnabled: false,
  });
  const { admin, pub } = buildSiteMediaRouters(svc);
  const app = express();
  app.use(express.json());
  app.use("/api/admin/site-media", admin);
  app.use("/api/site-media", pub);
  const server = app.listen(0);
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  close = () => server.close();
});
afterAll(() => close?.());

const call = (path: string, init: RequestInit = {}, key: string | null = ADMIN) =>
  fetch(base + path, { ...init, headers: { "content-type": "application/json", ...(key ? { "x-admin-key": key } : {}), ...(init.headers ?? {}) } });

describe("路由（正式預設組態）", () => {
  it("沒有 Admin Key → 401", async () => {
    expect((await call("/api/admin/site-media/slots/hero.ring", {}, null)).status).toBe(401);
  });
  it("錯誤 Admin Key → 401", async () => {
    expect((await call("/api/admin/site-media/slots/hero.ring", {}, "wrong")).status).toBe(401);
  });
  it("讀取版位可用，回應 no-store", async () => {
    const r = await call("/api/admin/site-media/slots/hero.ring");
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("no-store");
  });
  it.each([
    ["POST", "/api/admin/site-media/assets", { storageKey: "x" }],
    ["POST", "/api/admin/site-media/assets/a1/provenance", { status: "verified", ref: "r" }],
    ["PUT", "/api/admin/site-media/slots/hero.ring/draft", { lockVersion: 0, draft: {} }],
    ["POST", "/api/admin/site-media/slots/hero.ring/submit", { lockVersion: 0, versionId: "v" }],
    ["POST", "/api/admin/site-media/slots/hero.ring/publish", { lockVersion: 0, approval: {} }],
    ["POST", "/api/admin/site-media/slots/hero.ring/rollback", { lockVersion: 0, sourceVersionId: "v", approval: {} }],
  ])("%s %s → 503 寫入未啟用（不抓檔、不寫入）", async (method, path, body) => {
    const r = await call(path, { method, body: JSON.stringify(body) });
    expect(r.status).toBe(503);
    expect(((await r.json()) as { code: string }).code).toBe("HERO_WRITES_DISABLED");
    expect(r.headers.get("cache-control")).toBe("no-store");
  });
  it("前端傳 approvedBy 或任何身分欄位都無法放行發布", async () => {
    const r = await call("/api/admin/site-media/slots/hero.ring/publish", {
      method: "POST", body: JSON.stringify({ lockVersion: 0, approval: {}, approvedBy: "director", identity: { canPublishHero: true } }),
    });
    expect(r.status).toBe(503);
  });
  it("公開讀取：無發布版本 → 204", async () => {
    const r = await fetch(`${base}/api/site-media/hero.ring`);
    expect(r.status).toBe(204);
  });
});

describe("寫入開啟但身分不可用", () => {
  it("發布仍 503 HERO_PUBLISH_IDENTITY_UNAVAILABLE", async () => {
    const svc = createSiteMediaService({
      store: new MemoryStore(), assets: { load: async () => { throw new Error("x"); } },
      approvalKey: loadApprovalKeyState(undefined), writesEnabled: true,
    });
    const { admin } = buildSiteMediaRouters(svc);
    const app = express();
    app.use(express.json());
    app.use("/a", admin);
    const server = app.listen(0);
    await new Promise((r) => server.once("listening", r));
    const port = (server.address() as AddressInfo).port;
    const r = await fetch(`http://127.0.0.1:${port}/a/slots/hero.ring/publish`, {
      method: "POST", headers: { "content-type": "application/json", "x-admin-key": ADMIN }, body: JSON.stringify({ lockVersion: 0, approval: {} }),
    });
    server.close();
    expect(r.status).toBe(503);
    expect(((await r.json()) as { code: string }).code).toBe("HERO_PUBLISH_IDENTITY_UNAVAILABLE");
  });
});
