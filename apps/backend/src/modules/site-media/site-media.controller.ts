/**
 * WO-HERO-SLOT-01 · B：路由。
 * - 後台：Admin Key（沿用 adminAuthMiddleware）只代表「操作者」，稽核記為未驗證個人身分。
 * - 發布／回退：另需可信個人身分（目前不存在 → 503）＋總監核定。
 * - 讀取受 SITE_MEDIA_READS_ENABLED、寫入受 SITE_MEDIA_WRITES_ENABLED 控制，預設皆關閉；
 *   讀取關閉時不查任何新表（公開 204、後台 503）。
 * - 來源核實、發布、回退需可信個人身分（目前不存在 → 503）。
 * - 後台與公開回應一律 no-store（G2-R2 R2-04：G2 驗收期間；正式快取策略另行驗收），
 *   公開讀取失敗回 204 讓前台用預設素材。
 * - 緊急撤下：可信個人身分即可，不需替代素材與核定。
 * - A+ 私有素材（G2-R2 R2-C）：POST /uploads 收 WebP bytes（受保護、不經公開 /media/）；
 *   GET /assets/:id/content 需個人身分；公開 GET /hero.ring/image 只回守門通過的已發布素材。
 */
import { randomUUID } from "node:crypto";
import express, { Router, type NextFunction, type Request, type Response } from "express";
import type { Router as ExpressRouter } from "express";
import { adminAuthMiddleware } from "../../shared/middleware/admin-auth.middleware";
import { MAX_ASSET_BYTES } from "./asset-source";
import { fsPrivateMediaStore, privateAssetSource, sharpSanitizer } from "./private-media";
import { prismaSiteMediaStore } from "./prisma-store";
import {
  createSiteMediaService,
  identityUnavailable,
  SiteMediaError,
  type IdentityResolver,
  type SiteMediaService,
} from "./site-media.service";

export function buildSiteMediaRouters(svc: SiteMediaService, resolveIdentity: IdentityResolver = identityUnavailable) {
  const admin: ExpressRouter = Router();
  admin.use(adminAuthMiddleware);
  admin.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });
  // 共用 Admin Key 不是個人身分：這只是「請求關聯碼」，用來把同一請求的稽核串起來（G2 F14）
  const actor = (_req: Request) => `admin-key:request:${randomUUID()}`;
  const wrap = (fn: (req: Request, res: Response) => Promise<void>) => (req: Request, res: Response, next: NextFunction) =>
    fn(req, res).catch((e) => {
      if (e instanceof SiteMediaError) {
        res.status(e.status).json({ code: e.code, message: e.message, ...(e.details ? { details: e.details } : {}) });
        return;
      }
      next(e);
    });

  admin.post("/assets", wrap(async (req, res) => {
    const asset = await svc.registerAsset(actor(req), req.body?.storageKey);
    res.status(201).json({ asset: { id: asset.id, width: asset.width, height: asset.height, hasAlpha: asset.hasAlpha, fileHash: asset.fileHash, provenance: asset.provenance } });
  }));
  admin.post("/uploads", express.raw({ type: "image/webp", limit: MAX_ASSET_BYTES }), wrap(async (req, res) => {
    const body = Buffer.isBuffer(req.body) ? new Uint8Array(req.body) : null;
    const asset = await svc.uploadAsset(actor(req), body);
    res.status(201).json({ asset: { id: asset.id, width: asset.width, height: asset.height, hasAlpha: asset.hasAlpha, fileHash: asset.fileHash, provenance: asset.provenance } });
  }));
  admin.get("/assets/:id/content", wrap(async (req, res) => {
    const bytes = await svc.readAssetContent(await resolveIdentity(req), String(req.params.id));
    res.setHeader("Content-Type", "image/webp");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.end(Buffer.from(bytes));
  }));
  admin.post("/assets/:id/provenance", wrap(async (req, res) => {
    await svc.setProvenance(await resolveIdentity(req), String(req.params.id), req.body ?? {});
    res.json({ ok: true });
  }));
  admin.get("/slots/hero.ring", wrap(async (_req, res) => {
    res.json(await svc.readSlot());
  }));
  admin.get("/slots/hero.ring/preview", wrap(async (req, res) => {
    const id = typeof req.query.versionId === "string" ? req.query.versionId : "";
    res.json(await svc.preview(id));
  }));
  admin.put("/slots/hero.ring/draft", wrap(async (req, res) => {
    res.json(await svc.saveDraft(actor(req), req.body ?? {}));
  }));
  admin.post("/slots/hero.ring/submit", wrap(async (req, res) => {
    res.json(await svc.submit(actor(req), req.body ?? {}));
  }));
  admin.post("/slots/hero.ring/publish", wrap(async (req, res) => {
    res.json(await svc.publish(await resolveIdentity(req), req.body ?? {}));
  }));
  admin.post("/slots/hero.ring/rollback", wrap(async (req, res) => {
    res.json(await svc.rollback(await resolveIdentity(req), req.body ?? {}));
  }));
  admin.post("/slots/hero.ring/takedown", wrap(async (req, res) => {
    res.json(await svc.takedown(await resolveIdentity(req), req.body ?? {}));
  }));

  const pub: ExpressRouter = Router();
  pub.get("/hero.ring", async (_req, res) => {
    const r = await svc.readPublic();
    res.setHeader("Cache-Control", "no-store");
    if (!r) {
      res.status(204).end();
      return;
    }
    res.json(r);
  });
  pub.get("/hero.ring/image", async (req, res) => {
    const raw = typeof req.query.r === "string" && /^[1-9][0-9]{0,8}$/.test(req.query.r) ? Number(req.query.r) : null;
    const bytes = await svc.readPublicImage(raw);
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (!bytes) {
      res.status(404).end();
      return;
    }
    res.setHeader("Content-Type", "image/webp");
    res.end(Buffer.from(bytes));
  });

  return { admin, pub };
}

/** 正式環境組裝：讀寫預設關閉、身分不可用。 */
export function createDefaultSiteMediaRouters() {
  const dir = process.env.HERO_PRIVATE_MEDIA_DIR;
  const media = dir ? { store: fsPrivateMediaStore(dir), sanitize: sharpSanitizer() } : null;
  const svc = createSiteMediaService({
    store: prismaSiteMediaStore,
    // A+：Hero 素材只來自私有庫（R2 期間僅測試暫存目錄；不新增正式 Volume）
    assets: privateAssetSource(media?.store ?? null),
    media,
    // 核定公鑰來自資料庫公鑰表（owner 管理、支援輪換）；環境識別須與 site_media_settings 一致
    environment: /^[a-z][a-z0-9-]{1,31}$/.test(process.env.HERO_ENVIRONMENT ?? "") ? process.env.HERO_ENVIRONMENT! : null,
    readsEnabled: process.env.SITE_MEDIA_READS_ENABLED === "true",
    writesEnabled: process.env.SITE_MEDIA_WRITES_ENABLED === "true",
  });
  return buildSiteMediaRouters(svc, identityUnavailable);
}
