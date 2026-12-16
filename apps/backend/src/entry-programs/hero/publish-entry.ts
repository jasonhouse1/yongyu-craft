/**
 * WO-H02-HERO-INTEGRATION-01 · I-C3：首頁主視覺「發布／回退」獨立入口程式。
 *
 * 獨立憑證：只用 yy_media_entry_publish（LOGIN NOINHERIT）登入；啟動時 assertEntryLogin 確認身分。
 * 只能執行 publish／rollback（受眾 media-publish-service）；撤下屬另一支程式（takedown-entry.ts）與另一個登入。
 *
 * 流程（交易外先驗，交易內只有一句 v7 入口）：
 *   1. 讀候選／歷史證據（r6 唯讀函式，同一登入）。
 *   2. 以「實際要執行的參數」重算 req，驗 H02 服務權杖（公鑰來自 identity.token_public_keys()，keyread 登入）。
 *   3. 素材完整性：私有庫讀檔→SHA-256 必須等於 fileHash 與版本 assetHash、storageKey＝<fileHash>.webp、位元組數相符、provenance verified；
 *      發布另重算版本內容雜湊。
 *   4. 驗核定章（新核定：鑰匙現在有效；回退的歷史證據：每一筆都必須在簽發當時有效且從未撤銷）。
 *   5. 單一交易呼叫 site_media_entry_v7_publish／_rollback；暫時性錯誤依 site_media_entry_status 有界重試。
 * DB 仍會在鎖後完整重驗（權杖紀錄、身分狀態、核定鑰匙、期限、世代、nonce）；本程式的檢查是「先擋」，不是取代。
 */
import { createHash } from "node:crypto";
import { serviceRequestDigest, type PublicKeyRecord } from "../../modules/staff-identity/service-token";
import { buildKeyring, verifyApproval, verifyStoredApprovalSignature, type ApprovalKeyRow } from "../../modules/site-media/hero-approval";
import { heroContentHash, type HeroMetadata } from "../../modules/site-media/hero-slot.contract";
import type { PrivateMediaStore } from "../../modules/site-media/private-media";
import {
  assertEntryLogin, ENTRY_ROLE, runEntryTransaction, verifyEntryToken,
  type EntryPool, type EntryResult, type Queryable, type RunDeps,
} from "./entry-common";

const AUD = "media-publish-service" as const;

export type PublishEntryDeps = {
  /** yy_media_entry_publish 的連線池（只此一個資料庫身分執行業務）。 */
  entry: EntryPool;
  /** 讀 H02 權杖公鑰（keyread 登入；不得與入口登入共用權限）。 */
  readTokenKeys: () => Promise<PublicKeyRecord[]>;
  media: PrivateMediaStore;
  environment: string;
  now?: () => Date;
  run?: RunDeps;
};

export type PublishRequest = { token: string; slotKey: string; versionId: string; approval: unknown; approvalId: string };
export type RollbackRequest = { token: string; slotKey: string; sourceVersionId: string; approval: unknown; approvalId: string; evidenceApprovalId: string };

const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const fail = (reason: string, detail?: string): EntryResult => ({ ok: false, reason, detail, attempts: 0 });
const ID = /^[A-Za-z0-9_.:-]{1,64}$/;

async function approvalKeyring(db: Queryable, keyIds: string[]) {
  const rows = (await db.query(`SELECT * FROM site_media_read_approval_keys($1)`, [keyIds])).rows as Array<{
    keyId: string; publicKey: string; activatedAt: Date; retiredAt: Date | null; revokedAt: Date | null }>;
  return buildKeyring(rows.map((r): ApprovalKeyRow => ({ keyId: r.keyId, publicKey: r.publicKey, activatedAt: r.activatedAt, retiredAt: r.retiredAt, revokedAt: r.revokedAt })));
}

async function assetIntact(media: PrivateMediaStore, a: { storageKey: string; fileHash: string; assetHash: string; byteSize?: number; provenance: string }): Promise<string | null> {
  if (a.provenance !== "verified") return "asset_not_verified";
  if (a.storageKey !== `${a.fileHash}.webp` || a.fileHash !== a.assetHash) return "asset_hash_mismatch";
  let bytes: Uint8Array | null;
  try {
    bytes = await media.get(a.storageKey);
  } catch {
    return "asset_integrity_failed";
  }
  if (!bytes) return "asset_missing";
  if (sha256(bytes) !== a.fileHash) return "asset_hash_mismatch";
  if (a.byteSize !== undefined && bytes.length !== a.byteSize) return "asset_size_mismatch";
  return null;
}

export class HeroPublishEntry {
  private ready = false;
  constructor(private readonly d: PublishEntryDeps) {}

  /** 啟動檢查：登入身分必須是 NOINHERIT yy_media_entry_publish。 */
  async init(): Promise<void> {
    await assertEntryLogin(this.d.entry, ENTRY_ROLE[AUD]);
    this.ready = true;
  }

