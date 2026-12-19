import express from "express";
import cors from "cors";
import helmet from "helmet";
import { createInquiryLimits } from "./shared/middleware/inquiry-limits";
import { checkWorkMedia, workRouter } from "./modules/work/work.controller";
import { inquiryRouter } from "./modules/inquiry/inquiry.controller";
import { adminWorksRouter } from "./modules/admin/admin-works.controller";
import { adminInquiriesRouter } from "./modules/admin/admin-inquiries.controller";
import { campaignRouter } from "./modules/campaign/campaign.controller";
import { adminCampaignRouter } from "./modules/campaign/admin-campaign.controller";
import { memberAuthRouter } from "./modules/member/member-auth.controller";
import { memberProfileRouter } from "./modules/member/member-profile.controller";
import { prisma } from "./shared/db/prisma";

import { createHttpWork, trackHttp } from "./shared/shutdown";

export function createApplication({
  isDev, frontendUrl, policy, isStopping,
}: {
  isDev: boolean;
  frontendUrl?: string;
  policy?: Parameters<typeof createInquiryLimits>[0];
  isStopping: () => boolean;
}) {
  const app = express();
  const httpWork = createHttpWork();
  app.locals.httpWork = httpWork;
  const admission: express.RequestHandler = (_req, res, next) => {
    if (isStopping()) {
      res.set("Cache-Control", "no-store").set("Connection", "close")
        .status(503).json({ code: "SERVICE_STOPPING" });
      return;
    }
    next();
  };
  app.use(admission);
  app.use(helmet({ contentSecurityPolicy: false }));

  app.use(cors({
    origin: [
      'http://localhost:3000',
      'http://localhost:3001',
      frontendUrl ?? 'https://independent-youth-production-2eba.up.railway.app',
    ],
    credentials: true,
    exposedHeaders: ["X-Media-Policy"],
  }));

  app.use(express.json({ limit: 102_400 }));
  app.use(admission);

  const limits = createInquiryLimits(policy, Date.now, !isDev);
  app.locals.inquiryLimits = limits;
  // 依 Express 實際命中的路由分流。管理路由先驗權，才可進入讀、寫與對帳配額。
  app.get("/api/works/media/:filename", limits.media, checkWorkMedia);
  app.get("/api/inquiries/:id", limits.general);
  app.use("/api/inquiries", inquiryRouter);
  app.use("/api/admin/works", adminWorksRouter);
  app.use("/api/admin/inquiries", adminInquiriesRouter);
  app.use("/api/admin/campaigns", adminCampaignRouter);
  app.use("/api", limits.general);
  app.post(["/api/member/login", "/api/member/register"], limits.memberAdmission);

  app.get("/health", trackHttp(async (_req, res) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      res.json({ status: "ok", db: "connected", uptime: process.uptime() });
    } catch {
      res.status(503).json({ status: "error", db: "disconnected" });
    }
  }));

  app.use("/api/works", workRouter);
  app.use("/api/campaigns", campaignRouter);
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
  // 亦涵蓋進入會員路由前的 JSON 解析失敗。不要讓原始錯誤、網址或請求本文進入預設日誌。
  const memberError: express.ErrorRequestHandler = (err, _req, res, next) => {
    if (res.headersSent) return next(Error("MEMBER_RESPONSE_INTERRUPTED"));
    const status = err?.status === 400 || err?.status === 413 ? err.status : 500;
    if (status === 500) console.error("MEMBER_REQUEST_FAILED");
    res.set("Cache-Control", "private, no-store").status(status).json({ code: "MEMBER_REQUEST_FAILED" });
  };
  app.use("/api/member", memberError);

  return { app, httpWork };
}
