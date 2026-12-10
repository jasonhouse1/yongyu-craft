/**
 * WO-HERO-SLOT-01 · 階段 A：發布／回退核定的驗證。
 *
 * 董事長裁定（2026-12-10）：首頁主視覺「是否發布」由 GPT 工程總監核定。
 * 現行共用 Admin Key 沒有個人身分，不能當作核定；因此核定以 Ed25519 簽章表示：
 *   - 私鑰只在總監端（本機指揮台），不進 repo、不進伺服器。
 *   - 伺服器只放公鑰（環境變數 HERO_APPROVAL_PUBLIC_KEY，PEM 或 base64 DER）。
 *   - 沒設定公鑰時，發布／回退一律拒絕（fail-closed）。
 * 核定綁定：動作、版位、目標版本、完整內容雜湊、一次性 nonce、到期時間、裁決引用。
 * 任何一項不符（例如版本內容被改過）即失效；nonce 用過即作廢，防止重播。
 */
import { createPublicKey, verify, type KeyObject } from "node:crypto";
import { z } from "zod";

export const APPROVAL_DOMAIN = "yongyu-hero-approval/v1";
/** 核定最長有效期。 */
export const APPROVAL_MAX_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export const ApprovalSchema = z
  .object({
    action: z.enum(["publish", "rollback"]),
    slotKey: z.string().min(1).max(64),
    targetVersionId: z.string().min(1).max(64),
    contentHash: z.string().regex(/^[0-9a-f]{64}$/),
    nonce: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/),
    issuedAt: z.string().datetime(),
    expiresAt: z.string().datetime(),
    decisionRef: z.string().min(1).max(200),
    approver: z.string().min(1).max(64),
    signature: z.string().regex(/^[A-Za-z0-9+/=_-]{40,200}$/),
  })
  .strict();
export type Approval = z.infer<typeof ApprovalSchema>;

export const ApprovalErrorCode = {
  NOT_CONFIGURED: "HERO_APPROVAL_NOT_CONFIGURED",
  MALFORMED: "HERO_APPROVAL_MALFORMED",
  BAD_SIGNATURE: "HERO_APPROVAL_BAD_SIGNATURE",
  EXPIRED: "HERO_APPROVAL_EXPIRED",
  TARGET_MISMATCH: "HERO_APPROVAL_TARGET_MISMATCH",
  STALE_CONTENT: "HERO_APPROVAL_STALE_CONTENT",
  REPLAYED: "HERO_APPROVAL_REPLAYED",
} as const;
export type ApprovalErrorCode = (typeof ApprovalErrorCode)[keyof typeof ApprovalErrorCode];

/** 被簽的字串：逐行固定順序，避免 JSON 序列化差異。 */
export function approvalMessage(a: Omit<Approval, "signature">): string {
  return [
    APPROVAL_DOMAIN,
    a.action,
    a.slotKey,
    a.targetVersionId,
    a.contentHash,
    a.nonce,
    a.issuedAt,
    a.expiresAt,
    a.decisionRef,
    a.approver,
  ].join("\n");
}

export function loadApprovalPublicKey(raw: string | undefined): KeyObject | null {
  if (!raw || !raw.trim()) return null;
  const text = raw.trim();
  const key = text.includes("BEGIN PUBLIC KEY")
    ? createPublicKey(text.replace(/\\n/g, "\n"))
    : createPublicKey({ key: Buffer.from(text, "base64"), format: "der", type: "spki" });
  if (key.asymmetricKeyType !== "ed25519") throw new Error("HERO_APPROVAL_PUBLIC_KEY 必須是 Ed25519 公鑰");
  return key;
}

export interface ApprovalExpectation {
  action: Approval["action"];
  slotKey: string;
  targetVersionId: string;
  /** 伺服器依目標版本目前內容重新計算的雜湊。 */
  contentHash: string;
  now: Date;
  /** nonce 是否已被使用（由資料層查詢；實際作廢須與發布同一交易寫入）。 */
  nonceUsed: boolean;
}

export type ApprovalResult = { ok: true; approval: Approval } | { ok: false; code: ApprovalErrorCode; message: string };

export function verifyApproval(input: unknown, key: KeyObject | null, expect: ApprovalExpectation): ApprovalResult {
  const fail = (code: ApprovalErrorCode, message: string): ApprovalResult => ({ ok: false, code, message });
  if (!key) return fail(ApprovalErrorCode.NOT_CONFIGURED, "伺服器未設定核定公鑰，發布與回退一律停用");

  const parsed = ApprovalSchema.safeParse(input);
  if (!parsed.success) return fail(ApprovalErrorCode.MALFORMED, "核定格式不正確");
  const a = parsed.data;

  const { signature, ...unsigned } = a;
  let sigOk = false;
  try {
    sigOk = verify(null, Buffer.from(approvalMessage(unsigned)), key, Buffer.from(signature, "base64"));
  } catch {
    sigOk = false;
  }
  if (!sigOk) return fail(ApprovalErrorCode.BAD_SIGNATURE, "核定簽章無效");

  const issued = Date.parse(a.issuedAt);
  const expires = Date.parse(a.expiresAt);
  const now = expect.now.getTime();
  if (!(expires > issued) || expires - issued > APPROVAL_MAX_TTL_MS || now >= expires || now + 5 * 60 * 1000 < issued) {
    return fail(ApprovalErrorCode.EXPIRED, "核定已過期或時間無效");
  }
  if (a.action !== expect.action || a.slotKey !== expect.slotKey || a.targetVersionId !== expect.targetVersionId) {
    return fail(ApprovalErrorCode.TARGET_MISMATCH, "核定的動作、版位或目標版本不符");
  }
  if (a.contentHash !== expect.contentHash) {
    return fail(ApprovalErrorCode.STALE_CONTENT, "目標版本內容已變更，原核定失效");
  }
  if (expect.nonceUsed) return fail(ApprovalErrorCode.REPLAYED, "此核定已使用過");
  return { ok: true, approval: a };
}
