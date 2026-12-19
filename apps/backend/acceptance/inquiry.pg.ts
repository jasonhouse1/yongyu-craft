// AP-R10。僅限核准後、預先備妥的單次驗收庫。不得改成使用環境連線字串。
import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";
import jwt from "jsonwebtoken";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import express from "express";
import bcrypt from "bcryptjs";
import { setTimeout as delay } from "node:timers/promises";
import { adminWorksRouter } from "../src/modules/admin/admin-works.controller";
import { memberAuthRouter } from "../src/modules/member/member-auth.controller";
import { memberProfileRouter } from "../src/modules/member/member-profile.controller";
import { z } from "zod";
import { expect, it, vi } from "vitest";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client";
import { inquiryRouter } from "../src/modules/inquiry/inquiry.controller";
import { adminInquiriesRouter } from "../src/modules/admin/admin-inquiries.controller";
import { processInquiryMail } from "../src/modules/inquiry/inquiry.subscribers";
import { createInquiryLimits } from "../src/shared/middleware/inquiry-limits";
import { prisma } from "../src/shared/db/prisma";

const isolated = vi.hoisted(() => {
  if (process.env.YY_APPROVED_LOCAL_PG !== "AP-R10-disposable-only") throw Error("尚未核准真 PostgreSQL 驗收");
  for (const name of Object.keys(process.env)) if (name.startsWith("PG")) delete process.env[name];
  const password = process.env.YY_R5_PG_PASSWORD;
  if (!password || !/^[a-f0-9]{64}$/.test(password)) throw Error("缺少本次專用憑證");
  delete process.env.YY_R5_PG_PASSWORD;
  process.env.JWT_SECRET = crypto.randomUUID();
  const session = crypto.randomUUID();
  process.env.ADMIN_SECRET_KEY = session;
  process.env.RESEND_API_KEY = crypto.randomUUID();
  process.env.RESEND_FROM_EMAIL = "test-from@example.invalid";
  process.env.INQUIRY_NOTIFY_EMAIL = "test-studio@example.invalid";
  return {
    beforeMemberUpdate: undefined as (() => Promise<void>) | undefined,
    url: "", beforeReviewScan: undefined as (() => Promise<void>) | undefined, afterEvents: undefined as (() => Promise<void>) | undefined, failEvent: false, rejectConfirmation: false, session,
    connection: {
      host: "127.0.0.1", port: 54329, user: "yy_r5_test", database: "yongyu_r5_acceptance",
      password, ssl: false, connectionTimeoutMillis: 3000,
    },
  };
});

