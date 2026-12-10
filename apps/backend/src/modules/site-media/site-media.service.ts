/**
 * WO-HERO-SLOT-01 · B：首屏主視覺版位服務（G2-R1 修正版）。
 *
 * 開關（皆預設關閉）：
 * - readsEnabled：資料表建立並驗收前，公開讀取直接回 null（不查表）、後台讀取 503（G2 F07）。
 * - writesEnabled：DB 角色與權限證據完成前，所有寫入 503 HERO_WRITES_DISABLED（G1 r3）。
 * - 可信個人身分：來源核實、發布、回退都需要（G2 F08）；目前不存在 → 503。
 * 發布／回退另需總監 Ed25519 核定（hero-approval.ts）。
 *
 * 鎖定順序（G2 F02）：所有寫入流程一律「先鎖版位列，再讀／改素材與版本」。
 */
import type { KeyObject } from "node:crypto";
import { AssetSourceError, type AssetBytes, type AssetSource } from "./asset-source";
import { ApprovalErrorCode, verifyApproval, verifyStoredApprovalSignature, type ApprovalResult } from "./hero-approval";
import {
  HERO_SLOT_KEY,
  heroContentHash,
  validateHeroDraft,
  type HeroDraftInput,
  type HeroMetadata,
  type HeroSlotIssue,
} from "./hero-slot.contract";
import {
  DuplicateAssetError,
  NonceConflictError,
  type AssetRec,
  type SiteMediaStore,
  type SiteMediaTx,
  type VersionRec,
} from "./store";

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

/** 可信的個人身分（個人帳號＋權限）。目前系統沒有，正式環境注入 unavailable。共用 Admin Key 不是身分。 */
export interface TrustedIdentity {
  id: string;
  canPublishHero: boolean;
  canVerifyAsset: boolean;
}
export type IdentityResolver = (req: unknown) => Promise<TrustedIdentity | null>;
export const identityUnavailable: IdentityResolver = async () => null;

export interface SiteMediaDeps {
  store: SiteMediaStore;
  assets: AssetSource;
  approvalKey: { key: KeyObject | null; error: string | null };
  readsEnabled: boolean;
  writesEnabled: boolean;
  now?: () => Date;
  /** 去敏診斷：只收錯誤代碼／類別，不含連線字串或資料內容。 */
  log?: (event: string, detail: Record<string, string>) => void;
}

/** 公開 API 唯一允許輸出的欄位（G2 F04 最小投影）。 */
export interface PublicHero {
  src: string;
  alt: string;
  revision: number;
  metadata: HeroMetadata;
}

const SLOT = HERO_SLOT_KEY;

const pickMetadata = (m: HeroMetadata): HeroMetadata => ({
  cx: m.cx, cy: m.cy, span: m.span, aspect: m.aspect,
  stone: m.stone ? { x: m.stone.x, y: m.stone.y } : null,
  bbox: { left: m.bbox.left, top: m.bbox.top, right: m.bbox.right, bottom: m.bbox.bottom },
  effects: { sweep: m.effects.sweep, glint: m.effects.glint },
});

