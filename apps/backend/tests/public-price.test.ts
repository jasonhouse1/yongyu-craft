import { fork } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import express from "express";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { Prisma } from "../generated/prisma/client";
import { ProductRepository } from "../src/modules/product/product.repository";
import { workRouter } from "../src/modules/work/work.controller";
import { publicPrice } from "../src/modules/work/public-price";
import { memberProfileRouter } from "../src/modules/member/member-profile.controller";
import { adminWorksRouter } from "../src/modules/admin/admin-works.controller";

const records = [
  { id: "price-test", priceType: "inquiry" },
  { id: "price-control", priceType: "fixed", price: 46571932 },
  { id: "price-range", priceType: "range", priceMin: 110.25, priceMax: 300 },
  { id: "price-unavailable", priceType: "range", isAvailable: false },
].map(item => ({
  titleZh: "測試合成戒指" + item.id, slug: item.id + "-slug", status: "published", categoryId: "ring",
  isAvailable: true, isCustomizable: false, currency: "TWD", isFeatured: true,
  price: 98374162, priceMin: 87415263, priceMax: 99816273,
  createdAt: new Date(), updatedAt: new Date(), materials: [], techniques: [], descriptionZh: "合成資料",
  coverImage: "", images: [], ...item,
}));
const db = vi.hoisted(() => ({
  work: { findFirst: vi.fn(), findUnique: vi.fn(), findMany: vi.fn(), count: vi.fn(), update: vi.fn() },
  favorite: { findMany: vi.fn() },
}));
vi.mock("../src/shared/db/prisma", () => ({ prisma: db }));
vi.mock("../src/shared/outbox/outbox-processor", () => ({ outboxProcessor: { publish: async () => {} } }));
vi.mock("../src/shared/middleware/member-auth.middleware", () => ({
  memberAuthMiddleware(req: express.Request & { member: object }, _res: express.Response, next: express.NextFunction) {
    req.member = { memberId: "test" };
    next();
  },
}));
const app = express();
app.use(express.json());
app.use("/api/works", workRouter);
app.use("/api/member", memberProfileRouter);
app.use("/api/admin/works", adminWorksRouter);
app.get("/api/campaigns/active", (_req, res) => res.json({}));
const server = app.listen(0, "127.0.0.1");
let origin: string;
beforeAll(async () => {
  if (!server.listening) await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw Error("驗收端口缺失");
  origin = "http://127.0.0.1:" + address.port;
  db.work.findFirst.mockImplementation(({ where }) => records.find(r => r.id === where.id || r.slug === where.slug));
  db.work.findMany.mockResolvedValue(records);
  db.work.count.mockResolvedValue(records.length);
  db.work.update.mockResolvedValue({});
  db.favorite.findMany.mockResolvedValue(records.map(work => ({ work })));
});
afterAll(() => new Promise<void>(resolve => server.close(() => resolve())));

const fixed = { isAvailable: true, currency: " twd ", priceType: "fixed", price: 120, priceMin: 15, priceMax: 25 };
const range = { ...fixed, priceType: "range" };
it("PRC-01～05 只投影可售且符合模式、幣別及 Decimal(12,2) 的金額", () => {
  expect(publicPrice(fixed)).toStrictEqual({ price: 120 });
  expect(publicPrice(range)).toStrictEqual({ priceMin: 15, priceMax: 25 });
  expect(publicPrice({ ...range, priceMax: 15 })).toStrictEqual({ priceMin: 15, priceMax: 15 });
  expect(publicPrice({ ...fixed, price: new Prisma.Decimal("9999999999.99") })).toStrictEqual({ price: 9999999999.99 });
  for (const input of [range, fixed]) {
    for (const currency of ["", "ZZZ", "XXX", "NT$", "US", null]) {
      expect(publicPrice({ ...input, currency: currency as string })).toStrictEqual({});
    }
    for (const isAvailable of [false, null, undefined, 1, "true"]) {
      expect(publicPrice({ ...input, isAvailable: isAvailable as boolean })).toStrictEqual({});
    }
    for (const priceType of ["inquiry", "other"]) expect(publicPrice({ ...input, priceType })).toStrictEqual({});
  }
  for (const price of [0, -1, 0.001, 1.999, 1e10, Infinity, NaN, null, new Prisma.Decimal("15.00000000000000001")]) {
    expect(publicPrice({ ...fixed, price })).toStrictEqual({});
    expect(publicPrice({ ...range, priceMin: price })).toStrictEqual({});
    expect(publicPrice({ ...range, priceMax: price })).toStrictEqual({});
  }
  expect(publicPrice({ ...range, priceMin: 26 })).toStrictEqual({});
});

