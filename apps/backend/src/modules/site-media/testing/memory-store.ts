/**
 * 測試替身：記憶體版 SiteMediaStore（鏡像 SQL r4 發布入口的檢查）。
 * - 交易：全域互斥（模擬版位列鎖），開始時快照、拋錯時整體還原（模擬回滾）。
 * - nonce 唯一、storageKey／fileHash 唯一、只追加稽核、同版位唯一 submitted／published。
 * - publish／rollback／takedown 的檢查順序與 r4 的 site_media_* 函式一致。
 * 與真 DB 的差別：不驗 SQL 權限、觸發器與隔離等級（由 r4-check.mjs 與 CI 真 DB 驗）。
 */
import { randomUUID } from "node:crypto";
import type { ApprovalKeyRow } from "../hero-approval";
import {
  DuplicateAssetError,
  EntryRejectedError,
  NonceConflictError,
  type ApprovalRec,
  type AssetRec,
  type AuditRec,
  type PublishEvidence,
  type PublishEventAction,
  type SiteMediaStore,
  type SiteMediaTx,
  type SlotRec,
  type VersionRec,
} from "../store";

type AuditRow = Omit<AuditRec, "action"> & {
  action: AuditRec["action"] | PublishEventAction;
  approvalId?: string | null;
  sourceVersionId?: string | null;
  at: Date;
};
type ApprovalRow = ApprovalRec & { id: string; consumedAt: Date };

interface State {
  environment: string | null;
  keys: ApprovalKeyRow[];
  assets: Map<string, AssetRec>;
  versions: Map<string, VersionRec>;
  slots: Map<string, SlotRec>;
  approvals: Map<string, ApprovalRow>;
  audit: AuditRow[];
}

const clone = (s: State): State => ({
  environment: s.environment,
  keys: s.keys.map((k) => ({ ...k })),
  assets: new Map([...s.assets].map(([k, v]) => [k, { ...v }])),
  versions: new Map([...s.versions].map(([k, v]) => [k, structuredClone(v)])),
  slots: new Map([...s.slots].map(([k, v]) => [k, { ...v }])),
  approvals: new Map([...s.approvals].map(([k, v]) => [k, { ...v }])),
  audit: s.audit.map((a) => ({ ...a })),
});

const DAY7 = 7 * 24 * 3600e3;
const SKEW = 5 * 60e3;

export class MemoryStore implements SiteMediaStore {
  state: State = { environment: null, keys: [], assets: new Map(), versions: new Map(), slots: new Map(), approvals: new Map(), audit: [] };
  private queue: Promise<unknown> = Promise.resolve();
  /** 測試注入：在交易中某個點拋錯，以驗證回滾。 */
  failOn: keyof SiteMediaTx | null = null;
  /** 入口使用的「資料庫時間」。 */
  clock: () => Date = () => new Date();

  async transaction<T>(fn: (tx: SiteMediaTx) => Promise<T>): Promise<T> {
    const run = async () => {
      const snapshot = clone(this.state);
      try {
        const r = await fn(this.tx());
        this.checkInvariants();
        return r;
      } catch (e) {
        this.state = snapshot;
        throw e;
      }
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => undefined);
    return next;
  }

  /** r4 提交時不變量的鏡像。 */
  private checkInvariants() {
    const s = this.state;
    for (const slot of s.slots.values()) {
      const vs = [...s.versions.values()].filter((v) => v.slotKey === slot.slotKey);
      const pub = vs.filter((v) => v.status === "published");
      if (vs.filter((v) => v.status === "submitted").length > 1) throw new Error("invariant: more than one submitted");
      if (slot.publishedVersionId === null ? pub.length !== 0 : pub.length !== 1 || pub[0].id !== slot.publishedVersionId) {
        throw new Error("invariant: published pointer inconsistent");
      }
      if (slot.draftVersionId && s.versions.get(slot.draftVersionId)?.status !== "draft") throw new Error("invariant: draft pointer");
      if (pub[0]) {
        const a = s.assets.get(pub[0].assetId);
        if (a?.provenance !== "verified" || a.fileHash !== pub[0].assetHash) throw new Error("invariant: published asset");
      }
    }
  }

