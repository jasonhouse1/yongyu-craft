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
/** 簽發時間允許比伺服器時鐘快的上限（雙方時鐘誤差）。 */
export const APPROVAL_CLOCK_SKEW_MS = 5 * 60 * 1000;

/** 文字欄位：禁止 CR／LF 與所有控制字元，避免任何邊界歧義。 */
/** C0／C1 控制字元與 U+2028／U+2029 行分隔字元。 */
const isControl = (c: number) => c <= 0x1f || (c >= 0x7f && c <= 0x9f) || c === 0x2028 || c === 0x2029;
const safeText = (max: number) =>
  z.string().min(1).max(max).refine((v) => ![...v].some((ch) => isControl(ch.codePointAt(0) ?? 0)), "不可含控制字元");

/** 時間必須是 Date#toISOString() 的標準形（例如 2026-12-10T07:00:00.000Z），
 * 這樣存進資料庫的 DateTime 還原後能逐字重建簽章訊息，供事後重驗（G2 F03）。 */
const canonicalIso = z.string().datetime().refine((v) => {
  const t = Date.parse(v);
  return Number.isFinite(t) && new Date(t).toISOString() === v;
}, "時間須為標準 ISO 格式（含毫秒與 Z）");

export const ApprovalSchema = z
  .object({
    action: z.enum(["publish", "rollback"]),
    slotKey: safeText(64),
    targetVersionId: safeText(64),
    contentHash: z.string().regex(/^[0-9a-f]{64}$/),
    nonce: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/),
    issuedAt: canonicalIso,
    expiresAt: canonicalIso,
    decisionRef: safeText(200),
    approver: safeText(64),
    signature: z.string().regex(/^[A-Za-z0-9+/=_-]{40,200}$/),
  })
  .strict();
export type Approval = z.infer<typeof ApprovalSchema>;

export const ApprovalErrorCode = {
  NOT_CONFIGURED: "HERO_APPROVAL_NOT_CONFIGURED",
  KEY_INVALID: "HERO_APPROVAL_KEY_INVALID",
  CLOCK_INVALID: "HERO_APPROVAL_CLOCK_INVALID",
  MALFORMED: "HERO_APPROVAL_MALFORMED",
  BAD_SIGNATURE: "HERO_APPROVAL_BAD_SIGNATURE",
  EXPIRED: "HERO_APPROVAL_EXPIRED",
  TARGET_MISMATCH: "HERO_APPROVAL_TARGET_MISMATCH",
  STALE_CONTENT: "HERO_APPROVAL_STALE_CONTENT",
  REPLAYED: "HERO_APPROVAL_REPLAYED",
} as const;
export type ApprovalErrorCode = (typeof ApprovalErrorCode)[keyof typeof ApprovalErrorCode];

/**
 * 被簽的位元組：網域標籤＋固定欄位順序的 JSON 陣列。
 * JSON 字串會跳脫所有特殊字元，欄位邊界不可能被移動（不用換行分隔）。
 */
export function approvalMessage(a: Omit<Approval, "signature">): string {
  return JSON.stringify([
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
  ]);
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

/**
 * 讀取公鑰，永不拋錯：未設定 → NOT_CONFIGURED；格式錯誤或非 Ed25519 → KEY_INVALID。
 * 兩者都讓發布／回退端點明確停用。
 */
export function loadApprovalKeyState(
  raw: string | undefined,
): { key: KeyObject; error: null } | { key: null; error: typeof ApprovalErrorCode.NOT_CONFIGURED | typeof ApprovalErrorCode.KEY_INVALID } {
  try {
    const key = loadApprovalPublicKey(raw);
    return key ? { key, error: null } : { key: null, error: ApprovalErrorCode.NOT_CONFIGURED };
  } catch {
    return { key: null, error: ApprovalErrorCode.KEY_INVALID };
  }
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
  if (key.type !== "public" || key.asymmetricKeyType !== "ed25519") {
    return fail(ApprovalErrorCode.KEY_INVALID, "核定公鑰設定無效，發布與回退一律停用");
  }
  const now = expect.now instanceof Date ? expect.now.getTime() : Number.NaN;
  if (!Number.isFinite(now)) return fail(ApprovalErrorCode.CLOCK_INVALID, "伺服器時間無效");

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
  if (
    !Number.isFinite(issued) || !Number.isFinite(expires) ||
    !(expires > issued) || expires - issued > APPROVAL_MAX_TTL_MS ||
    now >= expires || now + APPROVAL_CLOCK_SKEW_MS < issued
  ) {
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

/** 已存核定紀錄（時間為 Date）。 */
export interface StoredApproval {
  action: "publish" | "rollback";
  slotKey: string;
  targetVersionId: string;
  contentHash: string;
  nonce: string;
  issuedAt: Date;
  expiresAt: Date;
  decisionRef: string;
  approver: string;
  signature: string;
}

/**
 * 事後重驗已存核定的簽章（不檢查時效與 nonce：那些在當初消耗時已驗）。
 * 用途：證明「曾發布」歷史不是由能寫資料表的人偽造（偽造需要總監私鑰）。
 */
export function verifyStoredApprovalSignature(rec: StoredApproval, key: KeyObject | null): boolean {
  if (!key || key.type !== "public" || key.asymmetricKeyType !== "ed25519") return false;
  const { signature, issuedAt, expiresAt, ...rest } = rec;
  if (!(issuedAt instanceof Date) || !(expiresAt instanceof Date)) return false;
  const unsigned = { ...rest, issuedAt: issuedAt.toISOString(), expiresAt: expiresAt.toISOString() };
  const parsed = ApprovalSchema.safeParse({ ...unsigned, signature });
  if (!parsed.success) return false;
  try {
    return verify(null, Buffer.from(approvalMessage(unsigned)), key, Buffer.from(signature, "base64"));
  } catch {
    return false;
  }
}
