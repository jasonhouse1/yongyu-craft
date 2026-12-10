/**
 * WO-HERO-SLOT-01 · B：首屏主視覺版位服務。
 *
 * 開關（皆預設關閉）：
 * - writesEnabled：DB 角色與權限證據完成前，所有寫入一律 503 HERO_WRITES_DISABLED（G1 r3）。
 * - publisher identity：可信個人身分與發布權限尚未存在，正式環境一律 503 HERO_PUBLISH_IDENTITY_UNAVAILABLE。
 * 發布／回退另需總監 Ed25519 核定（hero-approval.ts）。
 */
import type { KeyObject } from "node:crypto";
import { AssetSourceError, type AssetSource } from "./asset-source";
import { ApprovalErrorCode, verifyApproval, type ApprovalResult } from "./hero-approval";
import {
  HERO_SLOT_KEY,
  heroContentHash,
  validateHeroDraft,
  type HeroDraftInput,
  type HeroSlotIssue,
} from "./hero-slot.contract";
import { DuplicateAssetError, NonceConflictError, type AssetRec, type SiteMediaStore, type SiteMediaTx, type VersionRec } from "./store";

export class SiteMediaError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
  }
}

/** 可信的發布者身分（個人帳號＋權限）。目前系統沒有，正式環境注入 unavailable。 */
export interface PublisherIdentity {
  id: string;
  canPublishHero: boolean;
}
export type IdentityResolver = (req: unknown) => Promise<PublisherIdentity | null>;
export const identityUnavailable: IdentityResolver = async () => null;

export interface SiteMediaDeps {
  store: SiteMediaStore;
  assets: AssetSource;
  approvalKey: { key: KeyObject | null; error: string | null };
  writesEnabled: boolean;
  now?: () => Date;
}

const SLOT = HERO_SLOT_KEY;

