/**
 * WO-HERO-SLOT-01 · B：首屏主視覺版位服務（G2-R1 修正版）。
 *
 * 開關（皆預設關閉）：
 * - readsEnabled：資料表建立並驗收前，公開讀取直接回 null（不查表）、後台讀取 503（G2 F07）。
 * - writesEnabled：DB 角色與權限證據完成前，所有寫入 503 HERO_WRITES_DISABLED（G1 r3）。
 * - 可信個人身分：來源核實、發布、回退都需要（G2 F08）；目前不存在 → 503。
 * 發布／回退另需總監 Ed25519 核定（hero-approval.ts v2：綁定世代、環境、keyId）。
 *
 * 鎖定順序（G2 F02）：所有寫入流程一律「先鎖版位列，再讀／改素材與版本」。
 * 權限邊界（G2-R2 R2-01）：發布狀態、指標、世代、核定與發布類稽核只經 store 的
 * publish／rollback／takedown 入口（對應 SQL r4 SECURITY DEFINER 函式）寫入。
 */
import { AssetSourceError, type AssetBytes, type AssetSource } from "./asset-source";
import { MediaBusyError } from "./gate";
import type { PrivateMediaStore, Sanitizer } from "./private-media";
import {
  ApprovalErrorCode,
  buildKeyring,
  verifyApproval,
  verifyStoredApprovalSignature,
  type Approval,
  type ApprovalResult,
  type Keyring,
} from "./hero-approval";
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
  EntryRejectedError,
  NonceConflictError,
  type ApprovalRec,
  type AssetRec,
  type PublishEvidence,
  type SiteMediaStore,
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
  /** Hero 私有素材庫與解碼轉存（G2-R2 R2-C）。未設定 → 上傳與圖片端點 503／null。 */
  media?: { store: PrivateMediaStore; sanitize: Sanitizer } | null;
  /** 本伺服器所屬環境（核定須綁定同一環境）。未設定 → 發布／回退停用。 */
  environment: string | null;
  readsEnabled: boolean;
  writesEnabled: boolean;
  now?: () => Date;
  /** 去敏診斷：只收錯誤代碼／類別，不含連線字串或資料內容。 */
  log?: (event: string, detail: Record<string, string>) => void;
}

