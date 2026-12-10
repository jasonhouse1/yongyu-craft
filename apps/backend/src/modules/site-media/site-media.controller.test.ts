import type { AddressInfo } from "node:net";
import express from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildSiteMediaRouters } from "./site-media.controller";
import { createSiteMediaService } from "./site-media.service";
import type { SiteMediaStore } from "./store";
import { MemoryStore } from "./testing/memory-store";

const ADMIN = "test-admin-key-not-real";
const servers: (() => void)[] = [];

/** 任何存取都記錄的資料層：用來證明「未啟用時不查新表」。 */
function untouchableStore() {
  const hits: string[] = [];
  const store = new Proxy({} as SiteMediaStore, {
    get: (_t, k) => {
      hits.push(String(k));
      return async () => { throw new Error(`table "site_media_slots" does not exist (${String(k)})`); };
    },
  });
  return { store, hits };
}

async function mount(opts: { store: SiteMediaStore; readsEnabled: boolean; writesEnabled: boolean }) {
  const svc = createSiteMediaService({
    store: opts.store,
    assets: { load: async () => { throw new Error("should not fetch"); } },
    environment: "ci",
    readsEnabled: opts.readsEnabled,
    writesEnabled: opts.writesEnabled,
    log: () => undefined,
  });
  const { admin, pub } = buildSiteMediaRouters(svc);
  const app = express();
  app.use(express.json());
  app.use("/api/admin/site-media", admin);
  app.use("/api/site-media", pub);
  const server = app.listen(0);
  await new Promise((r) => server.once("listening", r));
  servers.push(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return (path: string, init: RequestInit = {}, key: string | null = ADMIN) =>
    fetch(base + path, { ...init, headers: { "content-type": "application/json", ...(key ? { "x-admin-key": key } : {}), ...(init.headers ?? {}) } });
}
const codeOf = async (r: Response) => ((await r.json()) as { code: string }).code;

beforeAll(() => {
  process.env.ADMIN_SECRET_KEY = ADMIN;
});
afterAll(() => servers.forEach((c) => c()));

const WRITES: [string, string, unknown][] = [
  ["POST", "/api/admin/site-media/assets", { storageKey: "x" }],
  ["POST", "/api/admin/site-media/uploads", { not: "bytes" }],
  ["POST", "/api/admin/site-media/assets/a1/provenance", { status: "verified", ref: "r" }],
  ["PUT", "/api/admin/site-media/slots/hero.ring/draft", { lockVersion: 0, draft: {} }],
  ["POST", "/api/admin/site-media/slots/hero.ring/submit", { lockVersion: 0, versionId: "v" }],
  ["POST", "/api/admin/site-media/slots/hero.ring/publish", { lockVersion: 0, approval: {} }],
  ["POST", "/api/admin/site-media/slots/hero.ring/rollback", { lockVersion: 0, sourceVersionId: "v", approval: {} }],
  ["POST", "/api/admin/site-media/slots/hero.ring/takedown", { lockVersion: 0, reason: "r" }],
];

describe("正式預設組態（讀寫皆關、資料表不存在）— G2 F07 零副作用", () => {
  const { store, hits } = untouchableStore();
  let call: Awaited<ReturnType<typeof mount>>;
  beforeAll(async () => {
    call = await mount({ store, readsEnabled: false, writesEnabled: false });
  });

  it("沒有／錯誤 Admin Key → 401", async () => {
    expect((await call("/api/admin/site-media/slots/hero.ring", {}, null)).status).toBe(401);
    expect((await call("/api/admin/site-media/slots/hero.ring", {}, "wrong")).status).toBe(401);
  });
  it("公開 GET → 204", async () => {
    const pub = await call("/api/site-media/hero.ring", {}, null);
    expect(pub.status).toBe(204);
    expect(pub.headers.get("cache-control")).toBe("no-store"); // G2-R2 R2-04：驗收期間公開也不快取
  });
  it("公開圖片 GET → 404（前台用預設圖），no-store、nosniff", async () => {
    const img = await call("/api/site-media/hero.ring/image", {}, null);
    expect(img.status).toBe(404);
    expect(img.headers.get("cache-control")).toBe("no-store");
    expect(img.headers.get("x-content-type-options")).toBe("nosniff");
  });
  it("後台 GET（版位、預覽、素材內容）→ 503 HERO_READS_DISABLED，no-store", async () => {
    for (const p of ["/api/admin/site-media/slots/hero.ring", "/api/admin/site-media/slots/hero.ring/preview?versionId=x", "/api/admin/site-media/assets/a1/content"]) {
      const r = await call(p);
      expect(r.status).toBe(503);
      expect(r.headers.get("cache-control")).toBe("no-store");
      expect(await codeOf(r)).toBe("HERO_READS_DISABLED");
    }
  });
  it.each(WRITES)("%s %s → 503", async (method, path, body) => {
    const r = await call(path, { method, body: JSON.stringify(body) });
    expect(r.status).toBe(503);
  });
  it("以上所有請求都沒有碰到資料層", () => {
    expect(hits).toEqual([]);
  });
});

describe("讀取開、寫入關", () => {
  let call: Awaited<ReturnType<typeof mount>>;
  beforeAll(async () => {
    call = await mount({ store: new MemoryStore(), readsEnabled: true, writesEnabled: false });
  });
  it("後台讀取 200 no-store；公開 204（尚無發布）", async () => {
    const r = await call("/api/admin/site-media/slots/hero.ring");
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect((await call("/api/site-media/hero.ring", {}, null)).status).toBe(204);
  });
  it.each(WRITES)("%s %s → 503 HERO_WRITES_DISABLED", async (method, path, body) => {
    const r = await call(path, { method, body: JSON.stringify(body) });
    expect(r.status).toBe(503);
    expect(await codeOf(r)).toBe("HERO_WRITES_DISABLED");
  });
});

describe("寫入開，但沒有可信個人身分（G2 F08）", () => {
  let call: Awaited<ReturnType<typeof mount>>;
  beforeAll(async () => {
    call = await mount({ store: new MemoryStore(), readsEnabled: true, writesEnabled: true });
  });
  it.each([
    ["/api/admin/site-media/assets/a1/provenance", { status: "verified", ref: "r" }],
    ["/api/admin/site-media/slots/hero.ring/publish", { lockVersion: 0, approval: {} }],
    ["/api/admin/site-media/slots/hero.ring/rollback", { lockVersion: 0, sourceVersionId: "v", approval: {} }],
    ["/api/admin/site-media/slots/hero.ring/takedown", { lockVersion: 0, reason: "錯圖" }],
  ])("POST %s → 503 HERO_IDENTITY_UNAVAILABLE", async (path, body) => {
    const r = await call(path, { method: "POST", body: JSON.stringify(body) });
    expect(r.status).toBe(503);
    expect(await codeOf(r)).toBe("HERO_IDENTITY_UNAVAILABLE");
  });
  it("前端自帶 approvedBy／identity 欄位無效", async () => {
    const r = await call("/api/admin/site-media/slots/hero.ring/publish", {
      method: "POST", body: JSON.stringify({ lockVersion: 0, approval: {}, approvedBy: "director", identity: { canPublishHero: true } }),
    });
    expect(r.status).toBe(503);
  });
});