function prices(value: object) {
  return Object.fromEntries(Object.entries(value).filter(([key]) => ["price", "priceMin", "priceMax"].includes(key)));
}
async function get(path: string) {
  const response = await fetch(origin + "/api/" + path);
  expect(response.status).toBe(200);
  return await response.json() as { items: object[]; relatedWorks: object[] };
}

it("PRC-06 公開列表、精選、識別碼、網址別名與相容商品，卡片、搜尋及收藏無價格", async () => {
  const allowed = [{}, { price: 46571932 }, { priceMin: 110.25, priceMax: 300 }, {}];
  const products = new ProductRepository();
  for (const route of ["works", "works/featured"]) expect((await get(route)).items.map(prices)).toEqual(allowed);
  for (const route of ["works/search?q=test", "member/favorites"]) {
    expect((await get(route)).items.map(prices)).toEqual(records.map(() => ({})));
  }
  expect((await products.findAll()).items.map(prices)).toEqual(allowed);
  for (const [index, row] of records.entries()) {
    for (const key of [row.id, row.slug]) {
      const detail = await get("works/" + key);
      expect(prices(detail)).toEqual(allowed[index]);
      expect(detail.relatedWorks.map(prices)).toEqual(records.map(() => ({})));
    }
    expect(prices((await products.findById(row.id))!)).toEqual(allowed[index]);
    expect(prices((await products.findBySlug(row.slug))!)).toEqual(allowed[index]);
  }
});

it("PRC-08 後台切換模式只更新指定欄位，未授權者不能讀取舊價格", async () => {
  const current = { ...records[0], priceType: "fixed" };
  db.work.findUnique.mockImplementation(async () => current);
  db.work.update.mockImplementation(async ({ data }) => Object.assign(current, data));
  const url = origin + "/api/admin/works/" + current.id;
  const session = crypto.randomUUID();
  vi.stubEnv("ADMIN_SECRET_KEY", session);
  try {
    expect((await fetch(url)).status).toBe(401);
    const headers = { "x-admin-key": session, "content-type": "application/json" };
    for (const priceType of ["inquiry", "range", "fixed"]) {
      const res = await fetch(url, { method: "PUT", headers, body: JSON.stringify({ priceType }) });
      expect(res.status).toBe(200);
      expect(db.work.update.mock.lastCall?.[0].data).toEqual({ priceType });
      const detail = await fetch(url, { headers });
      expect(detail.status).toBe(200);
      expect(prices(await detail.json() as object)).toEqual(prices(records[0]));
    }
  } finally {
    vi.unstubAllEnvs();
    db.work.update.mockResolvedValue({});
  }
});

// 只在明確指定時啟動本機 Next。子程序只取得回環端口和執行所需設定。
if (process.env.YY_PRICE_PAGES === "1") it("PRC-07 首頁、型錄與詳情 HTML／RSC／預取及分享資料", async () => {
  const env: NodeJS.ProcessEnv = { YY_PG_BROWSER_ORIGIN: origin };
  for (const key of ["SystemRoot", "Path", "ComSpec", "PATHEXT", "WINDIR", "ProgramFiles",
    "ProgramFiles(x86)", "TEMP", "TMP", "LOCALAPPDATA", "USERPROFILE"]) env[key] = process.env[key];
  const child = fork("tests/site/run.mjs", ["release-price"], {
    cwd: fileURLToPath(new URL("../../frontend/", import.meta.url)), env, execArgv: [],
  });
  expect((await once(child, "close"))[0]).toBe(0);
}, 180000);
