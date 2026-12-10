/**
 * WO-HERO-SLOT-01 · B：版位資料存取介面（G2-R2：對齊 SQL r4 發布入口）。
 * 服務層只依賴此介面；正式環境用 Prisma 實作（呼叫 r4 的 SECURITY DEFINER 入口函式），
 * 單元測試用記憶體替身（testing/memory-store.ts，鏡像 r4 入口的檢查）。
 *
 * 權限邊界（G2-R2 R2-01）：一般交易 API 不能把版本改成 published、不能改發布指標／世代、
 * 不能寫核定表與發布類稽核。這些只能經 publish／rollback／takedown 三個入口，
 * 由資料庫在同一交易內強制核定綁定、世代與不變量。
 */
import type { ApprovalKeyRow, StoredApproval } from "./hero-approval";
import type { HeroMetadata } from "./hero-slot.contract";

export type Provenance = "unverified" | "verified" | "rejected";
export type VersionStatus = "draft" | "submitted" | "published" | "superseded";
/** 一般交易可寫的稽核動作。 */
export type AuditAction = "asset_registered" | "provenance_set" | "draft_saved" | "submitted";
export type PublishEventAction = "published" | "rolled_back" | "taken_down";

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
  /** 回退複本的來源版本（結構化；非回退複本為 null）。 */
  rollbackSourceVersionId: string | null;
  createdBy: string;
  createdAt: Date;
}

export interface SlotRec {
  slotKey: string;
  draftVersionId: string | null;
  publishedVersionId: string | null;
  /** 每次發布／回退／撤下 +1；核定簽章綁定此值，舊核定自動失效。 */
  publishGeneration: number;
  lockVersion: number;
}

export type ApprovalRec = StoredApproval;

export interface AuditRec {
  slotKey: string;
  action: AuditAction;
  actor: string;
  fromVersionId?: string | null;
  toVersionId?: string | null;
  reason?: string | null;
}

/** 發布事件與其核定（核定 ⇄ 事件一對一）。 */
export interface PublishEvidence {
  action: "published" | "rolled_back";
  sourceVersionId: string | null;
  approval: ApprovalRec;
}

/** 公開讀取的單一一致快照（R2-05）。 */
export interface PublishedSnapshot {
  version: VersionRec;
  asset: AssetRec;
  event: PublishEvidence | null;
}

export interface PublishResult {
  lockVersion: number;
  publishGeneration: number;
}

/** nonce 已存在（唯一索引衝突）。 */
export class NonceConflictError extends Error {
  constructor() {
    super("HERO_APPROVAL_REPLAYED");
  }
}
/** storageKey 或內容雜湊已登錄。 */
export class DuplicateAssetError extends Error {
  constructor() {
    super("HERO_ASSET_ALREADY_REGISTERED");
  }
}
/** 入口拒絕：conflict＝鎖版本／世代已變（409）；approval＝核定與目標不符（403）；state＝狀態不允許（422）。 */
export class EntryRejectedError extends Error {
  constructor(public readonly kind: "conflict" | "approval" | "state", message: string) {
    super(message);
  }
}

export interface PublishInput {
  slotKey: string;
  versionId: string;
  expectedLock: number;
  expectedGeneration: number;
  approval: ApprovalRec;
  actor: string;
}
export interface RollbackInput {
  slotKey: string;
  sourceVersionId: string;
  expectedLock: number;
  expectedGeneration: number;
  approval: ApprovalRec;
  actor: string;
}
export interface TakedownInput {
  slotKey: string;
  expectedLock: number;
  actor: string;
  reason: string;
}

export interface SiteMediaTx {
  /** 取得並鎖定版位列（不存在則經入口建立）。同一版位的交易彼此序列化。 */
  lockSlot(slotKey: string): Promise<SlotRec>;
  /** 只能改草稿指標與鎖版本。 */
  updateSlot(slotKey: string, patch: Partial<Pick<SlotRec, "draftVersionId" | "lockVersion">>): Promise<void>;
  getAsset(id: string): Promise<AssetRec | null>;
  insertAsset(a: Omit<AssetRec, "id" | "createdAt" | "provenance" | "provenanceRef" | "verifiedBy" | "verifiedAt">): Promise<AssetRec>;
  setProvenance(id: string, p: { provenance: Provenance; provenanceRef: string; verifiedBy: string; verifiedAt: Date }): Promise<void>;
  getVersion(id: string): Promise<VersionRec | null>;
  /** 該版位目前的送審候選（最多一個）。 */
  findSubmitted(slotKey: string): Promise<VersionRec | null>;
  maxRevision(slotKey: string): Promise<number>;
  insertVersion(v: Omit<VersionRec, "id" | "createdAt" | "rollbackSourceVersionId"> & { status: "draft" | "submitted" }): Promise<VersionRec>;
  /** 只允許 draft→submitted、submitted→superseded。 */
  setVersionStatus(id: string, status: "submitted" | "superseded"): Promise<void>;
  /** 以此版本為目標的發布事件與其核定（服務層再以公鑰重驗簽章）。 */
  publishEvidence(slotKey: string, versionId: string): Promise<PublishEvidence[]>;
  insertAudit(a: AuditRec): Promise<void>;
  /** 發布入口：目標須為唯一送審候選；核定寫入、狀態、指標、世代、稽核同一交易。 */
  publish(p: PublishInput): Promise<PublishResult>;
  /** 回退入口：來源須曾以核定事件發布；建立 published 複本。 */
  rollback(p: RollbackInput): Promise<PublishResult & { versionId: string }>;
  /** 緊急撤下：清空發布指標，不需替代素材、不需核定。 */
  takedown(p: TakedownInput): Promise<PublishResult>;
}

export interface SiteMediaStore {
  transaction<T>(fn: (tx: SiteMediaTx) => Promise<T>): Promise<T>;
  /** 公開讀取：單一一致快照（指標、版本、素材、發布事件與核定）。 */
  readPublished(slotKey: string): Promise<PublishedSnapshot | null>;
  /** 後台讀取（不鎖）。 */
  readSlot(slotKey: string): Promise<{ slot: SlotRec | null; draft: VersionRec | null; published: VersionRec | null }>;
  readVersionWithAsset(versionId: string): Promise<{ version: VersionRec; asset: AssetRec } | null>;
  /** 核定公鑰表（只有 owner 可寫）。 */
  approvalKeys(): Promise<ApprovalKeyRow[]>;
}