  async publish(q: PublishRequest): Promise<EntryResult> {
    if (!this.ready) return fail("entry_not_initialized");
    if (!q || typeof q.token !== "string" || !ID.test(q.slotKey) || !ID.test(q.versionId) || !ID.test(q.approvalId)) return fail("bad_request");
    const now = this.d.now?.() ?? new Date();
    const c = (await this.d.entry.query(`SELECT * FROM site_media_read_publish_candidate($1, $2)`, [q.slotKey, q.versionId])).rows[0] as
      | { versionId: string; slotKey: string; contractVersion: string; alt: string; metadata: HeroMetadata; contentHash: string; assetId: string;
          assetHash: string; storageKey: string; fileHash: string; byteSize: number; provenance: string; lockVersion: number; publishGeneration: number }
      | undefined;
    if (!c) return fail("candidate_not_found");
    const params = { version: q.versionId, lock: String(c.lockVersion), generation: String(c.publishGeneration), approval: q.approvalId };
    const t = verifyEntryToken(q.token, await this.d.readTokenKeys(), AUD, "publish", this.d.environment,
      serviceRequestDigest("publish", q.slotKey, params), now.getTime());
    if (!t.ok) return fail(t.reason);
    const bad = await assetIntact(this.d.media, c);
    if (bad) return fail(bad);
    const hash = heroContentHash({ slotKey: c.slotKey, kind: "image", assetId: c.assetId, assetHash: c.assetHash,
      contractVersion: c.contractVersion, alt: c.alt, metadata: c.metadata });
    if (hash !== c.contentHash) return fail("content_hash_mismatch");
    const keyId = (q.approval as { keyId?: unknown } | null)?.keyId;
    const ring = await approvalKeyring(this.d.entry, typeof keyId === "string" ? [keyId] : []);
    const a = verifyApproval(q.approval, ring, { action: "publish", slotKey: q.slotKey, targetVersionId: q.versionId, contentHash: hash,
      generation: c.publishGeneration, environment: this.d.environment, now, nonceUsed: false });
    if (!a.ok) return fail(`approval_${a.code}`);
    return runEntryTransaction(this.d.entry, t.token.claims.jti,
      `SELECT * FROM site_media_entry_v7_publish($1, $2, $3::jsonb, $4, $5, $6, $7, $8::jsonb, $9)`,
      [t.token.kid, t.token.publicKey, JSON.stringify(t.token.claims), q.slotKey, q.versionId, c.lockVersion, c.publishGeneration,
       JSON.stringify(a.approval), q.approvalId], this.d.run);
  }

  async rollback(q: RollbackRequest): Promise<EntryResult> {
    if (!this.ready) return fail("entry_not_initialized");
    if (!q || typeof q.token !== "string" || !ID.test(q.slotKey) || !ID.test(q.sourceVersionId) || !ID.test(q.approvalId)
        || !ID.test(q.evidenceApprovalId)) return fail("bad_request");
    const now = this.d.now?.() ?? new Date();
    const ev = (await this.d.entry.query(`SELECT * FROM site_media_read_rollback_evidence($1, $2)`, [q.slotKey, q.sourceVersionId])).rows as Array<{
      contentHash: string; assetHash: string; storageKey: string; fileHash: string; provenance: string; approval: Record<string, unknown>;
      keyId: string; publicKey: string; keyActivatedAt: Date; keyRetiredAt: Date | null; keyRevokedAt: Date | null;
      lockVersion: number; publishGeneration: number }>;
    if (ev.length === 0) return fail("rollback_evidence_not_found");
    const head = ev[0];
    const params = { source: q.sourceVersionId, lock: String(head.lockVersion), generation: String(head.publishGeneration), approval: q.approvalId };
    const t = verifyEntryToken(q.token, await this.d.readTokenKeys(), AUD, "rollback", this.d.environment,
      serviceRequestDigest("rollback", q.slotKey, params), now.getTime());
    if (!t.ok) return fail(t.reason);
    const bad = await assetIntact(this.d.media, head);
    if (bad) return fail(bad);
    // 歷史證據：每一筆連結的合法發布事件都必須以「簽發當時有效、從未撤銷」的鑰匙驗章通過（任一筆被竄改即拒絕）
    const histRing = buildKeyring(ev.map((r) => ({ keyId: r.keyId, publicKey: r.publicKey, activatedAt: r.keyActivatedAt, retiredAt: r.keyRetiredAt, revokedAt: r.keyRevokedAt })));
    for (const r of ev) {
      const ap = r.approval as Record<string, string | number>;
      const ok = verifyStoredApprovalSignature({
        action: ap.action as "publish" | "rollback", slotKey: String(ap.slotKey), targetVersionId: String(ap.targetVersionId),
        contentHash: String(ap.contentHash), generation: Number(ap.generation), environment: String(ap.environment), keyId: String(ap.keyId),
        nonce: String(ap.nonce), issuedAt: new Date(String(ap.issuedAt)), expiresAt: new Date(String(ap.expiresAt)),
        decisionRef: String(ap.decisionRef), approver: String(ap.approver), signature: String(ap.signature) }, histRing);
      if (!ok || r.contentHash !== head.contentHash) return fail("rollback_evidence_invalid");
    }
    const keyId = (q.approval as { keyId?: unknown } | null)?.keyId;
    const ring = await approvalKeyring(this.d.entry, typeof keyId === "string" ? [keyId] : []);
    const a = verifyApproval(q.approval, ring, { action: "rollback", slotKey: q.slotKey, targetVersionId: q.sourceVersionId,
      contentHash: head.contentHash, generation: head.publishGeneration, environment: this.d.environment, now, nonceUsed: false });
    if (!a.ok) return fail(`approval_${a.code}`);
    return runEntryTransaction(this.d.entry, t.token.claims.jti,
      `SELECT * FROM site_media_entry_v7_rollback($1, $2, $3::jsonb, $4, $5, $6, $7, $8::jsonb, $9, $10)`,
      [t.token.kid, t.token.publicKey, JSON.stringify(t.token.claims), q.slotKey, q.sourceVersionId, head.lockVersion, head.publishGeneration,
       JSON.stringify(a.approval), q.approvalId, q.evidenceApprovalId], this.d.run);
  }
}
