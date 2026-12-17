// AP-R10。僅限核准後、預先備妥的單次驗收庫。不得改成使用環境連線字串。
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import express from "express";
import { z } from "zod";
import { expect, it, vi } from "vitest";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client";
import { inquiryRouter } from "../src/modules/inquiry/inquiry.controller";
import { adminInquiriesRouter } from "../src/modules/admin/admin-inquiries.controller";
import { processInquiryMail } from "../src/modules/inquiry/inquiry.subscribers";
import { inquiryLimiter, adminLimiter } from "../src/shared/middleware/inquiry-limits";
import { prisma } from "../src/shared/db/prisma";

const isolated = vi.hoisted(() => {
  if (process.env.YY_APPROVED_LOCAL_PG !== "AP-R10-disposable-only") throw Error("尚未核准真 PostgreSQL 驗收");
  for (const name of Object.keys(process.env)) if (name.startsWith("PG")) delete process.env[name];
  const session = crypto.randomUUID();
  process.env.ADMIN_SECRET_KEY = session;
  process.env.RESEND_API_KEY = crypto.randomUUID();
  process.env.RESEND_FROM_EMAIL = "test-from@example.invalid";
  process.env.INQUIRY_NOTIFY_EMAIL = "test-studio@example.invalid";
  return {
    url: "", failEvent: false, rejectConfirmation: false, session,
    connection: {
      host: "127.0.0.1", port: 55432, user: "yy_r3_test", database: "yongyu_r3_acceptance",
      password: crypto.randomUUID(), ssl: false, connectionTimeoutMillis: 3000,
    },
  };
});

// 替換連線建立點，所有查詢與交易使用實際 Prisma 與 PostgreSQL。
vi.mock("../src/shared/db/prisma", async () => {
  const { PrismaPg } = await import("@prisma/adapter-pg");
  const { PrismaClient } = await import("../generated/prisma/client");
  const client = new PrismaClient({ adapter: new PrismaPg(isolated.connection) });
  return { prisma: client.$extends({ query: { outboxEvent: {
    async createMany({ args, query }) {
      const written = await query(args);
      if (isolated.failEvent) throw Error("TEST_AFTER_OUTBOX_WRITE");
      return written;
    },
  } } }) };
});

// 攔在供應商 SDK 邊界，完整郵件只能送進本機 HTTP 測試收件器。
vi.mock("resend", () => ({
  Resend: class {
    emails = { send: async (mail: { to: string }) => {
      if (isolated.rejectConfirmation && mail.to === "test-customer@example.invalid") {
        return { data: null, error: { statusCode: 422 } };
      }
      if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(isolated.url)) throw Error("測試收件器未啟動");
      const response = await fetch(isolated.url, { method: "POST", redirect: "error", body: JSON.stringify(mail) });
      if (!response.ok) throw Error("測試收件器失敗");
      return { data: { id: crypto.randomUUID() }, error: null };
    } };
  },
}));

async function listen(server: ReturnType<typeof createServer>) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw Error("測試服務啟動失敗");
  return "http://127.0.0.1:" + address.port;
}

