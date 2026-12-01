import { Router, Request, Response } from "express";
import type { Router as ExpressRouter } from "express";
import { z } from "zod";
import { InquiryService } from "./inquiry.service";
import { InquiryRepository } from "./inquiry.repository";

export const inquiryRouter: ExpressRouter = Router();
const inquiryService = new InquiryService(new InquiryRepository());

inquiryRouter.use((_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

const CreateInquirySchema = z.object({
  honeypot: z.string().max(0).optional(),
  name: z.string().min(1, "name is required"),
  email: z.string().email("invalid email"),
  phone: z.string().optional(),
  lineId: z.string().optional(),
  whatsapp: z.string().optional(),
  country: z.string().optional(),
  inquiryType: z
    .enum(["artwork", "custom", "appointment", "corporate", "international"])
    .default("artwork"),
  workId: z.string().optional(),
  budgetRange: z.string().optional(),
  purpose: z.string().optional(),
  message: z.string().min(1, "message is required"),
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
  const result = await inquiryService.createInquiry(input);

  res.status(201).json(result);
});

// Public submissions have no public detail reader. Do not inspect credentials or
// query a record here: existence and personal data must not affect the response.
inquiryRouter.get(["/", "/:id"], (_req: Request, res: Response) => {
  res.status(404).json({
    code: "INQUIRY_NOT_FOUND",
    message: "Inquiry not found",
  });
});
