import { Router, Request, Response } from "express";
import type { Router as ExpressRouter } from "express";
import { z } from "zod";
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
  needsShipping: z.coerce.boolean().optional(),
  contactPreference: z.string().optional(),
  products: z
    .array(
      z.object({
        id: z.string(),
        name: z.string(),
      })
    )
    .optional(),
});

inquiryRouter.post("/", async (req: Request, res: Response) => {
  const body = CreateInquirySchema.safeParse(req.body);

  if (!body.success) {
    return res.status(400).json({
      code: "VALIDATION_ERROR",
      message: "Invalid inquiry payload",
      details: body.error.flatten(),
    });
  }

  const { products: _products, honeypot, ...input } = body.data;
  if (honeypot) {
    return res.json({ success: true });
  }
  const attempt = req.get("Idempotency-Key");
  if (attempt !== undefined && !/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(attempt)) {
    return res.status(400).json({ code: "INVALID_ATTEMPT" });
  }
  const result = await inquiryService.createInquiry(input, attempt);
  if ("code" in result) {
    return res.status(result.code === "WORK_UNAVAILABLE" ? 404 : 409).json(result);
  }

  res.status(201).json(result);
});

inquiryRouter.get("/:id", async (req: Request, res: Response) => {
  const id = Array.isArray(req.params.id)
    ? req.params.id[0]
    : req.params.id;

  if (!id) {
    return res.status(400).json({
      code: "INVALID_ID",
      message: "Invalid inquiry id",
    });
  }

  const inquiry = await inquiryService.getInquiry(id);

  if (!inquiry) {
    return res.status(404).json({
      code: "INQUIRY_NOT_FOUND",
      message: "Inquiry not found",
    });
  }

  res.json(inquiry);
});