it("AP-R10 隔離整合驗收，僅供董事長核准後手動執行", async () => {
  const workId = "test-ap-r10-ring";
  const inbox: { to: string; html: string; subject: string }[] = [];
  const sink = createServer(async (req, res) => {
    let content = "";
    for await (const chunk of req) content += chunk;
    inbox.push(JSON.parse(content));
    res.end("ok");
  });
  const app = express();
  app.use(express.json());
  let discard = false;
  app.use("/api/inquiries", (_req, res, next) => {
    if (discard) res.json = () => { res.destroy(); return res; };
    next();
  }, inquiryRouter);
  // 建立 105 筆的測試路徑與實際限流路徑分開，避免把關閉限流誤當成驗收。
  app.use("/limited", inquiryLimiter(false), inquiryRouter);
  app.use("/api/admin", adminLimiter(false));
  app.use("/api/admin/inquiries", adminInquiriesRouter);
  const server = createServer(app);
  const reader = new PrismaClient({ adapter: new PrismaPg(isolated.connection) });
  try {
    const [guard] = await prisma.$queryRaw<{ ok: boolean }[]>`
      SELECT current_database() = 'yongyu_r3_acceptance' AND current_user = 'yy_r3_test'
        AND inet_server_addr() = '127.0.0.1'::inet AND inet_server_port() = 55432 AS ok`;
    if (!guard?.ok || await prisma.inquiry.count() || await prisma.outboxEvent.count()
      || await prisma.work.count() !== 1 || !await prisma.work.findFirst({ where: { id: workId, status: "published" } })) {
      throw Error("驗收庫條件不符，拒絕寫入");
    }
    isolated.url = await listen(sink);
    const base = await listen(server);
    const body = { name: "本機測試", email: "test-customer@example.invalid", message: "AP-R10 本機測試" };
    const post = (key: string, patch: object = {}, path = "/api/inquiries") => fetch(base + path, {
      method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": key },
      body: JSON.stringify({ ...body, ...patch }), redirect: "error",
    });
    const admin = (path: string, patch?: object) => fetch(base + "/api/admin/inquiries" + path, {
      headers: { "x-admin-key": isolated.session, "Content-Type": "application/json" },
      ...(patch && { method: "PUT", body: JSON.stringify(patch) }),
    });
    const key = randomUUID();
    isolated.failEvent = true;
    expect((await post(key, { workId })).status).toBe(503);
    expect(await reader.inquiry.count()).toBe(0);
    expect(await reader.outboxEvent.count()).toBe(0);
    isolated.failEvent = false;
    const responses = await Promise.all(Array.from({ length: 8 }, () => post(key, { workId })));
    expect(responses.every(r => r.status === 201)).toBe(true);
    const receipt = z.object({ inquiryId: z.string().min(1) });
    const receipts = await Promise.all(responses.map(async r => receipt.parse(await r.json())));
    expect(new Set(receipts.map(r => r.inquiryId)).size).toBe(1);
    const id = receipts[0].inquiryId;
    expect(await reader.inquiry.count()).toBe(1);
    expect(await reader.outboxEvent.count()).toBe(2);
    expect((await post(key, { workId, message: "測試另一需求" })).status).toBe(409);
    const original = await reader.inquiry.findUniqueOrThrow({ where: { id } });
    const patch = { status: "contacted", adminNote: "測試內部", updatedAt: original.updatedAt.toISOString() };
    expect((await admin("/" + id + "/status", { status: "closed", adminNote: "" })).status).toBe(400);
    const contenders = await Promise.all([
      admin("/" + id + "/status", patch),
      admin("/" + id + "/status", { ...patch, status: "closed", adminNote: "" }),
    ]);
    expect(contenders.map(r => r.status).sort()).toEqual([200, 409]);
    const winner = contenders[0].ok ? patch : { status: "closed", adminNote: "" };
    expect((await admin("/missing/status", patch)).status).toBe(404);
    expect((await post(key, { workId })).status).toBe(201);
    const saved = await reader.inquiry.findUniqueOrThrow({ where: { id } });
    expect(saved.message === body.message && saved.status === winner.status && saved.adminNote === winner.adminNote).toBe(true);
    expect(saved.updatedAt.getTime()).toBeGreaterThan(original.updatedAt.getTime());
    expect(await reader.outboxEvent.count()).toBe(2);
    expect((await fetch(base + "/api/inquiries/" + id)).status).toBe(404);
    expect((await fetch(base + "/api/admin/inquiries/" + id)).status).toBe(401);
    expect((await admin("/" + id)).status).toBe(200);
    isolated.rejectConfirmation = true;
    await Promise.all([processInquiryMail(), processInquiryMail()]);
    expect(inbox.length).toBe(1);
    expect(inbox[0].to === "test-studio@example.invalid" && inbox[0].html.includes(id)).toBe(true);
    isolated.rejectConfirmation = false;
    await processInquiryMail();
    expect(inbox.length).toBe(2);
    expect(inbox[1].to === body.email && inbox[1].html.includes(id)).toBe(true);
    expect(await reader.outboxEvent.count({ where: { status: "processed" } })).toBe(2);
    const retry = randomUUID();
    discard = true;
    await expect(post(retry, { inquiryType: "custom", workId })).rejects.toThrow();
    discard = false;
    expect(await reader.inquiry.count()).toBe(2);
    expect((await post(retry, { inquiryType: "custom", workId })).status).toBe(201);
    expect(await reader.inquiry.count()).toBe(2);
    for (let i = 0; i < 5; i++) expect((await post(randomUUID(), {}, "/limited")).status).toBe(201);
    expect((await post(randomUUID(), {}, "/limited")).status).toBe(429);
    for (let i = 7; i < 105; i++) expect((await post(randomUUID())).status).toBe(201);
    const seen = new Set<string>();
    const pageData = z.object({ items: z.array(z.object({ id: z.string() })), total: z.number() });
    for (let page = 1; page <= 6; page++) {
      const list = pageData.parse(await (await admin("?page=" + page)).json());
      expect(list.total).toBe(105);
      for (const item of list.items) seen.add(item.id);
    }
    expect(seen.size).toBe(105);
    expect(await reader.outboxEvent.count()).toBe(210);
    for (let n = 0; n < 22; n++) await processInquiryMail();
    expect(inbox.length).toBe(210);
    expect(inbox.every(mail => mail.subject && mail.html.includes("本機測試"))).toBe(true);
    expect(pageData.parse(await (await admin("?review=1")).json()).total).toBe(0);
  } finally {
    server.close();
    sink.close();
    await Promise.all([prisma.$disconnect(), reader.$disconnect()]);
  }
});
