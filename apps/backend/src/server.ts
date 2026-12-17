import "dotenv/config";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { adminLimiter, inquiryLimiter } from "./shared/middleware/inquiry-limits";
import { workRouter } from "./modules/work/work.controller";
import { inquiryRouter } from "./modules/inquiry/inquiry.controller";
import { adminWorksRouter } from "./modules/admin/admin-works.controller";
import { adminInquiriesRouter } from "./modules/admin/admin-inquiries.controller";
import { campaignRouter } from "./modules/campaign/campaign.controller";
import { adminCampaignRouter } from "./modules/campaign/admin-campaign.controller";
import { memberAuthRouter } from "./modules/member/member-auth.controller";
import { memberProfileRouter } from "./modules/member/member-profile.controller";
import { outboxProcessor } from "./shared/outbox/outbox-processor";
import { processInquiryMail } from "./modules/inquiry/inquiry.subscribers";
import { prisma } from "./shared/db/prisma";

const app = express();
const PORT = process.env.PORT ?? 3000;
const isDev = process.env.NODE_ENV !== "production";

app.use(helmet({ contentSecurityPolicy: false }));

app.use(cors({
  origin: [
    'http://localhost:3000',
    'http://localhost:3001',
    process.env.FRONTEND_URL ?? 'https://independent-youth-production-2eba.up.railway.app',
  ],
  credentials: true,
}));

app.use(express.json());

const generalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  skip: () => isDev,
  message: { code: 'TOO_MANY_REQUESTS', message: '請求過於頻繁' },
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  skip: () => isDev,
  message: { code: 'TOO_MANY_REQUESTS', message: '嘗試次數過多' },
});

app.use('/api', generalLimiter);
app.use('/api/inquiries', inquiryLimiter(isDev));
app.use('/api/admin', adminLimiter(isDev));
app.use('/api/member/login', authLimiter);
app.use('/api/member/register', authLimiter);

app.get("/health", async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ status: "ok", db: "connected", uptime: process.uptime() });
  } catch {
    res.status(503).json({ status: "error", db: "disconnected" });
  }
});

app.use("/api/works", workRouter);
app.use("/api/inquiries", inquiryRouter);
app.use("/api/campaigns", campaignRouter);
app.use("/api/admin/works", adminWorksRouter);
app.use("/api/admin/inquiries", adminInquiriesRouter);
app.use("/api/admin/campaigns", adminCampaignRouter);
app.use("/api/member", memberAuthRouter);
app.use("/api/member", memberProfileRouter);

// 也攔截 JSON 解析及管理查詢的例外。Express 預設處理器可能印出原始資料。
const inquiryError: express.ErrorRequestHandler = (err, _req, res, next) => {
  if (res.headersSent) return next(Error("INQUIRY_RESPONSE_INTERRUPTED"));
  const status = err?.status === 400 || err?.status === 413 ? err.status : 500;
  if (status === 500) console.error("[Inquiry] request failed");
  res.set("Cache-Control", "no-store").status(status).json({ code: "INQUIRY_REQUEST_FAILED" });
};
app.use(["/api/inquiries", "/api/admin/inquiries", "/api/member/inquiries"], inquiryError);

let mailTimer: ReturnType<typeof setInterval>;
const server = app.listen(PORT, () => {
  console.log(`Backend running at http://localhost:${PORT}`);
  mailTimer = setInterval(() => {
    processInquiryMail().catch(() => console.error("[Inquiry] notification poll failed"));
  }, 3000);
  outboxProcessor.start();
});

process.on("SIGTERM", () => {
  clearInterval(mailTimer);
  outboxProcessor.stop();
  server.close(() => process.exit(0));
});
