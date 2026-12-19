import { once } from "node:events";
import express from "express";
import { expect } from "vitest";
import { prisma } from "../src/shared/db/prisma";
import { adminWorksRouter } from "../src/modules/admin/admin-works.controller";
import { workRouter } from "../src/modules/work/work.controller";
import { createHttpWork } from "../src/shared/shutdown";

export async function checkPrice(session: string) {
  const id = "rf02-price";
  const source = { price: 1234.56, priceMin: 1200, priceMax: 1500 };
  await prisma.work.create({ data: {
    id, slug: id + "-slug", status: "published", titleZh: "合成價格驗收", categoryId: "ring",
    descriptionZh: "合成測試", materials: [], techniques: [], priceType: "fixed", ...source,
  } });
  const app = express();
  const work = createHttpWork();
  app.locals.httpWork = work;
  app.use(express.json());
  app.use("/api/admin/works", adminWorksRouter);
  app.use("/api/works", workRouter);
  const server = app.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw Error("測試服務未就緒");
    const base = "http://127.0.0.1:" + address.port + "/api/";
    const admin = base + "admin/works/" + id;
    const headers = { "x-admin-key": session, "content-type": "application/json" };
    expect((await fetch(admin)).status).toBe(401);
    for (const [priceType, allowed] of [
      ["inquiry", {}], ["range", { priceMin: 1200, priceMax: 1500 }], ["fixed", { price: 1234.56 }],
    ] as const) {
      expect((await fetch(admin, { method: "PUT", headers, body: JSON.stringify({ priceType }) })).status).toBe(200);
      const detail = await fetch(base + "works/" + id + "-slug");
      expect(detail.status).toBe(200);
      const snapshot = await detail.json() as Record<string, unknown>;
      expect(snapshot.priceType).toBe(priceType);
      expect(Object.fromEntries(Object.entries(snapshot).filter(([k]) => k in source))).toEqual(allowed);
      const raw = await fetch(admin, { headers });
      expect(raw.status).toBe(200);
      const row = await raw.json() as Record<string, unknown>;
      for (const [k, v] of Object.entries(source)) expect(Number(row[k])).toBe(v);
      console.log("PRC-08", priceType, "公開欄位", Object.keys(allowed), "後台原值三欄一致");
    }
  } finally {
    server.close();
    server.closeAllConnections();
    await work.drain();
  }
}