  private evidence(slotKey: string, versionId: string): PublishEvidence[] {
    return this.state.audit
      .filter((a) => a.slotKey === slotKey && (a.action === "published" || a.action === "rolled_back") && a.toVersionId === versionId)
      .flatMap((a) => {
        const row = [...this.state.approvals.values()].find((x) => x.id === a.approvalId);
        if (!row) return [];
        const { id: _id, consumedAt: _c, ...approval } = row;
        return [{ action: a.action as "published" | "rolled_back", sourceVersionId: a.sourceVersionId ?? null, approval }];
      });
  }

  /** 鏡像 site_media_check_approval。 */
  private checkApproval(p: ApprovalRec, action: string, slotKey: string, target: string, contentHash: string, generation: number) {
    const env = this.state.environment;
    if (!env) throw new EntryRejectedError("approval", "environment not configured");
    if (p.action !== action || p.slotKey !== slotKey || p.targetVersionId !== target || p.contentHash !== contentHash
        || p.generation !== generation || p.environment !== env) {
      throw new EntryRejectedError("approval", "approval does not match target/content/generation/environment");
    }
    const now = this.clock().getTime();
    const k = this.state.keys.find((x) => x.keyId === p.keyId);
    if (!k || k.revokedAt || k.activatedAt.getTime() > now || (k.retiredAt && k.retiredAt.getTime() <= now)) {
      throw new EntryRejectedError("approval", "approval key unknown, revoked or retired");
    }
    const issued = p.issuedAt.getTime();
    const expires = p.expiresAt.getTime();
    if (!(expires > issued && expires - issued <= DAY7 && now < expires && now + SKEW >= issued && issued >= k.activatedAt.getTime())) {
      throw new EntryRejectedError("approval", "approval expired or time invalid");
    }
  }

  private insertApproval(p: ApprovalRec): string {
    if (this.state.approvals.has(p.nonce)) throw new NonceConflictError();
    const id = `appr_${randomUUID()}`;
    this.state.approvals.set(p.nonce, { ...p, id, consumedAt: this.clock() });
    return id;
  }

  private lockedSlot(slotKey: string, expectedLock: number, expectedGeneration?: number) {
    const slot = this.state.slots.get(slotKey);
    if (!slot || slot.lockVersion !== expectedLock || (expectedGeneration !== undefined && slot.publishGeneration !== expectedGeneration)) {
      throw new EntryRejectedError("conflict", "slot changed");
    }
    return slot;
  }

