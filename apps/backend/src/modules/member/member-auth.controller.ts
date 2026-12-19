import { trackBackground, trackHttp } from "../../shared/shutdown";
import { inquiryLimits } from "../../shared/middleware/inquiry-limits";
import { Router, Request, Response } from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { randomBytes } from "crypto";
import { memberMailer } from "./member-mail";
import { resetLifetime, resetPassword, verifyEmail } from "./member-credentials";
import { prisma } from "../../shared/db/prisma";
import { JWT_SECRET } from "../../shared/auth/jwt";

export const memberAuthRouter = Router();

const FRONTEND_URL = process.env.FRONTEND_URL ?? "http://localhost:3001";
const unavailable = { code: "MEMBER_MAIL_UNAVAILABLE", message: "目前無法提供信箱驗證或密碼重設服務。" };

memberAuthRouter.use((_req, res, next) => {
  res.set("Cache-Control", "private, no-store").set("Referrer-Policy", "no-referrer");
  next();
});

const RegisterSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
  name: z.string().optional(),
  honeypot: z.string().max(0).optional(),
});

const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

memberAuthRouter.post("/register", trackHttp(async (req: Request, res: Response) => {
  const body = RegisterSchema.safeParse(req.body);
  if (!body.success) {
    return res
      .status(400)
      .json({ code: "VALIDATION_ERROR", details: body.error.flatten() });
  }
  const { email, password, name } = body.data;
  const mail = memberMailer();
  if (!mail) return res.status(503).json(unavailable);

  const existing = await prisma.member.findUnique({ where: { email } });
  if (existing) {
    return res
      .status(409)
      .json({ code: "EMAIL_EXISTS", message: "此 Email 已被註冊" });
  }

  const passwordHash = await bcrypt.hash(password, 12);
  const verifyToken = randomBytes(32).toString("hex");

  await prisma.member.create({
    data: { email, passwordHash, name, isVerified: false, verifyToken },
  });

  trackBackground(req, () => mail("verify", email, verifyToken));
  return res.status(201).json({ message: "帳號已建立，尚未驗證。若收到驗證信，請在 24 小時內完成驗證。" });
}));

memberAuthRouter.post("/login", trackHttp(async (req: Request, res: Response) => {
  const body = LoginSchema.safeParse(req.body);
  if (!body.success) {
    return res
      .status(400)
      .json({ code: "VALIDATION_ERROR", details: body.error.flatten() });
  }
  const { email, password } = body.data;
  const settle = inquiryLimits(req)?.failure(req, res, "login", email);
  if (settle === null) return;
  let invalid = false;
  try {
    const member = await prisma.member.findUnique({ where: { email } });
    if (!member) {
      invalid = true;
      return res
        .status(401)
        .json({ code: "INVALID_CREDENTIALS", message: "Email 或密碼錯誤" });
    }
    if (!member.isVerified) {
      return res
        .status(403)
        .json({ code: "NOT_VERIFIED", message: "請先驗證信箱" });
    }

    const valid = await bcrypt.compare(password, member.passwordHash);
    if (!valid) {
      invalid = true;
      return res
        .status(401)
        .json({ code: "INVALID_CREDENTIALS", message: "Email 或密碼錯誤" });
    }

    const token = jwt.sign(
      { memberId: member.id, email: member.email, name: member.name },
      JWT_SECRET,
      { expiresIn: "7d" }
    );

    await prisma.member.update({
      where: { id: member.id },
      data: { lastLoginAt: new Date() },
    });

    return res.json({
      token,
      member: { id: member.id, email: member.email, name: member.name },
    });
  } finally {
    settle?.(invalid);
  }

}));

// 舊信件沿用 GET。新信件的憑證只從 POST 本文取得，不附於請求網址。
const verify = trackHttp(async (req: Request, res: Response) => {
  const settle = inquiryLimits(req)?.failure(req, res, "verify");
  if (settle === null) return;
  let invalid = false;
  try {
    const token = req.method === "POST" ? req.body?.token : req.query.token;
    invalid = typeof token !== "string" || !await verifyEmail(token);
    if (invalid) return res.status(400).json({ code: "INVALID_TOKEN", message: "驗證連結已失效" });
    if (req.method === "POST") return res.json({ verified: true });
    return res.redirect(`${FRONTEND_URL}/member?verified=true`);
  } finally {
    settle?.(invalid);
  }
});
memberAuthRouter.head("/verify", (_req, res) => { res.status(405).end(); });
memberAuthRouter.get("/verify", verify);
memberAuthRouter.post("/verify", verify);

memberAuthRouter.post(
  "/forgot-password",
  trackHttp(async (req: Request, res: Response) => {
    const body = z
      .object({ email: z.string().email() })
      .safeParse(req.body);
    if (!body.success) {
      return res
        .status(400)
        .json({ code: "VALIDATION_ERROR", details: body.error.flatten() });
    }

    const mail = memberMailer();
    if (!mail) return res.status(503).json(unavailable);
    const { email } = body.data;
    // 帳號查詢、更新及投遞都不影響可觀察的回應，也不轉送商家錯誤。
    trackBackground(req, async () => {
      const member = await prisma.member.findUnique({ where: { email }, select: { id: true } });
      if (!member) return;
      const resetToken = randomBytes(32).toString("hex");
      await prisma.member.update({
        where: { id: member.id },
        data: { resetToken, resetTokenExp: new Date(Date.now() + resetLifetime) },
      });
      await mail("reset-password", email, resetToken);
    });
    return res.json({ message: "若收到重設信，請於 1 小時內使用連結。請勿重複送出。" });
  })
);

memberAuthRouter.post(
  "/reset-password",
  trackHttp(async (req: Request, res: Response) => {
    const body = z
      .object({ token: z.string(), password: z.string().min(8) })
      .safeParse(req.body);
    if (!body.success) {
      return res
        .status(400)
        .json({ code: "VALIDATION_ERROR", details: body.error.flatten() });
    }
    const { token, password } = body.data;
    const settle = inquiryLimits(req)?.failure(req, res, "reset");
    if (settle === null) return;
    let invalid = false;
    try {
      invalid = !await resetPassword(token, password);
      if (invalid) return res.status(400).json({ code: "INVALID_TOKEN", message: "重設連結已失效" });
      return res.json({ message: "密碼已重設，請重新登入" });
    } finally {
      settle?.(invalid);
    }

  })
);
