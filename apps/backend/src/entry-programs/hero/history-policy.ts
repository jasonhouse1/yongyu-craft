/**
 * WO-H02-HERO-INTEGRATION-01 · C（裁定 7773703488）：回退歷史證據的一致政策（純函式，交易外執行）。
 *
 * 資料來源：site_media_read_rollback_history_v7（r7 候選層；與 r6 相同的證據連結條件，多了完整內容／位元組數／
 * 核定消耗時間／事件識別）。每一列＝來源版本的一個合法發布事件。
 *
 * 政策（全部列都必須通過；任一列不符即整體拒絕，不挑「看起來好的那一筆」）：
 *   H1 至少一個事件；所有列描述同一個來源版本（版本、內容、素材欄位一致）。
 *   H2 版本完整內容重算 heroContentHash ＝ 版本 contentHash（不信任儲存的雜湊）。
 *   H3 每筆核定：slotKey、environment、contentHash 與版本一致；keyId 與列上鑰匙一致；
 *      published 事件 → action=publish 且 target＝版本；rolled_back 事件 → action=rollback、target＝rollbackSource、
 *      事件來源＝rollbackSource。
 *   H4 消耗時間窗（與 r4 site_media_approvals 約束相同）：issuedAt < expiresAt、效期 ≤ 7 天、consumedAt < expiresAt、
 *      consumedAt ≥ issuedAt − 5 分；且事件時間與消耗時間同一交易（相差 ≤ 1 秒）。
 *   H5 鑰匙效期（與 DB v7_rollback 鎖後重驗相同）：從未撤銷；簽發時與消耗時都已啟用；若已退役，退役晚於簽發與消耗。
 *   H6 Ed25519 簽章以列上鑰匙驗證（verifyStoredApprovalSignature）。
 *   H7 呼叫者指定的 evidenceApprovalId 必須是其中一筆（DB 也會再驗）。
 * 素材位元組（storageKey／fileHash／assetHash／byteSize／provenance）由 publish-entry 的 assetIntact 讀私有庫重驗。
 */
import { buildKeyring, verifyStoredApprovalSignature } from "../../modules/site-media/hero-approval";
import { heroContentHash, type HeroMetadata } from "../../modules/site-media/hero-slot.contract";

export type HistoryRow = {
  versionId: string; slotKey: string; revision: number; contractVersion: string; alt: string; metadata: HeroMetadata;
  contentHash: string; rollbackSourceVersionId: string | null;
  assetId: string; assetHash: string; storageKey: string; fileHash: string; mimeType: string; byteSize: number; provenance: string;
  auditId: string; eventAction: string; eventAt: Date; eventSourceVersionId: string | null;
  approvalId: string; approval: Record<string, unknown>; approvalConsumedAt: Date;
  keyId: string; publicKey: string; keyActivatedAt: Date; keyRetiredAt: Date | null; keyRevokedAt: Date | null;
  lockVersion: number; publishGeneration: number;
};

export type HistoryCheck = { ok: true; head: HistoryRow } | { ok: false; reason: string };

const SAME_FIELDS = ["versionId", "slotKey", "revision", "contractVersion", "alt", "contentHash", "rollbackSourceVersionId",
  "assetId", "assetHash", "storageKey", "fileHash", "mimeType", "byteSize", "provenance", "lockVersion", "publishGeneration"] as const;
const MAX_WINDOW_MS = 7 * 86400e3;
const ISSUE_SKEW_MS = 5 * 60e3;
const EVENT_SKEW_MS = 1000;
const t = (d: unknown) => (d instanceof Date ? d.getTime() : typeof d === "string" ? Date.parse(d) : NaN);

export function checkRollbackHistory(rows: readonly HistoryRow[], o: { slotKey: string; sourceVersionId: string; environment: string; evidenceApprovalId: string }): HistoryCheck {
  const fail = (reason: string): HistoryCheck => ({ ok: false, reason });
  if (rows.length === 0) return fail("rollback_history_not_found");
  const head = rows[0];
  // H1
  if (head.versionId !== o.sourceVersionId || head.slotKey !== o.slotKey) return fail("rollback_history_inconsistent");
  for (const r of rows) {
    if (SAME_FIELDS.some((k) => r[k] !== head[k]) || JSON.stringify(r.metadata) !== JSON.stringify(head.metadata)) return fail("rollback_history_inconsistent");
  }
  // H2
  const recomputed = heroContentHash({ slotKey: head.slotKey, kind: "image", assetId: head.assetId, assetHash: head.assetHash,
    contractVersion: head.contractVersion, alt: head.alt, metadata: head.metadata });
  if (recomputed !== head.contentHash) return fail("rollback_content_hash_mismatch");
  // H7
  if (!rows.some((r) => r.approvalId === o.evidenceApprovalId)) return fail("rollback_evidence_not_in_history");
  const ring = buildKeyring(rows.map((r) => ({ keyId: r.keyId, publicKey: r.publicKey, activatedAt: r.keyActivatedAt, retiredAt: r.keyRetiredAt, revokedAt: r.keyRevokedAt })));
  for (const r of rows) {
    const ap = r.approval ?? {};
    // H3
    if (ap.slotKey !== head.slotKey || ap.environment !== o.environment || ap.contentHash !== head.contentHash || ap.keyId !== r.keyId) {
      return fail("rollback_evidence_mismatch");
    }
    if (r.eventAction === "published") {
      if (ap.action !== "publish" || ap.targetVersionId !== head.versionId) return fail("rollback_evidence_mismatch");
    } else if (r.eventAction === "rolled_back") {
      if (ap.action !== "rollback" || !head.rollbackSourceVersionId || ap.targetVersionId !== head.rollbackSourceVersionId
          || r.eventSourceVersionId !== head.rollbackSourceVersionId) return fail("rollback_evidence_mismatch");
    } else return fail("rollback_evidence_mismatch");
    // H4
    const issued = t(ap.issuedAt), expires = t(ap.expiresAt), consumed = t(r.approvalConsumedAt), event = t(r.eventAt);
    if (![issued, expires, consumed, event].every(Number.isFinite)) return fail("rollback_evidence_window");
    if (!(issued < expires) || expires - issued > MAX_WINDOW_MS || !(consumed < expires) || consumed + ISSUE_SKEW_MS < issued
        || Math.abs(event - consumed) > EVENT_SKEW_MS) return fail("rollback_evidence_window");
    // H5
    const act = t(r.keyActivatedAt), ret = r.keyRetiredAt ? t(r.keyRetiredAt) : null;
    if (r.keyRevokedAt || !(act <= issued) || !(act <= consumed) || (ret !== null && !(ret > issued && ret > consumed))) {
      return fail("rollback_evidence_key_invalid");
    }
    // H6
    const ok = verifyStoredApprovalSignature({
      action: ap.action as "publish" | "rollback", slotKey: String(ap.slotKey), targetVersionId: String(ap.targetVersionId),
      contentHash: String(ap.contentHash), generation: Number(ap.generation), environment: String(ap.environment), keyId: String(ap.keyId),
      nonce: String(ap.nonce), issuedAt: new Date(issued), expiresAt: new Date(expires),
      decisionRef: String(ap.decisionRef), approver: String(ap.approver), signature: String(ap.signature) }, ring);
    if (!ok) return fail("rollback_evidence_invalid");
  }
  return { ok: true, head };
}
