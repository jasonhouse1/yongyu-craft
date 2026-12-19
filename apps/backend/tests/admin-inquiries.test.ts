import { once } from "node:events";
import { randomUUID } from "node:crypto";
import express from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { adminInquiriesRouter } from "../src/modules/admin/admin-inquiries.controller";
import { inquiryRouter } from "../src/modules/inquiry/inquiry.controller";

const db = vi.hoisted(() => ({
  inquiry: { findUnique: vi.fn(), findMany: vi.fn(), count: vi.fn(), updateMany: vi.fn() },
  outboxEvent: { findMany: vi.fn(async () => []) },
  work: { findFirst: vi.fn() },
  $transaction: vi.fn(),
}));
// 此處只驗 HTTP 契約，跨程序／等鎖及版本值由 acceptance/versions.pg.ts 驗收。
vi.mock("../src/modules/admin/inquiry-status", () => ({ updateInquiryStatus: db.inquiry.updateMany }));
vi.mock("../src/shared/db/prisma", () => ({ prisma: db }));

const session = randomUUID();
const app = express();
app.use(express.json());
app.use("/admin", adminInquiriesRouter);
app.use("/public", inquiryRouter);
const server = app.listen(0, "127.0.0.1");
let base: string;
beforeAll(async () => {
  if (!server.listening) await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw Error("缺少本機測試連接埠");
  base = "http://127.0.0.1:" + address.port;
  process.env.ADMIN_SECRET_KEY = session;
});
afterAll(() => { server.close(); delete process.env.ADMIN_SECRET_KEY; });
beforeEach(() => {
  vi.clearAllMocks();
  db.$transaction.mockImplementation(fn => fn(db));
});
const request = (route: string, auth: string = session, body?: object) => fetch(base + route, {
  headers: { "Content-Type": "application/json", ...(auth && { "x-admin-key": auth }) },
  ...(body && { method: "PUT", body: JSON.stringify(body) }),
});