  private tx(): SiteMediaTx {
    const s = () => this.state;
    const trip = (name: keyof SiteMediaTx) => {
      if (this.failOn === name) throw new Error(`injected failure at ${name}`);
    };
    const supersede = (id: string | null) => {
      if (id) s().versions.get(id)!.status = "superseded";
    };
    return {
      lockSlot: async (slotKey) => {
        trip("lockSlot");
        let slot = s().slots.get(slotKey);
        if (!slot) {
          slot = { slotKey, draftVersionId: null, publishedVersionId: null, publishGeneration: 0, lockVersion: 0 };
          s().slots.set(slotKey, slot);
        }
        return { ...slot };
      },
      updateSlot: async (slotKey, patch) => {
        trip("updateSlot");
        const slot = s().slots.get(slotKey);
        if (!slot) throw new Error("slot missing");
        const allowed = ["draftVersionId", "lockVersion"];
        if (Object.keys(patch).some((k) => !allowed.includes(k))) throw new Error("permission denied for column");
        if (patch.lockVersion !== undefined && patch.lockVersion < slot.lockVersion) throw new Error("lockVersion only moves forward");
        Object.assign(slot, patch);
      },
      getAsset: async (id) => {
        const a = s().assets.get(id);
        return a ? { ...a } : null;
      },
      insertAsset: async (a) => {
        trip("insertAsset");
        if ([...s().assets.values()].some((x) => x.storageKey === a.storageKey || x.fileHash === a.fileHash)) throw new DuplicateAssetError();
        const rec: AssetRec = { ...a, id: `asset_${randomUUID()}`, createdAt: new Date(), provenance: "unverified", provenanceRef: null, verifiedBy: null, verifiedAt: null };
        s().assets.set(rec.id, rec);
        return { ...rec };
      },
      setProvenance: async (id, p) => {
        trip("setProvenance");
        const a = s().assets.get(id);
        if (!a) throw new Error("asset missing");
        if ([...s().versions.values()].some((v) => v.assetId === id && v.status === "published")) {
          throw new Error(`asset ${id} is used by a published version`);
        }
        Object.assign(a, p);
      },
      getVersion: async (id) => {
        const v = s().versions.get(id);
        return v ? structuredClone(v) : null;
      },
      findSubmitted: async (slotKey) => {
        const v = [...s().versions.values()].find((x) => x.slotKey === slotKey && x.status === "submitted");
        return v ? structuredClone(v) : null;
      },
      maxRevision: async (slotKey) =>
        Math.max(0, ...[...s().versions.values()].filter((v) => v.slotKey === slotKey).map((v) => v.revision)),
      insertVersion: async (v) => {
        trip("insertVersion");
        if (!["draft", "submitted"].includes(v.status)) throw new Error("new version must start as draft or submitted");
        if ([...s().versions.values()].some((x) => x.slotKey === v.slotKey && x.revision === v.revision)) throw new Error("revision conflict");
        if (v.status === "submitted" && [...s().versions.values()].some((x) => x.slotKey === v.slotKey && x.status === "submitted")) {
          throw new Error("duplicate submitted");
        }
        const rec: VersionRec = { ...structuredClone(v), rollbackSourceVersionId: null, id: `ver_${randomUUID()}`, createdAt: new Date() };
        s().versions.set(rec.id, rec);
        return structuredClone(rec);
      },
      setVersionStatus: async (id, status) => {
        trip("setVersionStatus");
        const v = s().versions.get(id);
        if (!v) throw new Error("version missing");
        const ok = v.status === status || (v.status === "draft" && status === "submitted") || (v.status === "submitted" && status === "superseded");
        if (!ok) throw new Error(`illegal status transition ${v.status} -> ${status}`);
        if (status === "submitted" && [...s().versions.values()].some((x) => x.id !== id && x.slotKey === v.slotKey && x.status === "submitted")) {
          throw new Error("duplicate submitted");
        }
        v.status = status;
      },
      publishEvidence: async (slotKey, versionId) => this.evidence(slotKey, versionId),
      insertAudit: async (a) => {
        trip("insertAudit");
        if (!["asset_registered", "provenance_set", "draft_saved", "submitted"].includes(a.action)) {
          throw new Error(`audit action ${a.action} only via publish entry points`);
        }
        s().audit.push({ ...a, at: new Date() });
      },

      publish: async (p) => {
        trip("publish");
        const slot = this.lockedSlot(p.slotKey, p.expectedLock, p.expectedGeneration);
        const v = s().versions.get(p.versionId);
        if (!v || v.slotKey !== p.slotKey || v.status !== "submitted") throw new EntryRejectedError("state", "version is not the submitted candidate");
        const a = s().assets.get(v.assetId);
        if (a?.provenance !== "verified" || a.fileHash !== v.assetHash) throw new EntryRejectedError("state", "asset not verified or hash mismatch");
        this.checkApproval(p.approval, "publish", p.slotKey, v.id, v.contentHash, slot.publishGeneration);
        const approvalId = this.insertApproval(p.approval);
        const from = slot.publishedVersionId;
        supersede(from);
        v.status = "published";
        Object.assign(slot, { publishedVersionId: v.id, publishGeneration: slot.publishGeneration + 1, lockVersion: slot.lockVersion + 1 });
        s().audit.push({ slotKey: p.slotKey, action: "published", actor: p.actor, fromVersionId: from, toVersionId: v.id, approvalId, at: new Date() });
        return { lockVersion: slot.lockVersion, publishGeneration: slot.publishGeneration };
      },

      rollback: async (p) => {
        trip("rollback");
        const slot = this.lockedSlot(p.slotKey, p.expectedLock, p.expectedGeneration);
        const src = s().versions.get(p.sourceVersionId);
        if (!src || src.slotKey !== p.slotKey || src.status !== "superseded" || src.id === slot.publishedVersionId) {
          throw new EntryRejectedError("state", "rollback source must be a superseded version");
        }
        const legit = this.evidence(p.slotKey, src.id).some(({ action, sourceVersionId, approval: ap }) =>
          ap.contentHash === src.contentHash &&
          ((action === "published" && ap.action === "publish" && ap.targetVersionId === src.id) ||
           (action === "rolled_back" && ap.action === "rollback" && ap.targetVersionId === src.rollbackSourceVersionId && sourceVersionId === src.rollbackSourceVersionId)));
        if (!legit) throw new EntryRejectedError("state", "rollback source was never legitimately published");
        const a = s().assets.get(src.assetId);
        if (a?.provenance !== "verified" || a.fileHash !== src.assetHash) throw new EntryRejectedError("state", "asset not verified or hash mismatch");
        this.checkApproval(p.approval, "rollback", p.slotKey, src.id, src.contentHash, slot.publishGeneration);
        const approvalId = this.insertApproval(p.approval);
        const revision = Math.max(0, ...[...s().versions.values()].filter((v) => v.slotKey === p.slotKey).map((v) => v.revision)) + 1;
        const from = slot.publishedVersionId;
        supersede(from);
        const copy: VersionRec = { ...structuredClone(src), id: `ver_${randomUUID()}`, revision, status: "published", rollbackSourceVersionId: src.id, createdBy: p.actor, createdAt: new Date() };
        s().versions.set(copy.id, copy);
        Object.assign(slot, { publishedVersionId: copy.id, publishGeneration: slot.publishGeneration + 1, lockVersion: slot.lockVersion + 1 });
        s().audit.push({ slotKey: p.slotKey, action: "rolled_back", actor: p.actor, fromVersionId: from, toVersionId: copy.id, sourceVersionId: src.id, approvalId, at: new Date() });
        return { versionId: copy.id, lockVersion: slot.lockVersion, publishGeneration: slot.publishGeneration };
      },

      takedown: async (p) => {
        trip("takedown");
        const slot = this.lockedSlot(p.slotKey, p.expectedLock);
        if (!slot.publishedVersionId) throw new EntryRejectedError("state", "nothing published");
        if (!p.actor.startsWith("user:") || !p.reason || p.reason.length > 500) {
          throw new EntryRejectedError("approval", "takedown requires a personal actor and a reason");
        }
        const from = slot.publishedVersionId;
        supersede(from);
        Object.assign(slot, { publishedVersionId: null, publishGeneration: slot.publishGeneration + 1, lockVersion: slot.lockVersion + 1 });
        s().audit.push({ slotKey: p.slotKey, action: "taken_down", actor: p.actor, fromVersionId: from, reason: p.reason, at: new Date() });
        return { lockVersion: slot.lockVersion, publishGeneration: slot.publishGeneration };
      },
    };
  }

