import { trackHttp } from "../../shared/shutdown";
import { Router, Request, Response } from "express";
import { z } from "zod";
import { publicMedia } from "../work/media-access";
import { mediaSelect, publicCard } from "../work/public-media";
import bcrypt from "bcryptjs";
import { prisma } from "../../shared/db/prisma";
import { memberAuthMiddleware, type MemberRequest } from "../../shared/middleware/member-auth.middleware";

export const memberProfileRouter = Router();
memberProfileRouter.use(["/inquiries", "/favorites"], (_req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  next();
});
memberProfileRouter.use(memberAuthMiddleware);

memberProfileRouter.get("/me", trackHttp(async (req: Request, res: Response) => {
  const memberId = (req as MemberRequest).member.memberId;
  const member = await prisma.member.findUnique({
    where: { id: memberId },
    select: {
      id: true,
      email: true,
      name: true,
      phone: true,
      isVerified: true,
      lastLoginAt: true,
      createdAt: true,
    },
  });
  if (!member) {
    return res
      .status(404)
      .json({ code: "MEMBER_NOT_FOUND", message: "會員不存在" });
  }
  return res.json(member);
}));

memberProfileRouter.put("/me", trackHttp(async (req: Request, res: Response) => {
  const memberId = (req as MemberRequest).member.memberId;
  const body = z
    .object({
      name: z.string().min(1).optional(),
      phone: z.string().optional(),
    })
    .safeParse(req.body);
  if (!body.success) {
    return res
      .status(400)
      .json({ code: "VALIDATION_ERROR", details: body.error.flatten() });
  }
  const member = await prisma.member.update({
    where: { id: memberId },
    data: body.data,
    select: { id: true, email: true, name: true, phone: true },
  });
  return res.json(member);
}));

memberProfileRouter.put(
  "/change-password",
  trackHttp(async (req: Request, res: Response) => {
    const memberId = (req as MemberRequest).member.memberId;
    const body = z
      .object({
        currentPassword: z.string().min(1),
        newPassword: z.string().min(8),
      })
      .safeParse(req.body);
    if (!body.success) {
      return res
        .status(400)
        .json({ code: "VALIDATION_ERROR", details: body.error.flatten() });
    }
    const member = await prisma.member.findUnique({ where: { id: memberId } });
    if (!member) {
      return res
        .status(404)
        .json({ code: "MEMBER_NOT_FOUND", message: "會員不存在" });
    }
    const valid = await bcrypt.compare(
      body.data.currentPassword,
      member.passwordHash
    );
    if (!valid) {
      return res
        .status(401)
        .json({ code: "INVALID_PASSWORD", message: "目前密碼錯誤" });
    }
    const passwordHash = await bcrypt.hash(body.data.newPassword, 12);
    await prisma.member.update({
      where: { id: memberId },
      data: { passwordHash },
    });
    return res.json({ message: "密碼已更新" });
  })
);

memberProfileRouter.get(
  "/favorites",
  trackHttp(async (req: Request, res: Response) => {
    const memberId = (req as MemberRequest).member.memberId;
    const favs = await prisma.favorite.findMany({
      where: { memberId, work: { status: "published" } },
      select: {
        work: {
          select: {
            ...mediaSelect, titleZh: true, categoryId: true,
          },
        },
      },
      orderBy: { createdAt: "desc" },
    });
    const project = await publicMedia.projector();
    return res.set("X-Media-Policy", "revision-v1").json({ items: favs.map(({ work }) => publicCard(work, project)) });
  })
);

memberProfileRouter.post(
  "/favorites/:workId",
  trackHttp(async (req: Request, res: Response) => {
    const memberId = (req as MemberRequest).member.memberId;
    const workId = req.params.workId as string;
    const work = await prisma.work.findFirst({
      where: { id: workId, status: "published" },
      select: { id: true },
    });
    if (!work) {
      return res
        .status(404)
        .json({ code: "WORK_NOT_FOUND", message: "作品不存在" });
    }
    await prisma.favorite.upsert({
      where: { memberId_workId: { memberId, workId } },
      create: { memberId, workId },
      update: {},
    });
    return res.json({ success: true });
  })
);

memberProfileRouter.delete(
  "/favorites/:workId",
  trackHttp(async (req: Request, res: Response) => {
    const memberId = (req as MemberRequest).member.memberId;
    const workId = req.params.workId as string;
    await prisma.favorite.deleteMany({ where: { memberId, workId } });
    return res.json({ success: true });
  })
);

memberProfileRouter.get("/inquiries", (_req, res) => {
  return res.status(403).json({ code: "INQUIRY_HISTORY_UNAVAILABLE" });
});