describe("實際 Express 與管理中介層，資料庫替身", () => {
  for (const route of ["/admin", "/admin/test", "/admin/test/status"]) {
    it(route + " 無權限不得讀寫", async () => {
      for (const value of ["", "test-invalid"]) {
        const res = await request(route, value, route.endsWith("status") ? { status: "contacted" } : undefined);
        expect(res.status).toBe(401);
        expect(res.headers.get("cache-control")).toContain("no-store");
        expect(db.$transaction).not.toHaveBeenCalled();
        expect(db.inquiry.findUnique).not.toHaveBeenCalled();
        expect(db.inquiry.updateMany).not.toHaveBeenCalled();
        expect(db.outboxEvent.findMany).not.toHaveBeenCalled();
      }
    });
  }
  it("公開查單不以收件識別授權，也不查資料", async () => {
    const res = await request("/public/test", "");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ code: "NOT_FOUND" });
    expect(db.inquiry.findUnique).not.toHaveBeenCalled();
  });
  it("第六頁由 DB 排序與篩選，摘要不取聯絡、備註與需求", async () => {
    db.inquiry.findMany.mockResolvedValue([{ id: "test" }]);
    db.inquiry.count.mockResolvedValue(101);
    const res = await request("/admin?page=6&status=pending");
    expect(await res.json()).toMatchObject({ total: 101 });
    const args = db.inquiry.findMany.mock.calls[0][0];
    expect(args).toMatchObject({ skip: 100, take: 20, where: { status: "pending" },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }] });
    expect(Object.keys(args.select).sort()).toEqual(["createdAt", "id", "inquiryType", "name", "status", "workId"]);
    expect(db.inquiry.count).toHaveBeenCalledWith({ where: args.where });
    expect(db.$transaction.mock.calls[0][1]).toMatchObject({ isolationLevel: "RepeatableRead" });
  });
  it("無效分頁與狀態回 400", async () => {
    for (const q of ["page=0", "limit=101", "status=new", "page=99999999999"]) {
      expect((await request("/admin?" + q)).status).toBe(400);
    }
    expect(db.$transaction).not.toHaveBeenCalled();
  });
  it("查無資料回 404，下架作品保留編號與內部備註", async () => {
    db.inquiry.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({
      id: "test", workId: "test-archived", adminNote: "測試內部",
    });
    db.work.findFirst.mockResolvedValue(null);
    expect((await request("/admin/missing")).status).toBe(404);
    const res = await request("/admin/test");
    expect(await res.json()).toMatchObject({ workId: "test-archived", work: null, adminNote: "測試內部" });
    expect(db.work.findFirst.mock.calls[0][0].where.status).toBe("published");
  });
  it("同一版本的並行寫入只有一人成功，失敗方不能改狀態", async () => {
    const updatedAt = new Date().toISOString();
    let saved = { status: "pending", adminNote: "舊備註", updatedAt: new Date(updatedAt) };
    db.inquiry.findUnique.mockResolvedValue({ id: "test" });
    db.inquiry.updateMany.mockImplementation(async ({ where, data }) => {
      if (where.updatedAt.getTime() !== saved.updatedAt.getTime()) return { count: 0 };
      saved = { ...saved, ...data, updatedAt: new Date(saved.updatedAt.getTime() + 1) };
      return { count: 1 };
    });
    const edits = [
      { status: "contacted", adminNote: "", updatedAt },
      { status: "closed", adminNote: "測試備註", updatedAt },
    ];
    const results = await Promise.all(edits.map(patch => request("/admin/test/status", session, patch)));
    expect(results.map(res => res.status).sort()).toEqual([200, 409]);
    const { status, adminNote } = edits[results.findIndex(res => res.ok)];
    expect(saved).toMatchObject({ status, adminNote });
    expect(saved.updatedAt.getTime()).toBeGreaterThan(Date.parse(updatedAt));
    expect(db.inquiry.updateMany.mock.calls.every(([args]) => !("repliedAt" in args.data))).toBe(true);
  });

  it("缺版本或版本畸形時拒絕新增、修改及清空備註", async () => {
    for (const adminNote of ["測試備註", ""]) {
      for (const updatedAt of [undefined, "", null, "2026-02-30T00:00:00Z", "2026-12-19T12:34:56.1234Z"]) {
        const res = await request("/admin/test/status", session, { status: "contacted", adminNote, updatedAt });
        expect(res.status).toBe(400);
        expect(await res.json()).toEqual({ code: "VALIDATION_ERROR" });
      }
    }
    expect(db.inquiry.updateMany).not.toHaveBeenCalled();
  });

  it("純狀態更新保留已存備註，夾帶空值、別名或巢狀欄位無法覆寫", async () => {
    const saved = { status: "pending", adminNote: "管理者先前儲存的備註" };
    db.inquiry.updateMany.mockImplementation(async ({ data }) => {
      Object.assign(saved, data);
      return { count: 1 };
    });
    const route = "/admin/test/status";
    expect((await request(route, session, { status: "contacted", adminNote: null })).status).toBe(400);
    expect((await request(route, session, { status: "contacted", adminNote: "" })).status).toBe(400);
    expect(db.inquiry.updateMany).not.toHaveBeenCalled();

    const patch = { status: "contacted", note: "替代值", data: { adminNote: "" } };
    expect((await request(route, session, patch)).status).toBe(200);
    expect(db.inquiry.updateMany).toHaveBeenCalledTimes(1);
    expect(db.inquiry.updateMany).toHaveBeenCalledWith({ where: { id: "test" }, data: { status: "contacted" } });
    expect(saved).toEqual({ status: "contacted", adminNote: "管理者先前儲存的備註" });
  });

  it("附版本查無詢價回 404，純狀態更新可暫時省略版本", async () => {
    db.inquiry.updateMany.mockReset().mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 1 });
    db.inquiry.findUnique.mockResolvedValue(null);
    const res = await request("/admin/missing/status", session, {
      status: "contacted", adminNote: "", updatedAt: new Date().toISOString(),
    });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ code: "INQUIRY_NOT_FOUND" });
    expect((await request("/admin/test/status", session, { status: "contacted" })).status).toBe(200);
    expect(db.inquiry.updateMany).toHaveBeenLastCalledWith({ where: { id: "test" }, data: { status: "contacted" } });
  });
});
