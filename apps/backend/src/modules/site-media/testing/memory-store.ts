/**
 * 測試替身：記憶體版 SiteMediaStore。
 * - 交易：全域互斥（模擬版位列鎖），開始時快照、拋錯時整體還原（模擬回滾）。
 * - nonce 唯一、storageKey 唯一、只追加稽核。
 * 與真 DB 的差別：不驗 SQL 觸發器、外鍵、隔離等級與 DB 角色權限（G2 須另以真 DB 證明）。
 */
import { randomUUID } from "node:crypto";
import {
  DuplicateAssetError,
  NonceConflictError,
  type ApprovalRec,
  type AssetRec,
  type AuditRec,
  type SiteMediaStore,
  type SiteMediaTx,
  type SlotRec,
  type VersionRec,
} from "../store";

interface State {
  assets: Map<string, AssetRec>;
  versions: Map<string, VersionRec>;
  slots: Map<string, SlotRec>;
  approvals: Map<string, ApprovalRec & { id: string }>;
  audit: (AuditRec & { at: Date })[];
}

const clone = (s: State): State => ({
  assets: new Map([...s.assets].map(([k, v]) => [k, { ...v }])),
  versions: new Map([...s.versions].map(([k, v]) => [k, structuredClone(v)])),
  slots: new Map([...s.slots].map(([k, v]) => [k, { ...v }])),
  approvals: new Map([...s.approvals].map(([k, v]) => [k, { ...v }])),
  audit: s.audit.map((a) => ({ ...a })),
});

export class MemoryStore implements SiteMediaStore {
  state: State = { assets: new Map(), versions: new Map(), slots: new Map(), approvals: new Map(), audit: [] };
  private queue: Promise<unknown> = Promise.resolve();
  /** 測試注入：在交易中某個點拋錯，以驗證回滾。 */
  failOn: keyof SiteMediaTx | null = null;

  async transaction<T>(fn: (tx: SiteMediaTx) => Promise<T>): Promise<T> {
    const run = async () => {
      const snapshot = clone(this.state);
      try {
        return await fn(this.tx());
      } catch (e) {
        this.state = snapshot;
        throw e;
      }
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => undefined);
    return next;
  }

  private tx(): SiteMediaTx {
    const s = () => this.state;
    const trip = (name: keyof SiteMediaTx) => {
      if (this.failOn === name) throw new Error(`injected failure at ${name}`);
    };
    return {
      lockSlot: async (slotKey) => {
        trip("lockSlot");
        let slot = s().slots.get(slotKey);
        if (!slot) {
          slot = { slotKey, draftVersionId: null, publishedVersionId: null, lockVersion: 0 };
          s().slots.set(slotKey, slot);
        }
        return { ...slot };
      },
      updateSlot: async (slotKey, patch) => {
        trip("updateSlot");
        const slot = s().slots.get(slotKey);
        if (!slot) throw new Error("slot missing");
        Object.assign(slot, patch);
      },
      getAsset: async (id) => {
        const a = s().assets.get(id);
        return a ? { ...a } : null;
      },
      insertAsset: async (a) => {
        trip("insertAsset");
        if ([...s().assets.values()].some((x) => x.storageKey === a.storageKey)) throw new DuplicateAssetError();
        const rec: AssetRec = { ...a, id: `asset_${randomUUID()}`, createdAt: new Date(), provenance: "unverified", provenanceRef: null, verifiedBy: null, verifiedAt: null };
        s().assets.set(rec.id, rec);
        return { ...rec };
      },
      setProvenance: async (id, p) => {
        trip("setProvenance");
        const a = s().assets.get(id);
        if (!a) throw new Error("asset missing");
        Object.assign(a, p);
      },
      getVersion: async (id) => {
        const v = s().versions.get(id);
        return v ? structuredClone(v) : null;
      },
      maxRevision: async (slotKey) =>
        Math.max(0, ...[...s().versions.values()].filter((v) => v.slotKey === slotKey).map((v) => v.revision)),
      insertVersion: async (v) => {
        trip("insertVersion");
        if (!["draft", "submitted"].includes(v.status)) throw new Error("new version must start as draft or submitted");
        if ([...s().versions.values()].some((x) => x.slotKey === v.slotKey && x.revision === v.revision)) throw new Error("revision conflict");
        const rec: VersionRec = { ...structuredClone(v), id: `ver_${randomUUID()}`, createdAt: new Date() };
        s().versions.set(rec.id, rec);
        return structuredClone(rec);
      },
      setVersionStatus: async (id, status) => {
        trip("setVersionStatus");
        const v = s().versions.get(id);
        if (!v) throw new Error("version missing");
        const ok =
          v.status === status ||
          (v.status === "draft" && status === "submitted") ||
          (v.status === "submitted" && (status === "published" || status === "superseded")) ||
          (v.status === "published" && status === "superseded");
        if (!ok) throw new Error(`illegal status transition ${v.status} -> ${status}`);
        v.status = status;
      },
      publishEvidence: async (slotKey, versionId) =>
        s().audit
          .filter((a) => a.slotKey === slotKey && (a.action === "published" || a.action === "rolled_back") && a.toVersionId === versionId)
          .map((a) => {
            const appr = [...s().approvals.values()].find((x) => x.id === a.approvalId);
            const { id: _id, ...rec } = appr ?? ({} as ApprovalRec & { id: string });
            return { action: a.action as "published" | "rolled_back", approval: appr ? { ...rec } : null };
          }),
      insertApproval: async (a) => {
        trip("insertApproval");
        if (s().approvals.has(a.nonce)) throw new NonceConflictError();
        const id = `appr_${randomUUID()}`;
        s().approvals.set(a.nonce, { ...a, id });
        return id;
      },
      insertAudit: async (a) => {
        trip("insertAudit");
        s().audit.push({ ...a, at: new Date() });
      },
    };
  }

  async readPublished(slotKey: string) {
    const slot = this.state.slots.get(slotKey);
    const version = slot?.publishedVersionId ? this.state.versions.get(slot.publishedVersionId) : undefined;
    const asset = version ? this.state.assets.get(version.assetId) : undefined;
    return version && asset ? { version: structuredClone(version), asset: { ...asset } } : null;
  }

  /** 測試用：模擬能寫資料表的人直接插入稽核（偽造歷史）。 */
  forgeAudit(a: AuditRec) {
    this.state.audit.push({ ...a, at: new Date() });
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
}
