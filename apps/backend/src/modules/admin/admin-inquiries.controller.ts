import { trackHttp } from "../../shared/shutdown";
import { inquiryLimits, adminOperation } from "../../shared/middleware/inquiry-limits";
import { Router, Request, Response } from "express";
import type { Router as ExpressRouter } from "express";
import { z } from "zod";
import { prisma } from "../../shared/db/prisma";
import { adminAuthMiddleware } from "../../shared/middleware/admin-auth.middleware";
import { inquiryProducts } from "../inquiry/inquiry-products";
import { orderBy, reviewPage, summary, withNotifications } from "./inquiry-reconciliation";

export const adminInquiriesRouter: ExpressRouter = Router();
adminInquiriesRouter.use((_req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  next();
});
adminInquiriesRouter.use(adminAuthMiddleware);

const INQUIRY_STATUSES = [
  "newInquiry",
  "pending",
  "replied",
  "contacted",
  "negotiating",
  "completed",
  "closed",
] as const;

const QuerySchema = z.object({
  review: z.literal("1").optional(),
  status: z.enum(INQUIRY_STATUSES).optional(),
  page: z.coerce.number().int().positive().max(20_000_000).default(1),
  limit: z.coerce.number().int().positive().max(100).default(20),
});

const UpdateStatusSchema = z.object({
  status: z.enum(INQUIRY_STATUSES),
  adminNote: z.string().max(4000).optional(),
  updatedAt: z.string().datetime().optional(),
});

// GET /api/admin/inquiries
adminInquiriesRouter.get("/", trackHttp(async (req: Request, res: Response) => {
  const query = QuerySchema.safeParse(req.query);
  if (!query.success) {
    return res.status(400).json({
      code: "VALIDATION_ERROR",
      details: query.error.flatten(),
    });
  }

  const { status, page, limit } = query.data;
  const release = inquiryLimits(req)?.operation(res, query.data.review ? "REVIEW_RATE" : "ADMIN_READ");
  if (release === null) return;
  try {
    const skip = (page - 1) * limit;
    const where = status ? { status } : {};

    // 同一頁的資料和筆數使用同一份快照。時間相同時仍有固定順序。
    const result = await prisma.$transaction(async tx => {
      if (query.data.review) return reviewPage(tx, where, page, limit);
      const items = await tx.inquiry.findMany({
        where, orderBy, skip, take: limit, select: summary,
      });
      const total = await tx.inquiry.count({ where });
      return { items: await withNotifications(tx, items), total, page, limit };
    }, { isolationLevel: "RepeatableRead", timeout: 10000 });
    res.json(result);
  } finally {
    release?.();
  }

}));

adminInquiriesRouter.get("/:id", adminOperation, trackHttp(async (req: Request<{ id: string }>, res) => {
  const item = await prisma.inquiry.findUnique({
    where: { id: req.params.id },
    select: {
      id: true, name: true, email: true, phone: true, lineId: true, whatsapp: true, country: true,
      inquiryType: true, message: true, budgetRange: true, purpose: true, needsShipping: true,
      contactPreference: true, products: true, workId: true, status: true, adminNote: true, createdAt: true, updatedAt: true,
    },
  });
  if (!item) return res.status(404).json({ code: "INQUIRY_NOT_FOUND" });
  const work = item.workId ? await prisma.work.findFirst({
    where: { id: item.workId, status: "published" },
    select: { id: true, titleZh: true, categoryId: true },
  }) : null;
  const products = inquiryProducts.safeParse(item.products);
  const [detail] = await withNotifications(prisma, [{ ...item, work, products: products.success ? products.data : [] }]);
  res.json(detail);
}));

// 業務狀態只代表人工標記。沒有寄件、通話或回覆時間的證據。
adminInquiriesRouter.put("/:id/status", adminOperation, trackHttp(async (req: Request<{ id: string }>, res) => {
  const body = UpdateStatusSchema.safeParse(req.body);
  if (!body.success || (body.data.adminNote !== undefined && body.data.updatedAt === undefined)) {
    return res.status(400).json({ code: "VALIDATION_ERROR" });
  }
  const { status, adminNote, updatedAt } = body.data;
  const id = req.params.id;
  const version = updatedAt === undefined ? undefined : new Date(updatedAt);
  // 同一毫秒內的連續更新也必須產生新版本。
  const nextVersion = version && new Date(Math.max(Date.now(), version.getTime() + 1));
  const result = await prisma.inquiry.updateMany({
    where: { id, ...(version && { updatedAt: version }) },
    data: { status, ...(adminNote !== undefined && { adminNote }), ...(nextVersion && { updatedAt: nextVersion }) },
  });
  if (result.count === 0) {
    const exists = await prisma.inquiry.findUnique({ where: { id }, select: { id: true } });
    return res.status(exists ? 409 : 404).json({ code: exists ? "INQUIRY_CHANGED" : "INQUIRY_NOT_FOUND" });
  }
  res.json({ id, status });
}));
