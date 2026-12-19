import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { expect, vi } from "vitest";
import type { PrismaClient } from "../generated/prisma/client";
import { createApplication } from "../src/application";
import { prisma } from "../src/shared/db/prisma";
import { processInquiryMail } from "../src/modules/inquiry/inquiry.subscribers";
import { createMediaAccess, mediaBusy, mediaParallel, publicMedia } from "../src/modules/work/media-access";
import { publishMediaRevision } from "../src/modules/work/media-authority";

const url = "/media/00000000-0000-4000-8000-000000000045.webp";
const sha256 = "e".repeat(64);
const workId = "rh3-synthetic";
const at = "2020-01-01T00:00:00.000Z";
const first = { version: 1, revision: 1, withdrawals: [], approvals: [{
  url, sha256, kind: "image", scope: "public-work", workId, approvedBy: "隔離測試", approvedAt: at,
}] };
const second = { ...first, revision: 2, withdrawals: [{ url, sha256, withdrawnAt: at, reason: "隔離撤回" }] };
const rule = { max: 20, windowMs: 60_000 };

export async function checkCapacity(reader: PrismaClient, session: string, delivered: () => number) {
  if (process.env.YY_CAPACITY_CHECK !== "RH3") throw Error("CAPACITY_CHECK_INVALID");
  for (const db of [prisma, reader]) {
    const [guard] = await db.$queryRaw<{ ok: boolean }[]>`
      SELECT current_database() = 'yongyu_r5_acceptance' AND current_user = 'yy_r5_test'
        AND inet_server_addr() = '127.0.0.1'::inet AND inet_server_port() = 54329
        AND NOT pg_is_in_recovery() AS ok`;
    if (!guard?.ok) throw Error("驗收庫連線條件不符");
  }
  if (await reader.inquiry.count() || await reader.outboxEvent.count() || await reader.work.count()
    || await reader.snapshotSequence.count()) throw Error("非空白驗收庫");
  const row = await prisma.work.create({ data: {
    id: workId, slug: workId, titleZh: "隔離合成作品", descriptionZh: "非商品", categoryId: "test",
    coverImage: url, status: "published", materials: [], techniques: [],
  } });
  const old = createMediaAccess(first, prisma);
  expect(await old.resolve(url)).toBeUndefined();
  await publishMediaRevision(reader, null, first);
  expect(await old.resolve(url)).toEqual({ sha256 });
  expect((await old.projector())(row).coverImage).toBe(url + "?v=" + sha256);
  const { app, httpWork } = createApplication({ isDev: false, isStopping: () => false, policy: {
    operations: { ADMIN_READ: rule, ADMIN_WRITE: rule, REVIEW_RATE: rule },
    reviewParallel: 1, submitParallel: 2, submitTotal: rule, authTotal: rule, loginAccount: rule,
  } });
  // 只換合成清冊，作品查詢、交易、限流、HTTP、通知和對帳均走產品程式。
  const resolve = vi.spyOn(publicMedia, "resolve").mockImplementation(old.resolve);
  const project = vi.spyOn(publicMedia, "projector").mockImplementation(old.projector);
  const server = app.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw Error("測試服務未就緒");
    const base = "http://127.0.0.1:" + address.port + "/api";
    const media = () => fetch(base + "/works" + url, { redirect: "error" }).then(async response => {
      await response.arrayBuffer();
      return response.status;
    });
    const admin = (path: string) => fetch(base + "/admin/inquiries" + path, {
      headers: { "x-admin-key": session }, redirect: "error",
    });
    const waiting = async () => {
      const [stats] = await reader.$queryRaw<{ waiting: number; connections: number }[]>`
        SELECT count(*) FILTER (WHERE EXISTS (
          SELECT 1 FROM pg_locks l WHERE l.pid = a.pid AND NOT l.granted
            AND l.relation = 'snapshot_sequences'::regclass))::int AS waiting,
          count(*)::int AS connections
        FROM pg_stat_activity a WHERE datname = current_database() AND application_name = 'rh3-business'`;
      expect(stats.connections).toBeLessThanOrEqual(10);
      return stats.waiting;
    };

    // 只鎖一次性庫的政策表，從另一條觀測連線證實六筆查核已在等鎖。
    async function pressure(check: () => Promise<void>, timeout = false) {
      const pending: Promise<number>[] = [];
      try {
        await reader.$transaction(async tx => {
          await tx.$executeRaw`LOCK TABLE "snapshot_sequences" IN ACCESS EXCLUSIVE MODE`;
          for (let i = 0; i < mediaParallel; i++) pending.push(media());
          await vi.waitFor(async () => expect(await waiting()).toBe(mediaParallel), { interval: 20, timeout: 2500 });
          expect(await media()).toBe(429);
          await check();
          if (timeout) expect(await Promise.all(pending)).toEqual(Array(mediaParallel).fill(404));
          else expect(await waiting()).toBe(mediaParallel);
        }, { timeout: 12_000 });
        expect(await Promise.all(pending)).toEqual(Array(mediaParallel).fill(timeout ? 404 : 200));
        expect(await waiting()).toBe(0);
        expect(await media()).toBe(200);
      } finally {
        await Promise.allSettled(pending);
      }
    }

    let id = "";
    await pressure(async () => {
      const response = await fetch(base + "/inquiries", {
        method: "POST", redirect: "error", headers: { "Content-Type": "application/json", "Idempotency-Key": randomUUID() },
        body: JSON.stringify({ name: "本機測試", email: "test-customer@example.invalid", message: "容量測試", workId }),
      });
      expect(response.status).toBe(201);
      id = (await response.json() as { inquiryId: string }).inquiryId;
      expect(id).toBeTruthy();
      expect((await admin("/" + id)).status).toBe(200);
      expect(await reader.outboxEvent.count({ where: { aggregateId: id } })).toBe(2);
    });
    console.log("PASS｜CAP-04 六筆查核等鎖，第七筆 429，詢價 201、管理 200、兩筆事件");
    await pressure(async () => {
      await processInquiryMail();
      expect(delivered()).toBe(2);
      expect(await reader.outboxEvent.count({ where: { aggregateId: id, status: "processed" } })).toBe(2);
      const review = await admin("?review=1");
      expect(review.status).toBe(200);
      expect(await review.json()).toMatchObject({ total: 0 });
      const detail = await admin("/" + id);
      expect(await detail.json()).toMatchObject({ notifications: { studio: "accepted", customer: "accepted" } });
    });
    console.log("PASS｜CAP-05 六筆查核等鎖，通知兩筆認領回寫、回環兩封、管理對帳歸零");
    await pressure(async () => {}, true);
    console.log("PASS｜CAP-06 六筆等鎖逾時拒絕，等待歸零、重新查核 200");

    const competing = await Promise.allSettled([
      publishMediaRevision(prisma, first, second), publishMediaRevision(reader, first, second),
    ]);
    expect(competing.filter(item => item.status === "fulfilled")).toHaveLength(1);
    expect(await reader.snapshotSequence.count()).toBe(2);
    for (const replica of [old, createMediaAccess(second, reader), createMediaAccess(first, reader)]) {
      expect(await replica.resolve(url)).toBeUndefined();
      expect((await replica.projector())(row).coverImage).toBe("");
    }
    expect(await media()).toBe(404);
    const list = await fetch(base + "/works");
    expect(list.status).toBe(200);
    expect(await list.text()).not.toContain("/media/");
    await expect(publishMediaRevision(reader, second, { ...first, revision: 3 })).rejects.toThrow("MEDIA_WITHDRAWAL_LOST");
    expect(await old.resolve(url)).toBeUndefined();
    console.log("PASS｜MR-05／09 主庫雙發行者一勝，舊版、新版、重建與回退均未放行");
  } finally {
    server.close();
    server.closeAllConnections();
    await httpWork.drain();
    resolve.mockRestore();
    project.mockRestore();
  }
}
