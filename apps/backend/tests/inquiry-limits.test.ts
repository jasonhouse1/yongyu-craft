import { once } from "node:events";
import express from "express";
import { expect, it } from "vitest";
import { adminLimiter, generalApiLimiter, inquiryLimiter } from "../src/shared/middleware/inquiry-limits";

it("啟用正式限流設定，成功翻頁不占登入嘗試額度，管理失敗及詢價提交仍限流", async () => {
  const app = express();
  app.use("/api", generalApiLimiter(false));
  app.use("/api/admin", adminLimiter(false));
  app.use("/api/inquiries", inquiryLimiter(false));
  app.get("/api/admin/inquiries", (_req, res) => res.sendStatus(200));
  app.get("/api/admin/inquiries/denied", (_req, res) => res.sendStatus(401));
  app.post("/api/inquiries", (_req, res) => res.sendStatus(201));
  app.get("/api/works", (_req, res) => res.sendStatus(200));
  const server = app.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw Error("缺少測試連接埠");
    const base = "http://127.0.0.1:" + address.port + "/api/";
    const status = async (path: string, method = "GET") => (await fetch(base + path, { method })).status;
    for (let i = 0; i < 12; i++) expect(await status("admin/inquiries?page=1")).toBe(200);
    for (let i = 0; i < 10; i++) expect(await status("admin/inquiries/denied")).toBe(401);
    expect(await status("admin/inquiries/denied")).toBe(429);
    for (let i = 0; i < 5; i++) expect(await status("inquiries", "POST")).toBe(201);
    expect(await status("inquiries", "POST")).toBe(429);
    // 29 requests above also count toward the shared 100-request budget.
    for (let i = 0; i < 71; i++) expect(await status("works")).toBe(200);
    const limited = await fetch(base + "admin/inquiries");
    expect(limited.status).toBe(429);
    expect(await limited.json()).toMatchObject({ message: "請求過於頻繁" });
  } finally {
    server.close();
  }
});