/** 公開 API 唯一允許輸出的欄位（G2 F04 最小投影）。 */
/** 公開圖片端點（守門後回傳私有素材 bytes）。 */
export const PUBLIC_HERO_IMAGE_PATH = "/api/site-media/hero.ring/image";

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
  const recheck = async (tx: { getAsset(id: string): Promise<AssetRec | null> }, v: VersionRec, fresh: AssetBytes) => {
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
  /** 資料庫入口的拒絕轉成 API 錯誤（DB 是最後一道防線，服務層檢查通過後仍可能被擋）。 */
  const entryFailure = (e: unknown): never => {
    if (e instanceof NonceConflictError) throw new SiteMediaError(403, ApprovalErrorCode.REPLAYED, "此核定已使用過");
    if (e instanceof EntryRejectedError) {
      if (e.kind === "conflict") throw new SiteMediaError(409, "HERO_SLOT_VERSION_CONFLICT", "版位已被他人更新，請重新載入");
      if (e.kind === "approval") throw new SiteMediaError(403, "HERO_APPROVAL_REJECTED", "資料庫拒絕此核定或操作者");
      throw new SiteMediaError(422, "HERO_ENTRY_STATE_INVALID", "目前狀態不允許此操作");
    }
    throw e;
  };

  const requirePublisher = (identity: TrustedIdentity | null) => {
    requireWrites();
    const id = requireIdentity(identity, "canPublishHero");
    if (!deps.environment) throw new SiteMediaError(503, "HERO_ENVIRONMENT_NOT_CONFIGURED", "未設定環境識別，發布與回退停用");
    return id;
  };
  const keyring = async (): Promise<Keyring> => buildKeyring(await deps.store.approvalKeys());
  /** 發布／回退用：沒有任何可用公鑰時明確停用（fail-closed）。 */
  const publishKeyring = async () => {
    const ring = await keyring();
    if (ring.size === 0) throw new SiteMediaError(503, ApprovalErrorCode.NOT_CONFIGURED, "沒有可用的核定公鑰，發布與回退停用");
    return ring;
  };

  type Expect = { action: "publish" | "rollback"; targetVersionId: string; contentHash: string; generation: number };
  const checkApproval = (ring: Keyring, approval: unknown, expect: Expect): Approval => {
    const r = verifyApproval(approval, ring, { ...expect, slotKey: SLOT, environment: deps.environment ?? "", now: now(), nonceUsed: false });
    if (!r.ok) throw approvalFailure(r);
    return r.approval;
  };
  const toRecord = (a: Approval): ApprovalRec => ({
    action: a.action, slotKey: a.slotKey, targetVersionId: a.targetVersionId, contentHash: a.contentHash,
    generation: a.generation, environment: a.environment, keyId: a.keyId, nonce: a.nonce,
    issuedAt: new Date(a.issuedAt), expiresAt: new Date(a.expiresAt), decisionRef: a.decisionRef, approver: a.approver, signature: a.signature,
  });

  /**
   * 發布事件是否「合法」（G2-R2 R2-02）：結構關係正確（發布核定以此版本為目標；回退核定以
   * 結構化來源為目標且事件記錄同一來源）、內容雜湊相同、環境相同、簽章以當時有效的公鑰可重驗。
   * 只看雜湊相同不夠：不同版本可能內容雜湊相同。
   */
  const legitimate = (ring: Keyring, v: VersionRec, ev: PublishEvidence) => {
    const a = ev.approval;
    const shapeOk =
      (ev.action === "published" && a.action === "publish" && a.targetVersionId === v.id && v.rollbackSourceVersionId === null) ||
      (ev.action === "rolled_back" && a.action === "rollback" && v.rollbackSourceVersionId !== null &&
        a.targetVersionId === v.rollbackSourceVersionId && ev.sourceVersionId === v.rollbackSourceVersionId);
    return shapeOk && a.slotKey === SLOT && a.contentHash === v.contentHash && a.environment === deps.environment &&
      verifyStoredApprovalSignature(a, ring);
  };

  const service = {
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

    /**
     * 受保護上傳（A+）：完整解碼→安全轉存→私有內容定址庫→登錄（unverified）。
     * 不經公開 /media/；同 bytes（轉存後）重複上傳回 409。
     */
    async uploadAsset(actor: string, bytes: unknown) {
      requireWrites();
      if (!deps.media) throw new SiteMediaError(503, "HERO_ASSET_SOURCE_NOT_CONFIGURED", "未設定私有素材庫");
      if (!(bytes instanceof Uint8Array) || bytes.length === 0) throw new SiteMediaError(400, "HERO_UPLOAD_EMPTY", "請上傳 WebP 檔案");
      let key: string;
      try {
        key = await deps.media.store.put(await deps.media.sanitize(bytes));
      } catch (e) {
        if (e instanceof MediaBusyError) throw new SiteMediaError(503, "HERO_MEDIA_BUSY", "素材處理忙碌中，請稍後再試");
        if (e instanceof AssetSourceError) throw new SiteMediaError(e.code === "HERO_ASSET_NOT_WEBP" ? 422 : 400, e.code, e.message);
        throw e;
      }
      return service.registerAsset(actor, key);
    },

    /** 授權預覽的素材內容：需個人身分（核實權限），回應由路由設 no-store。 */
    async readAssetContent(identity: TrustedIdentity | null, assetId: string) {
      requireReads();
      requireIdentity(identity, "canVerifyAsset");
      if (!deps.media) throw new SiteMediaError(503, "HERO_ASSET_SOURCE_NOT_CONFIGURED", "未設定私有素材庫");
      const r = await deps.store.transaction((tx) => tx.getAsset(assetId));
      if (!r) throw new SiteMediaError(404, "HERO_ASSET_MISSING", "素材不存在");
      const bytes = await deps.media.store.get(r.storageKey).catch(() => null);
      if (!bytes) throw new SiteMediaError(404, "HERO_ASSET_MISSING", "素材檔不存在或完整性檢查失敗");
      return bytes;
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
        // 新送審取代舊候選（G2-R2 R2-04）：舊送審版本失去發布資格
        const old = await tx.findSubmitted(SLOT);
        if (old) await tx.setVersionStatus(old.id, "superseded");
        await tx.setVersionStatus(v.id, "submitted");
        await tx.updateSlot(SLOT, { draftVersionId: null, lockVersion: slot.lockVersion + 1 });
        await tx.insertAudit({ slotKey: SLOT, action: "submitted", actor, fromVersionId: old?.id ?? null, toVersionId: v.id });
        return { versionId: v.id, contentHash: v.contentHash, lockVersion: slot.lockVersion + 1 };
      });
    },

    async publish(identity: TrustedIdentity | null, body: { lockVersion?: unknown; approval?: unknown }) {
      const who = requirePublisher(identity);
      const ring = await publishKeyring();
      const target = (body.approval as { targetVersionId?: unknown } | undefined)?.targetVersionId;
      const pre = typeof target === "string" ? await deps.store.readVersionWithAsset(target) : null;
      if (!pre) throw new SiteMediaError(422, "HERO_PUBLISH_TARGET_INVALID", "核定指向的版本不存在");
      const gen0 = (await deps.store.readSlot(SLOT)).slot?.publishGeneration ?? 0;
      // 交易外預驗（G2 F13）：格式、鑰匙、簽章、時效、目標、世代先過，才做耗資源的抓檔
      checkApproval(ring, body.approval, { action: "publish", targetVersionId: pre.version.id, contentHash: pre.version.contentHash, generation: gen0 });
      const fresh = await loadAsset(pre.asset.storageKey);
      return deps.store.transaction(async (tx) => {
        const slot = await tx.lockSlot(SLOT);
        requireLock(slot.lockVersion, body.lockVersion);
        const v = await tx.getVersion(pre.version.id);
        if (!v || v.slotKey !== SLOT || v.status !== "submitted") throw new SiteMediaError(422, "HERO_PUBLISH_TARGET_INVALID", "只能發布目前的送審候選版本");
        const { hash } = await recheck(tx, v, fresh);
        const a = checkApproval(ring, body.approval, { action: "publish", targetVersionId: v.id, contentHash: hash, generation: slot.publishGeneration });
        const r = await tx.publish({
          slotKey: SLOT, versionId: v.id, expectedLock: slot.lockVersion, expectedGeneration: slot.publishGeneration, approval: toRecord(a), actor: who.id,
        }).catch(entryFailure);
        return { versionId: v.id, ...r };
      });
    },

    async rollback(identity: TrustedIdentity | null, body: { lockVersion?: unknown; sourceVersionId?: unknown; approval?: unknown }) {
      const who = requirePublisher(identity);
      const ring = await publishKeyring();
      const pre = typeof body.sourceVersionId === "string" ? await deps.store.readVersionWithAsset(body.sourceVersionId) : null;
      if (!pre) throw new SiteMediaError(422, "HERO_ROLLBACK_SOURCE_INVALID", "回退來源版本不存在");
      const gen0 = (await deps.store.readSlot(SLOT)).slot?.publishGeneration ?? 0;
      checkApproval(ring, body.approval, { action: "rollback", targetVersionId: pre.version.id, contentHash: pre.version.contentHash, generation: gen0 });
      const fresh = await loadAsset(pre.asset.storageKey);
      return deps.store.transaction(async (tx) => {
        const slot = await tx.lockSlot(SLOT);
        requireLock(slot.lockVersion, body.lockVersion);
        const src = await tx.getVersion(pre.version.id);
        const evidence = src ? await tx.publishEvidence(SLOT, src.id) : [];
        if (!src || src.slotKey !== SLOT || src.status !== "superseded" || !evidence.some((ev) => legitimate(ring, src, ev))) {
          throw new SiteMediaError(422, "HERO_ROLLBACK_SOURCE_INVALID", "回退來源必須是有總監核定證明曾經發布、目前已被取代的版本");
        }
        const { hash } = await recheck(tx, src, fresh);
        const a = checkApproval(ring, body.approval, { action: "rollback", targetVersionId: src.id, contentHash: hash, generation: slot.publishGeneration });
        const r = await tx.rollback({
          slotKey: SLOT, sourceVersionId: src.id, expectedLock: slot.lockVersion, expectedGeneration: slot.publishGeneration, approval: toRecord(a), actor: who.id,
        }).catch(entryFailure);
        return { sourceVersionId: src.id, ...r };
      });
    },

    /**
     * 緊急撤下（G2-R2 R2-04）：授權的個人身分原子性清空發布指標並記稽核；
     * 不需替代素材、不需總監核定（撤下只會讓前台回到預設圖）。
     * 已傳到訪客裝置的圖片無法遠端收回；公開端點為 no-store。
     */
    async takedown(identity: TrustedIdentity | null, body: { lockVersion?: unknown; reason?: unknown }) {
      requireWrites();
      const who = requireIdentity(identity, "canPublishHero");
      if (typeof body.reason !== "string" || !body.reason.trim() || body.reason.length > 500) {
        throw new SiteMediaError(400, "HERO_TAKEDOWN_REASON_REQUIRED", "撤下需填寫原因（500 字內）");
      }
      const reason = body.reason.trim();
      return deps.store.transaction(async (tx) => {
        const slot = await tx.lockSlot(SLOT);
        requireLock(slot.lockVersion, body.lockVersion);
        if (!slot.publishedVersionId) throw new SiteMediaError(422, "HERO_NOTHING_PUBLISHED", "目前沒有已發布的版本");
        return tx.takedown({ slotKey: SLOT, expectedLock: slot.lockVersion, actor: who.id, reason }).catch(entryFailure);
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
        // G2 F09：不暴露公開 /media/ 路徑；預覽走受保護端點（R2-C 私有素材庫）
        src: `/api/admin/site-media/assets/${encodeURIComponent(a.id)}/content`,
      };
    },

    /**
     * 公開讀取（G2 F04／F07、G2-R2 R2-02／R2-05）：
     * - 未啟用：直接回 null，不查表。
     * - 單一快照讀取；重驗版位、狀態、素材核實、雜湊、契約、內容雜湊，
     *   以及發布事件的結構與核定簽章（公鑰表）。任一不符回 null（前台用預設圖）並記去敏診斷。
     * - 例外處理涵蓋查詢、驗證與投影全段。只輸出最小欄位。
     */
    async readPublic(): Promise<PublicHero | null> {
      if (!deps.readsEnabled) return null;
      try {
        const r = await deps.store.readPublished(SLOT);
        if (!r) return null;
        let issue = r.version.status !== "published" ? "HERO_VERSION_NOT_PUBLISHED" : consistencyIssue(r.version, r.asset);
        if (!issue) {
          const ring = await keyring();
          if (!r.event || !legitimate(ring, r.version, r.event)) issue = "HERO_PUBLISH_UNPROVEN";
        }
        if (issue) {
          log("public_read_rejected", { code: issue, versionId: r.version.id });
          return null;
        }
        return { src: `${PUBLIC_HERO_IMAGE_PATH}?r=${r.version.revision}`, alt: r.version.alt, revision: r.version.revision, metadata: pickMetadata(r.version.metadata) };
      } catch (e) {
        log("public_read_failed", { kind: (e as { code?: string })?.code ?? (e as Error)?.name ?? "unknown" });
        return null;
      }
    },

    /**
     * 公開圖片（A+ 公開端點）：只回「已發布＋已核實＋發布事件可證明＋bytes 雜湊與登錄相符」的素材；
     * 任一不符回 null（前台用預設圖）。私有庫中其他素材（未核實、草稿）一律不可經此取得。
     * G2-R3 PG-08：必須指定 revision（公開 DTO 的 src 會帶 ?r=），與當下已發布版本不符即回 null，
     * 避免 metadata 與圖片分屬不同發布世代而錯配對位參數。
     */
    async readPublicImage(revision: number | null): Promise<Uint8Array | null> {
      if (!deps.readsEnabled || !deps.media) return null;
      if (revision === null || !Number.isSafeInteger(revision) || revision < 1) return null;
      try {
        const r = await deps.store.readPublished(SLOT);
        if (!r || r.version.status !== "published" || r.version.revision !== revision || consistencyIssue(r.version, r.asset)) return null;
        if (!r.event || !legitimate(await keyring(), r.version, r.event)) return null;
        const bytes = await deps.media.store.get(r.asset.storageKey);
        if (!bytes || bytes.length !== r.asset.byteSize || `${r.asset.fileHash}.webp` !== r.asset.storageKey) return null;
        return bytes;
      } catch (e) {
        log("public_image_failed", { kind: (e as { code?: string })?.code ?? (e as Error)?.name ?? "unknown" });
        return null;
      }
    },
  };
  return service;
}

export type SiteMediaService = ReturnType<typeof createSiteMediaService>;
