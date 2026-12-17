import { trackHttp } from "../../shared/shutdown";
import { inquiryLimits } from "../../shared/middleware/inquiry-limits";
import { Router, Request, Response } from "express";
import type { Router as ExpressRouter } from "express";
import { z } from "zod";
import { inquiryProducts } from "./inquiry-products";
import { InquiryService } from "./inquiry.service";
import { InquiryRepository } from "./inquiry.repository";

export const inquiryRouter: ExpressRouter = Router();
const inquiryService = new InquiryService(new InquiryRepository());

const CreateInquirySchema = z.object({
  honeypot: z.string().max(0).optional(),
  name: z.string().trim().min(1, "name is required"),
  email: z.string().email("invalid email"),
  phone: z.string().optional(),
  lineId: z.string().optional(),
  whatsapp: z.string().optional(),
  country: z.string().optional(),
  inquiryType: z
    .enum(["artwork", "custom", "appointment", "corporate", "international"])
    .default("artwork"),
  workId: z.string().min(1).optional(),
  budgetRange: z.string().optional(),
  purpose: z.string().optional(),
  message: z.string().trim().min(1, "message is required"),
  needsShipping: z.boolean().optional(),
  contactPreference: z.string().optional(),
  products: inquiryProducts.optional(),
});

inquiryRouter.post("/", trackHttp(async (req: Request, res: Response) => {
  const release = inquiryLimits(req)?.submit(req, res);
  if (release === null) return;
  try {
    const body = CreateInquirySchema.safeParse(req.body);

    if (!body.success) {
      return res.status(400).json({
        code: "VALIDATION_ERROR",
        message: "Invalid inquiry payload",
        details: body.error.flatten(),
      });
    }

    const { honeypot, ...input } = body.data;
    if (honeypot) {
      return res.json({ success: true });
    }
    const attempt = req.get("Idempotency-Key");
    if (attempt !== undefined && !/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(attempt)) {
      return res.status(400).json({ code: "INVALID_ATTEMPT" });
    }
    const result = await inquiryService.createInquiry(input, attempt).catch(() => null);
    if (!result) {
      // 提交結果可能不明，客戶端保留原識別重試。禁止輸出例外物件與請求資料。
      console.error("[Inquiry] write unconfirmed");
      return res.status(503).json({ code: "INQUIRY_UNCONFIRMED" });
    }
    if ("code" in result) {
      return res.status(result.code === "WORK_UNAVAILABLE" ? 404 : 409).json(result);
    }

    res.status(201).json(result);
  } finally {
    release?.();
  }

}));

// 收件識別僅用於重試。公開入口一律不查資料，避免洩露個資、內部備註或單據是否存在。
inquiryRouter.get("/:id", (_req, res) => {
  res.set("Cache-Control", "no-store").status(404).json({ code: "NOT_FOUND" });
});