// 替換連線建立點，所有查詢與交易使用實際 Prisma 與 PostgreSQL。
vi.mock("../src/shared/db/prisma", async () => {
  const { PrismaPg } = await import("@prisma/adapter-pg");
  const { PrismaClient } = await import("../generated/prisma/client");
  const client = new PrismaClient({ adapter: new PrismaPg(process.env.YY_CAPACITY_CHECK === "RH3"
    ? { ...isolated.connection, max: 10, application_name: "rh3-business" } : isolated.connection) });
  return { prisma: client.$extends({ query: { inquiry: {
    async findMany({ args, query }) {
      if (args.select?.id === true && Object.keys(args.select).length === 1) await isolated.beforeReviewScan?.();
      return query(args);
    },
  }, member: {
    async updateMany({ args, query }) {
      await isolated.beforeMemberUpdate?.();
      return query(args);
    },
  }, outboxEvent: {
    async createMany({ args, query }) {
      const written = await query(args);
      await isolated.afterEvents?.();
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

if (process.env.YY_FIX_CHECK) it("FIX01 發布阻塞定向驗收", async () => {
  try {
    const [guard] = await prisma.$queryRaw<{ ok: boolean }[]>`
      SELECT current_database() = 'yongyu_r5_acceptance' AND current_user = 'yy_r5_test'
        AND inet_server_addr() = '127.0.0.1'::inet AND inet_server_port() = 54329 AS ok`;
    if (!guard?.ok || await prisma.inquiry.count() || await prisma.outboxEvent.count()
      || await prisma.work.count() || await prisma.member.count()) throw Error("拒絕使用非空或非隔離驗收庫");
    const check = process.env.YY_FIX_CHECK;
    if (check === "ALL" || check === "RF01") {
      const { checkRetry } = await import("./release-retry.pg");
      await checkRetry();
    }
    if (check === "ALL" || check === "RF02") {
      const { checkPrice } = await import("./release-price.pg");
      await checkPrice(isolated.session);
    }
    if (check === "ALL" || check === "RF03") {
      const { checkMember } = await import("./release-member.pg");
      await checkMember(isolated);
    }
  } finally {
    await prisma.$disconnect();
  }
}, 300_000);

if (process.env.YY_CAPACITY_CHECK === "RH3") it("RH3 隔離主庫版本與媒體壓力", async () => {
  const reader = new PrismaClient({ adapter: new PrismaPg({ ...isolated.connection, max: 2 }) });
  const inbox: string[] = [];
  const sink = createServer(async (req, res) => {
    for await (const _chunk of req) { /* 僅計數，不留信件內容 */ }
    inbox.push("received");
    res.end("ok");
  });
  try {
    isolated.url = await listen(sink);
    const { checkCapacity } = await import("./media-capacity.pg");
    await checkCapacity(reader, isolated.session, () => inbox.length);
  } finally {
    sink.close();
    sink.closeAllConnections();
    await Promise.all([prisma.$disconnect(), reader.$disconnect()]);
  }
}, 60_000);

it("AP-R10 隔離整合驗收，僅供董事長核准後手動執行", async () => {
  let phase = "詢價／對帳群";
  let phaseStart = performance.now();
  const logPhase = () => console.log(`耗時｜${phase}｜${Math.round(performance.now() - phaseStart)} ms`);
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
  let holdResponse = false;
  app.use("/api/inquiries", (_req, res, next) => {
    if (holdResponse) res.json = () => res;
    next();
  }, inquiryRouter);
  // 建立 105 筆的測試路徑與實際限流路徑分開，避免把關閉限流誤當成驗收。
  app.use("/limited", limitedInquiryApp());
  app.use("/api/admin/inquiries", adminInquiriesRouter);
  app.use("/api/admin/works", adminWorksRouter);
  app.use("/api/member", memberAuthRouter, memberProfileRouter);
  const requestError: express.ErrorRequestHandler = (_error, _req, res, _next) => {
    res.status(500).json({ code: "ACCEPTANCE_REQUEST_FAILED" });
  };
  app.use(requestError);
  const server = createServer(app);
  const reader = new PrismaClient({ adapter: new PrismaPg(isolated.connection) });
  try {
    const [guard] = await prisma.$queryRaw<{ ok: boolean }[]>`
      SELECT current_database() = 'yongyu_r5_acceptance' AND current_user = 'yy_r5_test'
        AND inet_server_addr() = '127.0.0.1'::inet AND inet_server_port() = 54329 AS ok`;
    if (!guard?.ok) throw Error("驗收庫連線條件不符");
    const [tables] = await prisma.$queryRaw<{ works: boolean; members: boolean }[]>`
      SELECT to_regclass('public.works') IS NOT NULL AS works,
        to_regclass('public.members') IS NOT NULL AS members`;
    if (!tables.works || !tables.members) throw Error("驗收庫缺少 works／members");
    if (await prisma.inquiry.count() || await prisma.outboxEvent.count()
      || await prisma.work.count() || await prisma.member.count()) {
      throw Error("驗收庫條件不符，拒絕寫入");
    }
    await prisma.work.create({ data: {
      id: workId, slug: workId, status: "published", titleZh: "AP-R10 合成作品",
      descriptionZh: "本機驗收專用", categoryId: "test-ap-r10", materials: [], techniques: [],
    } });
    isolated.url = await listen(sink);
    const base = await listen(server);
    const body = { name: "本機測試", email: "test-customer@example.invalid", message: "AP-R10 本機測試" };
    const post = (key: string, patch: object = {}, path = "/api/inquiries", signal?: AbortSignal) => fetch(base + path, {
      method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": key },
      body: JSON.stringify({ ...body, ...patch }), redirect: "error", signal,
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
    console.log("PASS｜交易回滾：503，0 單／0 事件");
    const responses = await Promise.all(Array.from({ length: 8 }, () => post(key, { workId })));
    expect(responses.every(r => r.status === 201)).toBe(true);
    const receipt = z.object({ inquiryId: z.string().min(1) });
    const receipts = await Promise.all(responses.map(async r => receipt.parse(await r.json())));
    expect(new Set(receipts.map(r => r.inquiryId)).size).toBe(1);
    const id = receipts[0].inquiryId;
    expect(await reader.inquiry.count()).toBe(1);
    expect(await reader.outboxEvent.count()).toBe(2);
    expect((await post(key, { workId, message: "測試另一需求" })).status).toBe(409);
    console.log("PASS｜ID-01：8 個並行同鍵 201，1 單／2 事件；同鍵異內容 409");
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
    const memberPassword = randomUUID();
    const email = "test-member@example.invalid";
    await reader.member.create({ data: { email, passwordHash: await bcrypt.hash(memberPassword, 4), isVerified: true } });
    const login = await fetch(base + "/api/member/login", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: memberPassword }),
    });
    expect(login.status).toBe(200);
    const { token } = z.object({ token: z.string().min(1) }).parse(await login.json());
    const memberHeaders = { Authorization: "Bearer " + token };
    // MG-06 在同一個已核對的重建庫驗證收藏複合唯一鍵與作品可見性。
    const favorites = base + "/api/member/favorites";
    const favorite = (method: "POST" | "DELETE") =>
      fetch(favorites + "/" + workId, { method, headers: memberHeaders });
    const listFavorites = async () => {
      const response = await fetch(favorites, { headers: memberHeaders });
      expect(response.status).toBe(200);
      return z.object({ items: z.array(z.object({ id: z.string() })) }).parse(await response.json()).items;
    };
    expect((await favorite("POST")).status).toBe(200);
    expect((await favorite("POST")).status).toBe(200);
    expect(await listFavorites()).toEqual([{ id: workId }]);
    expect(await reader.favorite.count()).toBe(1);
    const history = await fetch(base + "/api/member/inquiries", { headers: memberHeaders });
    expect(history.status).toBe(403);
    expect(await history.json()).toEqual({ code: "INQUIRY_HISTORY_UNAVAILABLE" });
    const validation = base + "/api/admin/works?limit=1";
    expect((await fetch(validation, { headers: { "x-admin-key": randomUUID() } })).status).toBe(401);
    expect((await fetch(validation, { headers: { "x-admin-key": isolated.session } })).status).toBe(200);
    expect((await fetch(base + "/api/admin/inquiries", { headers: memberHeaders })).status).toBe(401);
    expect((await fetch(base + "/api/admin/inquiries/" + id + "/status", {
      headers: { ...memberHeaders, "Content-Type": "application/json" },
      method: "PUT", body: JSON.stringify(patch),
    })).status).toBe(401);
    console.log("PASS｜登入後端、會員 JWT 與管理權限；公開 404、會員歷史 403、同版備註更新 200／409");
    isolated.rejectConfirmation = true;
    await Promise.all([processInquiryMail(), processInquiryMail()]);
    expect(inbox.length).toBe(1);
    expect(inbox[0].to === "test-studio@example.invalid" && inbox[0].html.includes(id)).toBe(true);
    isolated.rejectConfirmation = false;
    await processInquiryMail();
    expect(inbox.length).toBe(2);
    expect(inbox[1].to === body.email && inbox[1].html.includes(id)).toBe(true);
    expect(await reader.outboxEvent.count({ where: { status: "processed" } })).toBe(2);
    console.log("PASS｜單程序重疊輪詢與部分拒收；補寄後 2 筆 processed／2 封");
    const retry = randomUUID();
    holdResponse = true;
    await expect(post(retry, { inquiryType: "custom", workId }, "/api/inquiries", AbortSignal.timeout(1000)))
      .rejects.toMatchObject({ name: "TimeoutError" });
    holdResponse = false;
    expect(await reader.inquiry.count()).toBe(2);
    expect((await post(retry, { inquiryType: "custom", workId })).status).toBe(201);
    expect(await reader.inquiry.count()).toBe(2);
    const custom = await reader.inquiry.findFirstOrThrow({ where: { inquiryType: "custom", workId } });
    expect(receipt.parse(await (await post(retry, { inquiryType: "custom", workId })).json()).inquiryId).toBe(custom.id);
    console.log("PASS｜作品、客製；回應暫停致客戶端逾時，實庫確認已提交，同鍵維持同回執");
    const ir04Key = randomUUID();
    let entered!: () => void;
    let release!: () => void;
    const reached = new Promise<void>(resolve => { entered = resolve; });
    const barrier = new Promise<void>(resolve => { release = resolve; });
    isolated.afterEvents = async () => {
      isolated.afterEvents = undefined;
      entered();
      await barrier;
    };
    const initial = post(ir04Key, { workId });
    let concurrent: Promise<Response> | undefined;
    let archive: Promise<unknown> | undefined;
    try {
      await Promise.race([reached, initial.then(() => { throw Error("交易未停在控制點"); })]);
      concurrent = post(ir04Key, { workId });
      // 第三連線讀取鎖的種類，不查詢或輸出請求內容。
      async function waitForLock(type: string, event: string) {
        const until = performance.now() + 1200;
        do {
          const [row] = await reader.$queryRaw<{ waiting: boolean }[]>`
            SELECT EXISTS (SELECT 1 FROM pg_stat_activity
              WHERE datname = current_database() AND wait_event_type = ${type} AND wait_event = ${event}) AS waiting`;
          if (row.waiting) return;
          await delay(15);
        } while (performance.now() < until);
        throw Error("未觀察到 PostgreSQL 等鎖：" + event);
      }
      await waitForLock("Lock", "advisory");
      // PrismaPromise 是惰性的，先啟動查詢才能觀察 UPDATE 等待。
      archive = reader.work.update({ where: { id: workId }, data: { status: "archived" } }).then(row => row);
      await waitForLock("Lock", "transactionid");
    } finally {
      release();
      await Promise.allSettled([initial, concurrent, archive]);
    }
    await archive;
    expect((await initial).status).toBe(201);
    const replay = await concurrent!;
    expect(replay.status).toBe(201);
    expect(receipt.parse(await replay.json())).toEqual(receipt.parse(await (await initial).json()));
    expect((await post(ir04Key, { workId, message: "下架後異內容" })).status).toBe(409);
    expect((await post(randomUUID(), { workId })).status).toBe(404);
    expect(await listFavorites()).toEqual([]);
    expect((await favorite("POST")).status).toBe(404);
    expect((await favorite("DELETE")).status).toBe(200);
    expect(await reader.favorite.count()).toBe(0);
    console.log("PASS｜MG-06 收藏重複新增、下架隱藏與取消");
    expect(await reader.inquiry.count()).toBe(3);
    expect(await reader.outboxEvent.count()).toBe(6);
    console.log("PASS｜IR-04：實際 advisory 與 transactionid 等鎖；下架後同鍵 201、異內容 409、新單 404");
    for (let i = 0; i < 5; i++) expect((await post(randomUUID(), {}, "/limited")).status).toBe(201);
    expect((await post(randomUUID(), {}, "/limited")).status).toBe(429);
    expect(await reader.inquiry.count({ where: { workId: null } })).toBe(5);
    console.log("PASS｜一般詢價 5 筆；第 6 次 429");
    for (let i = 8; i < 105; i++) expect((await post(randomUUID())).status).toBe(201);
    const seen = new Set<string>();
    const pageData = z.object({ items: z.array(z.object({ id: z.string() })), total: z.number() });
    const pageStart = performance.now();
    for (let page = 1; page <= 6; page++) {
      const list = pageData.parse(await (await admin("?page=" + page)).json());
      expect(list.total).toBe(105);
      for (const item of list.items) seen.add(item.id);
    }
    expect(seen).toEqual(new Set((await reader.inquiry.findMany({ select: { id: true } })).map(row => row.id)));
    console.log("PASS｜6 頁／105 單逐筆核對，" + Math.round(performance.now() - pageStart) + " ms");
    const reviewStart = performance.now();
    const queued = await reader.outboxEvent.findFirstOrThrow({ where: { status: "inquiry_queued" } });
    await reader.outboxEvent.update({ where: { eventId: queued.eventId }, data: { status: "unknown" } });
    expect(pageData.parse(await (await admin("?review=1")).json()).total).toBe(1);
    console.log("PASS｜對帳找到 1 筆未知事件，" + Math.round(performance.now() - reviewStart) + " ms");
    await reader.outboxEvent.update({ where: { eventId: queued.eventId }, data: { status: "inquiry_queued" } });
    expect(await reader.outboxEvent.count()).toBe(210);
    for (let n = 0; n < 22; n++) await processInquiryMail();
    expect(inbox.length).toBe(210);
    expect(inbox.every(mail => mail.subject && mail.html.includes("本機測試"))).toBe(true);
    expect(pageData.parse(await (await admin("?review=1")).json()).total).toBe(0);
    console.log("PASS｜210 事件／210 封，待核對歸零");

    const { mailEvents } = await import("../src/modules/inquiry/inquiry.events");
    const accepted = await reader.outboxEvent.findMany({ where: { aggregateId: id } });
    const wrongTopic = await reader.outboxEvent.create({ data: {
      aggregateId: id, aggregateType: "inquiry", eventType: "INQUIRY_STUDIO",
      correlationId: randomUUID(), payload: { version: 2 }, status: "inquiry_queued",
    } });
    const sameTopic = await reader.outboxEvent.create({ data: mailEvents(id)[0] });
    const workers: Awaited<ReturnType<typeof startMailWorker>>[] = [];
    async function race(expectedCalls?: number) {
      const pair = [];
      for (let i = 0; i < 2; i++) {
        const handle = await startMailWorker(true);
        pair.push(handle);
        workers.push(handle);
      }
      for (const { worker } of pair) worker.send("run");
      for (const handle of pair) expect((await handle.closed)[0]).toBe(0);
      const messages = pair.flatMap(handle => handle.messages);
      expect(messages.every(message => message === "mail-attempt")).toBe(true);
      if (expectedCalls !== undefined) expect(messages).toHaveLength(expectedCalls);
      return messages.length;
    }
    async function isolatedInquiry() {
      const source = await reader.inquiry.findUniqueOrThrow({ where: { id } });
      const { id: _id, ...data } = source;
      return reader.inquiry.create({ data: { ...data, products: [] } });
    }
    try {
      for (let i = 0; i < 3; i++) await race(0);
      for (const event of accepted) {
        expect(await reader.outboxEvent.findUnique({ where: { eventId: event.eventId } })).toEqual(event);
      }
      for (const event of [wrongTopic, sameTopic]) {
        expect(await reader.outboxEvent.findUnique({ where: { eventId: event.eventId } }))
          .toMatchObject({ status: "unknown", errorMessage: "DUPLICATE_EVENT", retryCount: 0 });
      }
      console.log("PASS｜IR-09 已接受加原錯 topic 與同 topic 重複：兩程序 3 輪 0 次新呼叫，原 processed 逐列不變，兩筆隔離 DUPLICATE_EVENT");
      const clean = await isolatedInquiry();
      const [studioMail, confirmationMail] = mailEvents(clean.id);
      const probe = await reader.outboxEvent.create({ data: studioMail });
      await reader.outboxEvent.create({ data: { ...confirmationMail, status: "processed", processedAt: new Date() } });
      await race(1);
      expect(await reader.outboxEvent.findUnique({ where: { eventId: probe.eventId } }))
        .toMatchObject({ status: "processed", retryCount: 0 });
      console.log("PASS｜IR-09 乾淨正例：另一側已完成，兩程序合計 1 次呼叫並 processed");

      // 前十筆候選均屬有歧義的一側。合法另一側須能在後續輪次前進。
      const crowded = await isolatedInquiry();
      const [crowdedStudio, crowdedCustomer] = mailEvents(crowded.id);
      const queuedDuplicates = Array.from({ length: 11 }, () => ({ ...crowdedStudio, createdAt: new Date(0) }));
      await reader.outboxEvent.createMany({ data: [...queuedDuplicates, crowdedCustomer] });
      const crowdedCalls = (await race()) + (await race());
      expect(crowdedCalls).toBe(1);
      await race(0);
      expect(await reader.outboxEvent.count({
        where: { aggregateId: crowded.id, status: "unknown", errorMessage: "DUPLICATE_EVENT", retryCount: 0 },
      })).toBe(11);
      console.log("PASS｜IR-09 跨批次：前 11 筆同目的異常全隔離，後方合法客戶確認 1 次，再跑 0 次");

      for (const state of ["unknown", "failed", "inquiry_sending", "legacy"] as const) {
        const inquiry = await isolatedInquiry();
        const [queuedStudio, queuedCustomer] = mailEvents(inquiry.id);
        const historical = await reader.outboxEvent.create({ data: {
          ...queuedStudio, status: state === "legacy" ? "processed" : state,
          eventType: state === "legacy" ? "INQUIRY_SUBMITTED" : queuedStudio.eventType,
          lastRetryAt: new Date(),
        } });
        const duplicate = await reader.outboxEvent.create({ data: queuedStudio });
        await reader.outboxEvent.create({ data: queuedCustomer });
        await race(state === "legacy" ? 0 : 1);
        await race(0);
        expect(await reader.outboxEvent.findUnique({ where: { eventId: historical.eventId } })).toEqual(historical);
        expect(await reader.outboxEvent.findUnique({ where: { eventId: duplicate.eventId } })).toMatchObject({
          status: "unknown", errorMessage: state === "legacy" ? "LEGACY_MIXED" : "DUPLICATE_EVENT", retryCount: 0,
        });
        expect(await (await admin("/" + inquiry.id)).json())
          .toMatchObject({ notifications: { studio: "duplicate", review: true } });
        console.log(`PASS｜IR-09 ${state} 加排隊：異常側 0 次、合法側 ${state === "legacy" ? 0 : 1} 次，歷史列不變，管理 API duplicate／待核對`);
      }

      for (const expire of [false, true]) {
        const inquiry = await isolatedInquiry();
        const [candidate] = mailEvents(inquiry.id);
        const event = await reader.outboxEvent.create({ data: candidate });
        const paused = await startMailWorker(true, true);
        workers.push(paused);
        const reached = once(paused.worker, "message", { signal: AbortSignal.timeout(15_000) });
        paused.worker.send("run");
        expect((await reached)[0]).toBe("before-inquiry-read");
        if (expire) {
          await reader.outboxEvent.update({
            where: { eventId: event.eventId }, data: { lastRetryAt: new Date(0) },
          });
          await race(0);
        } else {
          await reader.outboxEvent.create({ data: candidate });
        }
        paused.worker.send("resume");
        expect((await paused.closed)[0]).toBe(0);
        expect(paused.messages).toEqual(expire ? ["before-inquiry-read", "claim-lost"] : ["before-inquiry-read"]);
        expect(await reader.outboxEvent.findUnique({ where: { eventId: event.eventId } })).toMatchObject({
          status: "unknown", errorMessage: expire ? "STALE_CLAIM" : "DUPLICATE_EVENT", retryCount: 0,
        });
        await race(0);
        console.log(`PASS｜IR-0${expire ? "8" : "9"} 認領後讀單暫停${expire ? "並逾期" : "再插重複"}：恢復後 0 次投遞，${expire ? "STALE_CLAIM" : "DUPLICATE_EVENT"}`);
      }

      const staleInquiry = await isolatedInquiry();
      const stale = await reader.outboxEvent.create({ data: {
        ...mailEvents(staleInquiry.id)[1], status: "inquiry_sending",
        lastRetryAt: new Date(Date.now() - 301_000),
      } });
      const restart = await startMailWorker(true);
      workers.push(restart);
      const recoveryStart = performance.now();
      restart.worker.send("run");
      expect((await restart.closed)[0]).toBe(0);
      expect(restart.messages).toEqual([]);
      expect(await reader.outboxEvent.findUnique({ where: { eventId: stale.eventId } }))
        .toMatchObject({ status: "unknown", errorMessage: "STALE_CLAIM", retryCount: 0 });
      console.log("PASS｜IR-08 第三程序將模擬過期認領轉 unknown，零寄件，" + Math.round(performance.now() - recoveryStart) + " ms");
    } finally {
      for (const { worker, closed } of workers) {
        if (worker.exitCode === null && worker.signalCode === null) worker.kill();
        await closed;
      }
    }
    await checkReviewSlots(id);
    logPhase();
    phase = "Edge 步驟";
    phaseStart = performance.now();
    console.log(`開始｜${phase}`);
    await checkAdminBrowser();
  } finally {
    logPhase();
    phase = "測試連線清理";
    phaseStart = performance.now();
    try {
      server.close();
      sink.close();
      await Promise.all([prisma.$disconnect(), reader.$disconnect()]);
    } finally {
      logPhase();
    }
  }
}, 300_000);


function limitedInquiryApp() {
  const app = express();
  const limits = createInquiryLimits();
  app.locals.inquiryLimits = limits;
  app.use(limits.general, inquiryRouter);
  return app;
}

async function checkReviewSlots(id: string) {
  const rule = (max: number) => ({ max, windowMs: 60_000 });
  const limits = createInquiryLimits({
    operations: { ADMIN_READ: rule(12), ADMIN_WRITE: rule(4), REVIEW_RATE: rule(2) },
    reviewParallel: 1, submitParallel: 1, submitTotal: rule(20), authTotal: rule(30), loginAccount: rule(5),
  });
  const app = express();
  app.locals.inquiryLimits = limits;
  app.use(express.json());
  app.use("/api", limits.general);
  app.use("/api/admin/inquiries", adminInquiriesRouter);
  const server = createServer(app);
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  let reached!: () => void;
  const started = new Promise<void>(resolve => { reached = resolve; });
  let scans = 0;
  isolated.beforeReviewScan = async () => {
    scans++;
    reached();
    await waiting;
  };
  let first: Promise<Response> | undefined;
  try {
    const base = await listen(server) + "/api/admin/inquiries";
    const headers = { "x-admin-key": isolated.session, "content-type": "application/json" };
    first = fetch(base + "?review=1", { headers });
    await Promise.race([started, first.then(() => { throw Error("對帳未到掃描控制點"); })]);
    expect((await fetch(base + "?review=1", { headers })).status).toBe(429);
    expect(scans).toBe(1);
    expect((await fetch(base, { headers })).status).toBe(200);
    expect((await fetch(base + "/" + id + "/status", {
      headers, method: "PUT", body: JSON.stringify({ status: "contacted" }),
    })).status).toBe(200);
    release();
    expect((await first).status).toBe(200);
    expect((await fetch(base + "?review=1", { headers })).status).toBe(200);
    expect((await fetch(base + "?review=1", { headers })).status).toBe(429);
    console.log("PASS｜一筆對帳占槽時拒絕啟動第二筆掃描，管理讀寫仍可用");
  } finally {
    release();
    isolated.beforeReviewScan = undefined;
    await first?.catch(() => {});
    server.close();
  }
}

async function checkAdminBrowser() {
  // 瀏覽器案例從新的 IP 限流計數開始，與先前刻意發出的錯誤請求隔離。
  const app = express();
  const limits = createInquiryLimits();
  app.locals.inquiryLimits = limits;
  app.use("/api", limits.general);
  app.use("/api/admin/works", adminWorksRouter);
  app.use("/api/admin/inquiries", adminInquiriesRouter);
  const server = createServer(app);
  try {
    const browserStart = performance.now();
    const base = await listen(server);
    const headers = { "x-admin-key": isolated.session };
    for (let page = 1; page <= 12; page++) {
      expect((await fetch(base + "/api/admin/inquiries?page=" + page, { headers })).status).toBe(200);
    }
    const frontend = fileURLToPath(new URL("../../frontend/", import.meta.url));
    const browser = fork("tests/site/run.mjs", ["admin-login-pg"], {
      cwd: frontend,
      execArgv: [],
      env: { ...process.env, SITE_CHECK_ROUND: "5", YY_PG_BROWSER_ORIGIN: base, YY_PG_BROWSER_SESSION: isolated.session },
      silent: true,
    });
    const browserOutput: Buffer[] = [];
    browser.stdout?.on("data", chunk => browserOutput.push(chunk));
    browser.stderr?.on("data", chunk => browserOutput.push(chunk));
    if ((await once(browser, "close"))[0] !== 0) {
      const detail = Buffer.concat(browserOutput).toString("utf8").split(isolated.session).join("[遮蔽]");
      throw Error("隔離 Edge 登入驗收失敗\n" + detail.slice(-2500));
    }
    console.log("PASS｜Edge 實測後台未登入、錯誤憑證、登入查單與登出，" + Math.round(performance.now() - browserStart) + " ms");
    const failures = express();
    const failureLimits = createInquiryLimits();
    failures.locals.inquiryLimits = failureLimits;
    failures.use("/api", failureLimits.general);
    failures.use("/api/admin/works", adminWorksRouter);
    const failureServer = createServer(failures);
    try {
      const failureBase = await listen(failureServer);
      for (let i = 0; i < 10; i++) {
        expect((await fetch(failureBase + "/api/admin/works?limit=1")).status).toBe(401);
      }
      expect((await fetch(failureBase + "/api/admin/works?limit=1")).status).toBe(429);
    } finally {
      failureServer.close();
    }
    console.log("PASS｜管理中介層：12 次正常翻頁不耗登入額度，累計第 11 次驗證回 429");
  } finally {
    server.close();
  }
}

async function startMailWorker(acceptMail = false, pauseRead = false) {
  const worker = fork(fileURLToPath(new URL("./mail-pg-worker.ts", import.meta.url)), {
    execArgv: ["--import", "tsx"],
    env: { ...process.env, YY_APPROVED_LOCAL_PG: "AP-R10-disposable-only" },
    stdio: ["ignore", "ignore", "ignore", "ipc"],
  });
  const messages: unknown[] = [];
  const closed = once(worker, "close");
  try {
    const nextMessage = () => Promise.race([
      once(worker, "message", { signal: AbortSignal.timeout(15000) }).then(([message]) => message),
      closed.then(() => { throw Error("郵件子程序提前退出"); }),
    ]);
    expect(await nextMessage()).toBe("waiting-for-credentials");
    const ready = nextMessage();
    worker.send({ password: isolated.connection.password, acceptMail, pauseRead });
    expect(await ready).toBe("ready");
  } catch (error) {
    worker.kill();
    await closed;
    throw error;
  }
  worker.on("message", message => messages.push(message));
  return { worker, messages, closed };
}

it("既有 migration 結構不足時，複驗可獨立執行的路由和跨程序認領", async context => {
  const reader = new PrismaClient({ adapter: new PrismaPg(isolated.connection) });
  const app = express();
  const server = createServer(app);
  const workers: Awaited<ReturnType<typeof startMailWorker>>[] = [];
  try {
    const [guard] = await reader.$queryRaw<{ ok: boolean; drift: boolean }[]>`
      SELECT current_database() = 'yongyu_r5_acceptance' AND current_user = 'yy_r5_test'
        AND inet_server_addr() = '127.0.0.1'::inet AND inet_server_port() = 54329 AS ok,
        to_regclass('public.works') IS NULL AND to_regclass('public.members') IS NULL AS drift`;
    if (!guard?.ok) throw Error("驗收庫連線條件不符");
    if (!guard.drift) context.skip();
    expect(await reader.inquiry.count()).toBe(0);
    expect(await reader.outboxEvent.count()).toBe(0);
    const columns = await reader.$queryRaw<{ name: string }[]>`
      SELECT column_name AS name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'inquiries' ORDER BY ordinal_position`;
    console.log("實庫 inquiries 欄位：" + columns.map(row => row.name).join(", "));
    app.use(express.json());
    app.use("/api/inquiries", inquiryRouter);
    app.use("/limited", limitedInquiryApp());
    app.use("/api/member", memberAuthRouter, memberProfileRouter);
    app.use("/api/admin/inquiries", adminInquiriesRouter);
    app.use("/api/admin/works", adminWorksRouter);
    const errorHandler: express.ErrorRequestHandler = (error, _req, res, _next) => {
      const code = error?.code;
      res.status(500).json({ code: code === "P2021" || code === "P2022" ? code : "OTHER" });
    };
    app.use(errorHandler);
    const base = await listen(server);
    const email = "test-member@example.invalid";
    const id = randomUUID();
    const token = jwt.sign({ memberId: id, email }, process.env.JWT_SECRET!, { expiresIn: "1m" });
    const member = { Authorization: "Bearer " + token };
    const admin = { "x-admin-key": isolated.session };
    expect((await fetch(base + "/api/inquiries/" + id)).status).toBe(404);
    const history = await fetch(base + "/api/member/inquiries", { headers: member });
    expect(history.status).toBe(403);
    expect(await history.json()).toEqual({ code: "INQUIRY_HISTORY_UNAVAILABLE" });
    expect((await fetch(base + "/api/admin/inquiries", { headers: member })).status).toBe(401);
    expect((await fetch(base + "/api/admin/works?limit=1", { headers: { "x-admin-key": randomUUID() } })).status).toBe(401);
    console.log("PASS｜公開查單 404；合成 JWT 歷史 403；會員及錯誤管理憑證 401");

    const validation = await fetch(base + "/api/admin/works?limit=1", { headers: admin });
    expect(validation.status).toBe(500);
    expect(await validation.json()).toEqual({ code: "P2021" });
    const login = await fetch(base + "/api/member/login", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: randomUUID() }),
    });
    expect(login.status).toBe(500);
    expect(await login.json()).toEqual({ code: "P2021" });
    await reader.$executeRaw`
      INSERT INTO inquiries (id, name, email, message, "updatedAt")
      VALUES (${id}, 'AP-R10 合成', ${email}, '舊版結構驗收', CURRENT_TIMESTAMP)`;
    for (const path of ["?page=1", "?review=1"]) {
      const list = await fetch(base + "/api/admin/inquiries" + path, { headers: admin });
      expect(list.status).toBe(500);
      expect(await list.json()).toEqual({ code: "P2022" });
    }
    await reader.$executeRaw`DELETE FROM inquiries WHERE id = ${id}`;
    console.log("FAIL｜管理登入驗證／會員登入 500 P2021；管理列表／對帳 500 P2022");
    const post = () => fetch(base + "/limited", {
      method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": randomUUID() },
      body: JSON.stringify({ name: "AP-R10 合成", email, message: "本機測試" }),
    });
    for (let i = 0; i < 5; i++) expect((await post()).status).toBe(503);
    expect((await post()).status).toBe(429);
    expect(await reader.inquiry.count()).toBe(0);
    expect(await reader.outboxEvent.count()).toBe(0);
    console.log("FAIL｜一般詢價 503，0 單／0 事件；PASS｜第 6 次限流 429");

    // 只寫既有 outbox 表。沒有對應可用的 Inquiry，認領後會在實際查詢報錯。
    const event = await reader.outboxEvent.create({ data: {
      aggregateId: id, aggregateType: "inquiry", eventType: "INQUIRY_STUDIO",
      correlationId: randomUUID(), payload: { version: 2 }, status: "inquiry_queued",
    } });
    for (let i = 0; i < 2; i++) workers.push(await startMailWorker());
    const start = performance.now();
    for (const { worker } of workers) worker.send("run");
    for (const handle of workers) expect((await handle.closed)[0]).toBe(0);
    const messages = workers.flatMap(handle => handle.messages);
    expect(messages).toEqual(["unconfirmed"]);
    const claim = await reader.outboxEvent.findUniqueOrThrow({ where: { eventId: event.eventId } });
    expect(claim.status).toBe("inquiry_sending");
    expect(claim.lastRetryAt).toBeInstanceOf(Date);
    const claimMs = Math.round(performance.now() - start);
    await reader.outboxEvent.update({
      where: { eventId: event.eventId }, data: { lastRetryAt: new Date(Date.now() - 301_000) },
    });
    const restart = await startMailWorker();
    workers.push(restart);
    const recoveryStart = performance.now();
    restart.worker.send("run");
    expect((await restart.closed)[0]).toBe(0);
    expect(restart.messages).toEqual([]);
    const expired = await reader.outboxEvent.findUniqueOrThrow({ where: { eventId: event.eventId } });
    expect(expired.status).toBe("unknown");
    expect(expired.errorMessage).toBe("STALE_CLAIM");
    expect(expired.retryCount).toBe(0);
    console.log(`PASS（部分）｜兩程序認領一次 ${claimMs} ms；第三程序恢復為 unknown ${Math.round(performance.now() - recoveryStart)} ms，零投遞`);
  } finally {
    for (const { worker, closed } of workers) {
      if (worker.exitCode === null && worker.signalCode === null) worker.kill();
      await closed;
    }
    server.close();
    await Promise.all([prisma.$disconnect(), reader.$disconnect()]);
  }
}, 45_000);
