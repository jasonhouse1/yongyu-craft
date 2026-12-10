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
 */
import { randomUUID } from "node:crypto";
import { Router, type NextFunction, type Request, type Response } from "express";
import type { Router as ExpressRouter } from "express";
import { adminAuthMiddleware } from "../../shared/middleware/admin-auth.middleware";
import { httpAssetSource } from "./asset-source";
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

  return { admin, pub };
}

/** 正式環境組裝：讀寫預設關閉、身分不可用。 */
export function createDefaultSiteMediaRouters() {
  const svc = createSiteMediaService({
    store: prismaSiteMediaStore,
    assets: httpAssetSource(process.env.MEDIA_ORIGIN),
    // 核定公鑰來自資料庫公鑰表（owner 管理、支援輪換）；環境識別須與 site_media_settings 一致
    environment: /^[a-z][a-z0-9-]{1,31}$/.test(process.env.HERO_ENVIRONMENT ?? "") ? process.env.HERO_ENVIRONMENT! : null,
    readsEnabled: process.env.SITE_MEDIA_READS_ENABLED === "true",
    writesEnabled: process.env.SITE_MEDIA_WRITES_ENABLED === "true",
  });
  return buildSiteMediaRouters(svc, identityUnavailable);
}