export function createSiteMediaService(deps: SiteMediaDeps) {
  const now = deps.now ?? (() => new Date());
  const log = deps.log ?? ((event, detail) => console.warn(`[site-media] ${event}`, detail));

  const requireReads = () => {
    if (!deps.readsEnabled) throw new SiteMediaError(503, "HERO_READS_DISABLED", "版位功能尚未啟用");
  };
  const requireWrites = () => {
    requireReads();
    if (!deps.writesEnabled) throw new SiteMediaError(503, "HERO_WRITES_DISABLED", "版位寫入尚未啟用（DB 角色與權限證據未完成）");
  };
  const requireIdentity = (identity: TrustedIdentity | null, perm: "canPublishHero" | "canVerifyAsset") => {
    if (!identity) throw new SiteMediaError(503, "HERO_IDENTITY_UNAVAILABLE", "尚無可信的個人身分，此操作停用");
    if (!identity[perm]) throw new SiteMediaError(403, "HERO_FORBIDDEN", "此身分沒有執行此操作的權限");
    return identity;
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

  /** 版本與素材的靜態一致性（不含抓檔）：同版位、素材已核實、雜湊一致、契約有效、內容雜湊可重算。 */
  const consistencyIssue = (v: VersionRec, asset: AssetRec | null): string | null => {
    if (v.slotKey !== SLOT || v.kind !== "image") return "HERO_VERSION_FOREIGN";
    if (!asset || asset.id !== v.assetId) return "HERO_ASSET_MISSING";
    if (asset.fileHash !== v.assetHash) return "HERO_ASSET_CHANGED";
    if (asset.provenance !== "verified") return "HERO_ASSET_NOT_VERIFIED";
    if (validateHeroDraft({ contractVersion: v.contractVersion, assetId: v.assetId, alt: v.alt, metadata: v.metadata }, asset).length) return "HERO_SLOT_INVALID";
    if (hashOf(v) !== v.contentHash) return "HERO_VERSION_CORRUPT";
    return null;
  };

  /** 發布／回退前的共同重驗：重新抓檔的事實須與登錄事實逐項相符（G2 F11）。 */
  const recheck = async (tx: SiteMediaTx, v: VersionRec, fresh: AssetBytes) => {
    const asset = await tx.getAsset(v.assetId);
    const issue = consistencyIssue(v, asset);
    if (issue) throw new SiteMediaError(issue === "HERO_VERSION_CORRUPT" ? 409 : 422, issue, "版本或素材未通過發布前重驗");
    const a = asset!;
    if (fresh.fileHash !== a.fileHash || fresh.byteSize !== a.byteSize || fresh.width !== a.width || fresh.height !== a.height || fresh.hasAlpha !== a.hasAlpha) {
      throw new SiteMediaError(422, "HERO_ASSET_CHANGED", "素材檔與登錄時不同，請重新登錄並對位");
    }
    return { asset: a, hash: v.contentHash };
  };

  const approvalFailure = (r: Extract<ApprovalResult, { ok: false }>) => {
    const status = r.code === ApprovalErrorCode.NOT_CONFIGURED || r.code === ApprovalErrorCode.KEY_INVALID || r.code === ApprovalErrorCode.CLOCK_INVALID ? 503 : 403;
    return new SiteMediaError(status, r.code, r.message);
  };

  const requirePublisher = (identity: TrustedIdentity | null) => {
    requireWrites();
    const id = requireIdentity(identity, "canPublishHero");
    if (!deps.approvalKey.key) {
      throw new SiteMediaError(503, deps.approvalKey.error ?? ApprovalErrorCode.NOT_CONFIGURED, "核定公鑰未設定或無效，發布與回退停用");
    }
    return id;
  };

  type Expect = { action: "publish" | "rollback"; targetVersionId: string; contentHash: string };
  /** 交易外的預驗（G2 F13）：格式、簽章、時效、目標先過，才做耗資源的抓檔。 */
  const precheckApproval = (approval: unknown, expect: Expect) => {
    const r = verifyApproval(approval, deps.approvalKey.key, { ...expect, slotKey: SLOT, now: now(), nonceUsed: false });
    if (!r.ok) throw approvalFailure(r);
  };
  /** 交易內最終驗證並消耗 nonce（唯一索引保證只能用一次）。 */
  const consumeApproval = async (tx: SiteMediaTx, approval: unknown, expect: Expect) => {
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

  /**
   * 「曾經發布」的可信證明（G2 F03）：至少一筆稽核，其核定簽章可用總監公鑰重驗，
   * 且核定的內容雜湊與此版本相同；發布核定須以此版本為目標。
   * 能寫資料表但沒有總監私鑰的人無法偽造。
   */
  const provablyPublished = async (tx: SiteMediaTx, v: VersionRec) => {
    const evidence = await tx.publishEvidence(SLOT, v.id);
    return evidence.some(({ action, approval: a }) =>
      !!a && a.slotKey === SLOT && a.contentHash === v.contentHash &&
      ((action === "published" && a.action === "publish" && a.targetVersionId === v.id) || (action === "rolled_back" && a.action === "rollback")) &&
      verifyStoredApprovalSignature(a, deps.approvalKey.key),
    );
  };

  return {
    async registerAsset(actor: string, storageKey: unknown) {
      requireWrites();
      if (typeof storageKey !== "string") throw new SiteMediaError(400, "HERO_ASSET_KEY_INVALID", "素材檔名格式不正確");
      const facts = await loadAsset(storageKey);
      return deps.store.transaction(async (tx) => {
        await tx.lockSlot(SLOT);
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
        await tx.insertAudit({ slotKey: SLOT, action: "asset_registered", actor, reason: asset.id });
        return asset;
      });
    },

    /** 來源核實／否決：需可信個人身分（G2 F08）。使用中的已發布素材不得直接否決（G2 F02）。 */
    async setProvenance(identity: TrustedIdentity | null, assetId: string, body: { status?: unknown; ref?: unknown }) {
      requireWrites();
      const who = requireIdentity(identity, "canVerifyAsset");
      if ((body.status !== "verified" && body.status !== "rejected") || typeof body.ref !== "string" || !body.ref.trim() || body.ref.length > 500) {
        throw new SiteMediaError(400, "HERO_PROVENANCE_INVALID", "來源核實需提供狀態（verified／rejected）與證據引用");
      }
      const status = body.status;
      const ref = body.ref.trim();
      return deps.store.transaction(async (tx) => {
        const slot = await tx.lockSlot(SLOT); // 先鎖版位，與發布同序
        const asset = await tx.getAsset(assetId);
        if (!asset) throw new SiteMediaError(404, "HERO_ASSET_MISSING", "素材不存在");
        if (status === "rejected" && slot.publishedVersionId) {
          const live = await tx.getVersion(slot.publishedVersionId);
          if (live?.assetId === assetId) {
            throw new SiteMediaError(409, "HERO_ASSET_IN_USE", "此素材正在首頁使用中；請先發布或回退到其他版本，再否決此素材");
          }
        }
        await tx.setProvenance(assetId, { provenance: status, provenanceRef: ref, verifiedBy: who.id, verifiedAt: now() });
        await tx.insertAudit({ slotKey: SLOT, action: "provenance_set", actor: who.id, reason: `${assetId}:${status}:${ref}` });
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
        const issue = consistencyIssue(v, await tx.getAsset(v.assetId));
        if (issue) throw new SiteMediaError(422, issue, "版本或素材未通過送審檢查");
        await tx.setVersionStatus(v.id, "submitted");
        await tx.updateSlot(SLOT, { draftVersionId: null, lockVersion: slot.lockVersion + 1 });
        await tx.insertAudit({ slotKey: SLOT, action: "submitted", actor, toVersionId: v.id });
        return { versionId: v.id, contentHash: v.contentHash, lockVersion: slot.lockVersion + 1 };
      });
    },

    async publish(identity: TrustedIdentity | null, body: { lockVersion?: unknown; approval?: unknown }) {
      const who = requirePublisher(identity);
      const target = (body.approval as { targetVersionId?: unknown } | undefined)?.targetVersionId;
      const pre = typeof target === "string" ? await deps.store.readVersionWithAsset(target) : null;
      if (!pre) throw new SiteMediaError(422, "HERO_PUBLISH_TARGET_INVALID", "核定指向的版本不存在");
      precheckApproval(body.approval, { action: "publish", targetVersionId: pre.version.id, contentHash: pre.version.contentHash });
      const fresh = await loadAsset(pre.asset.storageKey);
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
        await tx.insertAudit({ slotKey: SLOT, action: "published", actor: who.id, fromVersionId: slot.publishedVersionId, toVersionId: v.id, approvalId });
        return { versionId: v.id, lockVersion: slot.lockVersion + 1 };
      });
    },

    async rollback(identity: TrustedIdentity | null, body: { lockVersion?: unknown; sourceVersionId?: unknown; approval?: unknown }) {
      const who = requirePublisher(identity);
      const pre = typeof body.sourceVersionId === "string" ? await deps.store.readVersionWithAsset(body.sourceVersionId) : null;
      if (!pre) throw new SiteMediaError(422, "HERO_ROLLBACK_SOURCE_INVALID", "回退來源版本不存在");
      precheckApproval(body.approval, { action: "rollback", targetVersionId: pre.version.id, contentHash: pre.version.contentHash });
      const fresh = await loadAsset(pre.asset.storageKey);
      return deps.store.transaction(async (tx) => {
        const slot = await tx.lockSlot(SLOT);
        requireLock(slot.lockVersion, body.lockVersion);
        const src = await tx.getVersion(pre.version.id);
        if (!src || src.slotKey !== SLOT || src.status !== "superseded" || !(await provablyPublished(tx, src))) {
          throw new SiteMediaError(422, "HERO_ROLLBACK_SOURCE_INVALID", "回退來源必須是有總監核定證明曾經發布、目前已被取代的版本");
        }
        const { hash } = await recheck(tx, src, fresh);
        const approvalId = await consumeApproval(tx, body.approval, { action: "rollback", targetVersionId: src.id, contentHash: hash });
        const copy = await tx.insertVersion({
          slotKey: SLOT, revision: (await tx.maxRevision(SLOT)) + 1, kind: "image", assetId: src.assetId, assetHash: src.assetHash,
          contractVersion: src.contractVersion, alt: src.alt, metadata: src.metadata, contentHash: src.contentHash,
          status: "submitted", createdBy: who.id,
        });
        if (slot.publishedVersionId) await tx.setVersionStatus(slot.publishedVersionId, "superseded");
        await tx.setVersionStatus(copy.id, "published");
        await tx.updateSlot(SLOT, { publishedVersionId: copy.id, lockVersion: slot.lockVersion + 1 });
        await tx.insertAudit({
          slotKey: SLOT, action: "rolled_back", actor: who.id, fromVersionId: slot.publishedVersionId, toVersionId: copy.id,
          approvalId, reason: `source:${src.id}`,
        });
        return { versionId: copy.id, sourceVersionId: src.id, lockVersion: slot.lockVersion + 1 };
      });
    },

    async readSlot() {
      requireReads();
      return deps.store.readSlot(SLOT);
    },

    /** 受保護預覽：只回必要欄位（G2 F09）。 */
    async preview(versionId: string) {
      requireReads();
      const r = await deps.store.readVersionWithAsset(versionId);
      if (!r || r.version.slotKey !== SLOT) throw new SiteMediaError(404, "HERO_VERSION_MISSING", "版本不存在");
      const { version: v, asset: a } = r;
      return {
        version: { id: v.id, revision: v.revision, status: v.status, alt: v.alt, contractVersion: v.contractVersion, contentHash: v.contentHash, metadata: pickMetadata(v.metadata) },
        asset: { id: a.id, width: a.width, height: a.height, hasAlpha: a.hasAlpha, provenance: a.provenance },
        src: `/media/${a.storageKey}`,
      };
    },

    /**
     * 公開讀取（G2 F04／F07）：
     * - 未啟用：直接回 null，不查表。
     * - 讀到後重驗：版位、狀態 published、素材已核實、雜湊、契約、內容雜湊；任一不符回 null 並記錄去敏診斷。
     * - 只輸出最小欄位。
     */
    async readPublic(): Promise<PublicHero | null> {
      if (!deps.readsEnabled) return null;
      let r: Awaited<ReturnType<SiteMediaStore["readPublished"]>>;
      try {
        r = await deps.store.readPublished(SLOT);
      } catch (e) {
        log("public_read_failed", { kind: (e as { code?: string })?.code ?? (e as Error)?.name ?? "unknown" });
        return null;
      }
      if (!r) return null;
      const issue = r.version.status !== "published" ? "HERO_VERSION_NOT_PUBLISHED" : consistencyIssue(r.version, r.asset);
      if (issue) {
        log("public_read_rejected", { code: issue, versionId: r.version.id });
        return null;
      }
      return { src: `/media/${r.asset.storageKey}`, alt: r.version.alt, revision: r.version.revision, metadata: pickMetadata(r.version.metadata) };
    },
  };
}

export type SiteMediaService = ReturnType<typeof createSiteMediaService>;
