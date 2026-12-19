import { trackBackground, trackHttp } from "../../shared/shutdown";
import { Router, Request, Response } from "express";
import type { Router as ExpressRouter } from "express";
import { WorkService } from "./work.service";
import { WorkRepository } from "./work.repository";
import { prisma } from "../../shared/db/prisma";
import { cardSelect, publicCard } from "./public-media";
import { mediaBusy, publicMedia } from "./media-access";
import { z } from "zod";

export const workRouter: ExpressRouter = Router();
workRouter.use((_req, res, next) => {
  res.set("Cache-Control", "no-store").set("X-Media-Policy", "revision-v1");
  next();
});
const repository = new WorkRepository();
const workService = new WorkService(repository);

const QuerySchema = z.object({
  categoryId: z.string().optional(),
  isFeatured: z.coerce.boolean().optional(),
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(20),
});

workRouter.get("/", trackHttp(async (req: Request, res: Response) => {
  const query = QuerySchema.safeParse(req.query);
  if (!query.success) {
    return res.status(400).json({
      code: "VALIDATION_ERROR",
      message: "Invalid query parameters",
      details: query.error.flatten(),
    });
  }
  const result = await workService.getWorks(query.data);
  res.json(result);
}));

// featured — max 6, published, sorted by sortOrder
workRouter.get("/featured", trackHttp(async (_req: Request, res: Response) => {
  const items = await workService.getFeaturedWorks(6);
  res.json({ items });
}));

// 不依賴上次 DTO 或瀏覽器身分。每次送檔前，以當下仍發布的有效關聯查核版本。
export const checkWorkMedia = trackHttp(async (req: Request<{ filename: string }>, res) => {
  res.set("Cache-Control", "no-store");
  const decision = await publicMedia.resolve("/media/" + req.params.filename);
  if (decision === mediaBusy) return res.set("Retry-After", "1").status(429).end();
  if (!decision) return res.status(404).end();
  res.set("X-Media-Policy", "revision-v1").json(decision);
});

// B2: search?q= — must be before /:id
workRouter.get("/search", trackHttp(async (req: Request, res: Response) => {
  const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
  if (!q) {
    return res.json({ items: [] });
  }

  const items = await prisma.work.findMany({
    where: {
      status: "published",
      OR: [
        { titleZh: { contains: q } },
        { titleEn: { contains: q } },
        { descriptionZh: { contains: q } },
      ],
    },
    take: 10,
    orderBy: [{ sortOrder: "asc" }, { createdAt: "desc" }],
    select: cardSelect,
  });

  const project = await publicMedia.projector();
  res.json({ items: items.map(work => publicCard(work, project)) });
}));

// B1: id-or-slug lookup + viewCount increment + relatedWorks
workRouter.get("/:id", trackHttp(async (req: Request, res: Response) => {
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;

  if (!id) {
    return res.status(400).json({ code: "INVALID_ID", message: "Invalid work id" });
  }

  const record = await workService.findDetail(id);

  if (!record) {
    return res.status(404).json({ code: "WORK_NOT_FOUND", message: "Work not found" });
  }

  const workId = record.id;
  trackBackground(req, () => prisma.work.update({
    where: { id: workId }, data: { viewCount: { increment: 1 } },
  }));

  // B1: fetch 2 related works from same category
  const relatedWorks = await prisma.work.findMany({
    where: {
      categoryId: record.categoryId,
      status: "published",
      id: { not: workId },
    },
    take: 2,
    orderBy: [{ sortOrder: "asc" }, { createdAt: "desc" }],
    select: cardSelect,
  });

  const project = await publicMedia.projector();
  res.json({ ...repository.toSnapshot(record, project), relatedWorks: relatedWorks.map(work => publicCard(work, project)) });
}));