  async readPublished(slotKey: string) {
    const slot = this.state.slots.get(slotKey);
    const version = slot?.publishedVersionId ? this.state.versions.get(slot.publishedVersionId) : undefined;
    const asset = version ? this.state.assets.get(version.assetId) : undefined;
    if (!version || !asset) return null;
    const event = this.evidence(slotKey, version.id)[0] ?? null;
    return { version: structuredClone(version), asset: { ...asset }, event: event ? structuredClone(event) : null };
  }

  /**
   * 測試用：模擬「繞過資料庫權限」直接竄改資料（例如被攻破的 owner 連線）。
   * 用來證明服務層仍以簽章重驗擋下。
   */
  forgeAudit(a: Omit<AuditRow, "at">) {
    this.state.audit.push({ ...a, at: new Date() });
  }
  forgeApproval(a: ApprovalRec): string {
    const id = `appr_${randomUUID()}`;
    this.state.approvals.set(a.nonce, { ...a, id, consumedAt: new Date() });
    return id;
  }

  async readSlot(slotKey: string) {
    const slot = this.state.slots.get(slotKey) ?? null;
    const get = (id: string | null | undefined) => (id ? structuredClone(this.state.versions.get(id) ?? null) : null);
    return { slot: slot ? { ...slot } : null, draft: get(slot?.draftVersionId), published: get(slot?.publishedVersionId) };
  }

  async readVersionWithAsset(versionId: string) {
    const version = this.state.versions.get(versionId);
    const asset = version ? this.state.assets.get(version.assetId) : undefined;
    return version && asset ? { version: structuredClone(version), asset: { ...asset } } : null;
  }

  async approvalKeys() {
    return this.state.keys.map((k) => ({ ...k }));
  }
}