export function createSiteMediaService(deps: SiteMediaDeps) {
  const now = deps.now ?? (() => new Date());

  const requireWrites = () => {
    if (!deps.writesEnabled) throw new SiteMediaError(503, "HERO_WRITES_DISABLED", "版位寫入尚未啟用（DB 角色與權限證據未完成）");
  };
  const requireLock = (actual: number, expected: unknown) => {
    if (typeof expected !== "number" || expected !== actual) {
      throw new SiteMediaError(409, "HERO_SLOT_VERSION_CONFLICT", "版位已被他人更新，請重新載入", { lockVersion: actual });
    }
  };
  const loadAsset = async (storageKey: string) => {
    try {
      return await deps.assets.load(storageKey);
    } catch (e) {
      if (e instanceof AssetSourceError) {
        const status = e.code === "HERO_ASSET_SOURCE_NOT_CONFIGURED" ? 503 : e.code === "HERO_ASSET_KEY_INVALID" ? 400 : 422;
        throw new SiteMediaError(status, e.code, e.message);
      }
      throw e;
    }
  };
  const contractIssues = (issues: HeroSlotIssue[]) => {
    if (issues.length) throw new SiteMediaError(400, "HERO_SLOT_INVALID", "版位內容未通過契約驗證", issues);
  };
  const hashOf = (v: Pick<VersionRec, "assetId" | "assetHash" | "contractVersion" | "alt" | "metadata">) =>
    heroContentHash({ slotKey: SLOT, kind: "image", assetId: v.assetId, assetHash: v.assetHash, contractVersion: v.contractVersion, alt: v.alt, metadata: v.metadata });

  /** 發布／回退前的共同重驗：素材檔重新抓取比對雜湊、來源核實、契約、內容雜湊。 */
  const recheck = async (tx: SiteMediaTx, v: VersionRec, fresh: { fileHash: string; width: number; height: number; hasAlpha: boolean }) => {
    const asset = await tx.getAsset(v.assetId);
    if (!asset) throw new SiteMediaError(422, "HERO_ASSET_MISSING", "素材不存在");
    if (fresh.fileHash !== asset.fileHash || asset.fileHash !== v.assetHash) {
      throw new SiteMediaError(422, "HERO_ASSET_CHANGED", "素材檔與登錄時不同，請重新登錄並對位");
    }
    if (asset.provenance !== "verified") throw new SiteMediaError(422, "HERO_ASSET_NOT_VERIFIED", "素材來源尚未核實");
    contractIssues(
      validateHeroDraft({ contractVersion: v.contractVersion, assetId: v.assetId, alt: v.alt, metadata: v.metadata }, asset),
    );
    const hash = hashOf(v);
    if (hash !== v.contentHash) throw new SiteMediaError(409, "HERO_VERSION_CORRUPT", "版本內容雜湊不符");
    return { asset, hash };
  };

  const approvalFailure = (r: Extract<ApprovalResult, { ok: false }>) => {
    const status = r.code === ApprovalErrorCode.NOT_CONFIGURED || r.code === ApprovalErrorCode.KEY_INVALID || r.code === ApprovalErrorCode.CLOCK_INVALID ? 503 : 403;
    return new SiteMediaError(status, r.code, r.message);
  };

  const requirePublisher = async (identity: PublisherIdentity | null) => {
    requireWrites();
    if (!identity) throw new SiteMediaError(503, "HERO_PUBLISH_IDENTITY_UNAVAILABLE", "尚無可信的個人發布身分，發布與回退停用");
    if (!identity.canPublishHero) throw new SiteMediaError(403, "HERO_PUBLISH_FORBIDDEN", "此身分沒有首頁主視覺發布權限");
    if (!deps.approvalKey.key) {
      throw new SiteMediaError(503, deps.approvalKey.error ?? ApprovalErrorCode.NOT_CONFIGURED, "核定公鑰未設定或無效，發布與回退停用");
    }
  };

  const consumeApproval = async (tx: SiteMediaTx, approval: unknown, expect: { action: "publish" | "rollback"; targetVersionId: string; contentHash: string }) => {
    const r = verifyApproval(approval, deps.approvalKey.key, { ...expect, slotKey: SLOT, now: now(), nonceUsed: false });
    if (!r.ok) throw approvalFailure(r);
    const a = r.approval;
    try {
      return await tx.insertApproval({
        nonce: a.nonce, action: a.action, slotKey: a.slotKey, targetVersionId: a.targetVersionId, contentHash: a.contentHash,
        approver: a.approver, decisionRef: a.decisionRef, issuedAt: new Date(a.issuedAt), expiresAt: new Date(a.expiresAt), signature: a.signature,
      });
    } catch (e) {
      if (e instanceof NonceConflictError) throw new SiteMediaError(403, ApprovalErrorCode.REPLAYED, "此核定已使用過");
      throw e;
    }
  };

  return {
    async registerAsset(actor: string, storageKey: unknown) {
      requireWrites();
      if (typeof storageKey !== "string") throw new SiteMediaError(400, "HERO_ASSET_KEY_INVALID", "素材檔名格式不正確");
      const facts = await loadAsset(storageKey);
      return deps.store.transaction(async (tx) => {
        let asset: AssetRec;
        try {
          asset = await tx.insertAsset({
            storageKey, fileHash: facts.fileHash, mimeType: facts.mimeType, byteSize: facts.byteSize,
            width: facts.width, height: facts.height, hasAlpha: facts.hasAlpha, createdBy: actor,
          });
        } catch (e) {
          if (e instanceof DuplicateAssetError) throw new SiteMediaError(409, "HERO_ASSET_ALREADY_REGISTERED", "此素材已登錄");
          throw e;
        }
        await tx.lockSlot(SLOT);
        await tx.insertAudit({ slotKey: SLOT, action: "asset_registered", actor, reason: asset.id });
        return asset;
      });
    },

    async setProvenance(actor: string, assetId: string, body: { status?: unknown; ref?: unknown }) {
      requireWrites();
      if ((body.status !== "verified" && body.status !== "rejected") || typeof body.ref !== "string" || !body.ref.trim() || body.ref.length > 500) {
        throw new SiteMediaError(400, "HERO_PROVENANCE_INVALID", "來源核實需提供狀態（verified／rejected）與證據引用");
      }
      const status = body.status;
      const ref = body.ref.trim();
      return deps.store.transaction(async (tx) => {
        const asset = await tx.getAsset(assetId);
        if (!asset) throw new SiteMediaError(404, "HERO_ASSET_MISSING", "素材不存在");
        await tx.setProvenance(assetId, { provenance: status, provenanceRef: ref, verifiedBy: actor, verifiedAt: now() });
        await tx.lockSlot(SLOT);
        await tx.insertAudit({ slotKey: SLOT, action: "provenance_set", actor, reason: `${assetId}:${status}:${ref}` });
      });
    },

    async saveDraft(actor: string, body: { lockVersion?: unknown; draft?: unknown }) {
      requireWrites();
      return deps.store.transaction(async (tx) => {
        const slot = await tx.lockSlot(SLOT);
        requireLock(slot.lockVersion, body.lockVersion);
        const draft = body.draft as HeroDraftInput | undefined;
        const assetId = draft && typeof draft === "object" && typeof draft.assetId === "string" ? draft.assetId : "";
        const asset = assetId ? await tx.getAsset(assetId) : null;
        if (!asset) throw new SiteMediaError(422, "HERO_ASSET_MISSING", "素材不存在，請先登錄");
        if (asset.provenance === "rejected") throw new SiteMediaError(422, "HERO_ASSET_REJECTED", "此素材來源已被否決");
        contractIssues(validateHeroDraft(draft, asset));
        const d = draft as HeroDraftInput;
        const base = { assetId: asset.id, assetHash: asset.fileHash, contractVersion: d.contractVersion, alt: d.alt, metadata: d.metadata };
        const version = await tx.insertVersion({
          ...base, slotKey: SLOT, revision: (await tx.maxRevision(SLOT)) + 1, kind: "image",
          contentHash: hashOf(base), status: "draft", createdBy: actor,
        });
        await tx.updateSlot(SLOT, { draftVersionId: version.id, lockVersion: slot.lockVersion + 1 });
        await tx.insertAudit({ slotKey: SLOT, action: "draft_saved", actor, fromVersionId: slot.draftVersionId, toVersionId: version.id });
        return { version, lockVersion: slot.lockVersion + 1 };
      });
    },

    async submit(actor: string, body: { lockVersion?: unknown; versionId?: unknown }) {
      requireWrites();
      return deps.store.transaction(async (tx) => {
        const slot = await tx.lockSlot(SLOT);
        requireLock(slot.lockVersion, body.lockVersion);
        const v = typeof body.versionId === "string" ? await tx.getVersion(body.versionId) : null;
        if (!v || v.slotKey !== SLOT || v.status !== "draft" || slot.draftVersionId !== v.id) {
          throw new SiteMediaError(422, "HERO_SUBMIT_TARGET_INVALID", "只能送審目前的草稿版本");
        }
        const asset = await tx.getAsset(v.assetId);
        if (!asset || asset.fileHash !== v.assetHash) throw new SiteMediaError(422, "HERO_ASSET_CHANGED", "素材與版本不符");
        if (asset.provenance !== "verified") throw new SiteMediaError(422, "HERO_ASSET_NOT_VERIFIED", "素材來源尚未核實");
        await tx.setVersionStatus(v.id, "submitted");
        await tx.updateSlot(SLOT, { draftVersionId: null, lockVersion: slot.lockVersion + 1 });
        await tx.insertAudit({ slotKey: SLOT, action: "submitted", actor, toVersionId: v.id });
        return { versionId: v.id, contentHash: v.contentHash, lockVersion: slot.lockVersion + 1 };
      });
    },

    async publish(identity: PublisherIdentity | null, body: { lockVersion?: unknown; approval?: unknown }) {
      await requirePublisher(identity);
      const target = (body.approval as { targetVersionId?: unknown } | undefined)?.targetVersionId;
      const pre = typeof target === "string" ? await deps.store.readVersionWithAsset(target) : null;
      if (!pre) throw new SiteMediaError(422, "HERO_PUBLISH_TARGET_INVALID", "核定指向的版本不存在");
      const fresh = await loadAsset(pre.asset.storageKey); // 交易外抓檔；交易內比對雜湊
      return deps.store.transaction(async (tx) => {
        const slot = await tx.lockSlot(SLOT);
        requireLock(slot.lockVersion, body.lockVersion);
        const v = await tx.getVersion(pre.version.id);
        if (!v || v.slotKey !== SLOT || v.status !== "submitted") throw new SiteMediaError(422, "HERO_PUBLISH_TARGET_INVALID", "只能發布已送審的版本");
        const { hash } = await recheck(tx, v, fresh);
        const approvalId = await consumeApproval(tx, body.approval, { action: "publish", targetVersionId: v.id, contentHash: hash });
        if (slot.publishedVersionId) await tx.setVersionStatus(slot.publishedVersionId, "superseded");
        await tx.setVersionStatus(v.id, "published");
        await tx.updateSlot(SLOT, { publishedVersionId: v.id, lockVersion: slot.lockVersion + 1 });
        await tx.insertAudit({ slotKey: SLOT, action: "published", actor: identity!.id, fromVersionId: slot.publishedVersionId, toVersionId: v.id, approvalId });
        return { versionId: v.id, lockVersion: slot.lockVersion + 1 };
      });
    },

    async rollback(identity: PublisherIdentity | null, body: { lockVersion?: unknown; sourceVersionId?: unknown; approval?: unknown }) {
      await requirePublisher(identity);
      const pre = typeof body.sourceVersionId === "string" ? await deps.store.readVersionWithAsset(body.sourceVersionId) : null;
      if (!pre) throw new SiteMediaError(422, "HERO_ROLLBACK_SOURCE_INVALID", "回退來源版本不存在");
      const fresh = await loadAsset(pre.asset.storageKey);
      return deps.store.transaction(async (tx) => {
        const slot = await tx.lockSlot(SLOT);
        requireLock(slot.lockVersion, body.lockVersion);
        const src = await tx.getVersion(pre.version.id);
        // 只看「曾發布」歷史；submitted 直接轉 superseded 的版本不能當回退來源（G1 r3 提醒）
        if (!src || src.slotKey !== SLOT || src.status !== "superseded" || !(await tx.wasEverPublished(SLOT, src.id))) {
          throw new SiteMediaError(422, "HERO_ROLLBACK_SOURCE_INVALID", "回退來源必須是曾經發布、目前已被取代的版本");
        }
        const { hash } = await recheck(tx, src, fresh);
        const approvalId = await consumeApproval(tx, body.approval, { action: "rollback", targetVersionId: src.id, contentHash: hash });
        const copy = await tx.insertVersion({
          slotKey: SLOT, revision: (await tx.maxRevision(SLOT)) + 1, kind: "image", assetId: src.assetId, assetHash: src.assetHash,
          contractVersion: src.contractVersion, alt: src.alt, metadata: src.metadata, contentHash: src.contentHash,
          status: "submitted", createdBy: identity!.id,
        });
        if (slot.publishedVersionId) await tx.setVersionStatus(slot.publishedVersionId, "superseded");
        await tx.setVersionStatus(copy.id, "published");
        await tx.updateSlot(SLOT, { publishedVersionId: copy.id, lockVersion: slot.lockVersion + 1 });
        await tx.insertAudit({
          slotKey: SLOT, action: "rolled_back", actor: identity!.id, fromVersionId: slot.publishedVersionId, toVersionId: copy.id,
          approvalId, reason: `source:${src.id}`,
        });
        return { versionId: copy.id, sourceVersionId: src.id, lockVersion: slot.lockVersion + 1 };
      });
    },

    readSlot: () => deps.store.readSlot(SLOT),

    async preview(versionId: string) {
      const r = await deps.store.readVersionWithAsset(versionId);
      if (!r || r.version.slotKey !== SLOT) throw new SiteMediaError(404, "HERO_VERSION_MISSING", "版本不存在");
      return r;
    },

    /** 公開讀取：失敗一律回 null，前台回退預設素材（R2）。 */
    async readPublic() {
      try {
        const r = await deps.store.readPublished(SLOT);
        if (!r) return null;
        return { src: `/media/${r.asset.storageKey}`, alt: r.version.alt, metadata: r.version.metadata, revision: r.version.revision };
      } catch {
        return null;
      }
    },
  };
}

export type SiteMediaService = ReturnType<typeof createSiteMediaService>;
