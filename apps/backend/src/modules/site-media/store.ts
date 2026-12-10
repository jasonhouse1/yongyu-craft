/**
 * WO-HERO-SLOT-01 · B：版位資料存取介面。
 * 服務層只依賴此介面；正式環境用 Prisma 實作，單元測試用記憶體替身（testing/memory-store.ts）。
 * 所有寫入都在 `transaction` 內完成：任一步拋錯，整筆回滾。
 */
import type { HeroMetadata } from "./hero-slot.contract";

export type Provenance = "unverified" | "verified" | "rejected";
export type VersionStatus = "draft" | "submitted" | "published" | "superseded";
export type AuditAction = "asset_registered" | "provenance_set" | "draft_saved" | "submitted" | "published" | "rolled_back";

export interface AssetRec {
  id: string;
  storageKey: string;
  fileHash: string;
  mimeType: string;
  byteSize: number;
  width: number;
  height: number;
  hasAlpha: boolean;
  provenance: Provenance;
  provenanceRef: string | null;
  verifiedBy: string | null;
  verifiedAt: Date | null;
  createdBy: string;
  createdAt: Date;
}

export interface VersionRec {
  id: string;
  slotKey: string;
  revision: number;
  kind: "image";
  assetId: string;
  assetHash: string;
  contractVersion: string;
  alt: string;
  metadata: HeroMetadata;
  contentHash: string;
  status: VersionStatus;
  createdBy: string;
  createdAt: Date;
}

export interface SlotRec {
  slotKey: string;
  draftVersionId: string | null;
  publishedVersionId: string | null;
  lockVersion: number;
}

export interface ApprovalRec {
  nonce: string;
  action: "publish" | "rollback";
  slotKey: string;
  targetVersionId: string;
  contentHash: string;
  approver: string;
  decisionRef: string;
  issuedAt: Date;
  expiresAt: Date;
  signature: string;
}

export interface AuditRec {
  slotKey: string;
  action: AuditAction;
  actor: string;
  fromVersionId?: string | null;
  toVersionId?: string | null;
  approvalId?: string | null;
  reason?: string | null;
}

export interface PublishEvidence {
  action: "published" | "rolled_back";
  approval: ApprovalRec | null;
}

/** nonce 已存在（唯一索引衝突）。 */
export class NonceConflictError extends Error {
  constructor() {
    super("HERO_APPROVAL_REPLAYED");
  }
}
/** storageKey 已登錄。 */
export class DuplicateAssetError extends Error {
  constructor() {
    super("HERO_ASSET_ALREADY_REGISTERED");
  }
}

export interface SiteMediaTx {
  /** 取得並鎖定版位列（不存在則建立）。同一版位的交易彼此序列化。 */
  lockSlot(slotKey: string): Promise<SlotRec>;
  updateSlot(slotKey: string, patch: Partial<Omit<SlotRec, "slotKey">>): Promise<void>;
  getAsset(id: string): Promise<AssetRec | null>;
  insertAsset(a: Omit<AssetRec, "id" | "createdAt" | "provenance" | "provenanceRef" | "verifiedBy" | "verifiedAt">): Promise<AssetRec>;
  setProvenance(id: string, p: { provenance: Provenance; provenanceRef: string; verifiedBy: string; verifiedAt: Date }): Promise<void>;
  getVersion(id: string): Promise<VersionRec | null>;
  maxRevision(slotKey: string): Promise<number>;
  insertVersion(v: Omit<VersionRec, "id" | "createdAt">): Promise<VersionRec>;
  setVersionStatus(id: string, status: VersionStatus): Promise<void>;
  /**
   * 該版本的發布證據：稽核中 action 為 published／rolled_back 且 toVersionId 為此版本的紀錄，連同其核定。
   * 服務層會逐筆以總監公鑰重驗核定簽章（G2 F03），所以單純寫入一筆稽核不足以偽造歷史。
   */
  publishEvidence(slotKey: string, versionId: string): Promise<PublishEvidence[]>;
  /** 寫入已用核定；nonce 重複時拋 NonceConflictError。回傳核定紀錄 ID。 */
  insertApproval(a: ApprovalRec): Promise<string>;
  insertAudit(a: AuditRec): Promise<void>;
}

export interface SiteMediaStore {
  transaction<T>(fn: (tx: SiteMediaTx) => Promise<T>): Promise<T>;
  /** 公開讀取：只回傳發布指標指向的版本與其素材。 */
  readPublished(slotKey: string): Promise<{ version: VersionRec; asset: AssetRec } | null>;
  /** 後台讀取（不鎖）。 */
  readSlot(slotKey: string): Promise<{ slot: SlotRec | null; draft: VersionRec | null; published: VersionRec | null }>;
  readVersionWithAsset(versionId: string): Promise<{ version: VersionRec; asset: AssetRec } | null>;
}
