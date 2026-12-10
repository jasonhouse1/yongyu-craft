/**
 * WO-HERO-SLOT-01 · 階段 A：發布／回退核定的驗證。
 *
 * 董事長裁定（2026-12-10）：首頁主視覺「是否發布」由 GPT 工程總監核定。
 * 現行共用 Admin Key 沒有個人身分，不能當作核定；因此核定以 Ed25519 簽章表示：
 *   - 私鑰只在總監端（本機指揮台），不進 repo、不進伺服器。
 *   - 伺服器只放公鑰（環境變數 HERO_APPROVAL_PUBLIC_KEY，PEM 或 base64 DER）。
 *   - 沒設定公鑰時，發布／回退一律拒絕（fail-closed）。
 * 核定綁定：動作、版位、目標版本、完整內容雜湊、一次性 nonce、到期時間、裁決引用，
 * 以及（v2，G2-R2 R2-04）發布世代、目標環境、簽章公鑰識別 keyId。
 * 任何一項不符（例如版本內容被改過、版位已再發布過、跨環境）即失效；nonce 用過即作廢。
 *
 * 公鑰輪換（G2-R2 R2-02）：公鑰以 keyId 識別，來源為資料庫公鑰表（只有 owner 可寫）。
 * - 新核定：鑰匙須已啟用、未退役、未撤銷。
 * - 歷史核定重驗：退役的鑰匙仍可驗「退役前簽的」核定；撤銷（外洩）的鑰匙一律不可信。
 */
import { createPublicKey, verify, type KeyObject } from "node:crypto";
import { z } from "zod";

export const APPROVAL_DOMAIN = "yongyu-hero-approval/v2";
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
    generation: z.number().int().min(0).max(2_000_000_000),
    environment: z.string().regex(/^[a-z][a-z0-9-]{1,31}$/),
    keyId: z.string().regex(/^[A-Za-z0-9_-]{4,64}$/),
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
  KEY_UNKNOWN: "HERO_APPROVAL_KEY_UNKNOWN",
  CLOCK_INVALID: "HERO_APPROVAL_CLOCK_INVALID",
  MALFORMED: "HERO_APPROVAL_MALFORMED",
  BAD_SIGNATURE: "HERO_APPROVAL_BAD_SIGNATURE",
  EXPIRED: "HERO_APPROVAL_EXPIRED",
  TARGET_MISMATCH: "HERO_APPROVAL_TARGET_MISMATCH",
  STALE_GENERATION: "HERO_APPROVAL_STALE_GENERATION",
  WRONG_ENVIRONMENT: "HERO_APPROVAL_WRONG_ENVIRONMENT",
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
    a.generation,
    a.environment,
    a.keyId,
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

/** 一把核定公鑰與其生命週期。 */
export interface ApprovalKeyEntry {
  keyId: string;
  key: KeyObject;
  activatedAt: Date;
  retiredAt: Date | null;
  revokedAt: Date | null;
}
export interface Keyring {
  get(keyId: string): ApprovalKeyEntry | undefined;
  readonly size: number;
}
/** 公鑰表的一列（publicKey 為 SPKI DER base64 或 PEM）。 */
export interface ApprovalKeyRow {
  keyId: string;
  publicKey: string;
  activatedAt: Date;
  retiredAt: Date | null;
  revokedAt: Date | null;
}

/** 由公鑰表建立鑰匙圈；格式錯誤或非 Ed25519 的列略過（等同不存在，fail-closed）。 */
export function buildKeyring(rows: readonly ApprovalKeyRow[]): Keyring {
  const map = new Map<string, ApprovalKeyEntry>();
  for (const r of rows) {
    try {
      const key = loadApprovalPublicKey(r.publicKey);
      if (key) map.set(r.keyId, { keyId: r.keyId, key, activatedAt: r.activatedAt, retiredAt: r.retiredAt, revokedAt: r.revokedAt });
    } catch {
      /* 略過無效列 */
    }
  }
  return { get: (id) => map.get(id), size: map.size };
}

const usableForNew = (k: ApprovalKeyEntry, issued: number, now: number) =>
  !k.revokedAt && k.activatedAt.getTime() <= issued && k.activatedAt.getTime() <= now && (!k.retiredAt || k.retiredAt.getTime() > now);
const usableForHistory = (k: ApprovalKeyEntry, issued: number) =>
  !k.revokedAt && k.activatedAt.getTime() <= issued && (!k.retiredAt || k.retiredAt.getTime() > issued);

export interface ApprovalExpectation {
  action: Approval["action"];
  slotKey: string;
  targetVersionId: string;
  /** 伺服器依目標版本目前內容重新計算的雜湊。 */
  contentHash: string;
  /** 版位目前的發布世代（每次發布／回退／撤下 +1）。 */
  generation: number;
  /** 本伺服器所屬環境。 */
  environment: string;
  now: Date;
  /** nonce 是否已被使用（由資料層查詢；實際作廢須與發布同一交易寫入）。 */
  nonceUsed: boolean;
}

export type ApprovalResult = { ok: true; approval: Approval } | { ok: false; code: ApprovalErrorCode; message: string };

const sigOk = (a: Approval, key: KeyObject) => {
  const { signature, ...unsigned } = a;
  try {
    return verify(null, Buffer.from(approvalMessage(unsigned)), key, Buffer.from(signature, "base64"));
  } catch {
    return false;
  }
};

export function verifyApproval(input: unknown, keyring: Keyring | null, expect: ApprovalExpectation): ApprovalResult {
  const fail = (code: ApprovalErrorCode, message: string): ApprovalResult => ({ ok: false, code, message });
  if (!keyring || keyring.size === 0) return fail(ApprovalErrorCode.NOT_CONFIGURED, "伺服器未設定核定公鑰，發布與回退一律停用");
  const now = expect.now instanceof Date ? expect.now.getTime() : Number.NaN;
  if (!Number.isFinite(now)) return fail(ApprovalErrorCode.CLOCK_INVALID, "伺服器時間無效");

  const parsed = ApprovalSchema.safeParse(input);
  if (!parsed.success) return fail(ApprovalErrorCode.MALFORMED, "核定格式不正確");
  const a = parsed.data;

  const issued = Date.parse(a.issuedAt);
  const entry = keyring.get(a.keyId);
  if (!entry || entry.key.type !== "public" || entry.key.asymmetricKeyType !== "ed25519" || !usableForNew(entry, issued, now)) {
    return fail(ApprovalErrorCode.KEY_UNKNOWN, "簽章公鑰不存在、未啟用、已退役或已撤銷");
  }
  if (!sigOk(a, entry.key)) return fail(ApprovalErrorCode.BAD_SIGNATURE, "核定簽章無效");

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
  if (a.environment !== expect.environment) return fail(ApprovalErrorCode.WRONG_ENVIRONMENT, "核定屬於其他環境");
  if (a.generation !== expect.generation) return fail(ApprovalErrorCode.STALE_GENERATION, "版位已再發布過，原核定失效");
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
  generation: number;
  environment: string;
  keyId: string;
  nonce: string;
  issuedAt: Date;
  expiresAt: Date;
  decisionRef: string;
  approver: string;
  signature: string;
}

/**
 * 事後重驗已存核定的簽章（不檢查「現在」是否過期與 nonce：那些在消耗時已驗，DB 亦以消耗時點約束）。
 * 鑰匙須在簽發時有效；撤銷的鑰匙一律不可信（G2-R2 R2-02）。
 */
export function verifyStoredApprovalSignature(rec: StoredApproval, keyring: Keyring | null): boolean {
  if (!keyring) return false;
  const { issuedAt, expiresAt, ...rest } = rec;
  if (!(issuedAt instanceof Date) || !(expiresAt instanceof Date)) return false;
  const entry = keyring.get(rec.keyId);
  if (!entry || !usableForHistory(entry, issuedAt.getTime())) return false;
  const parsed = ApprovalSchema.safeParse({ ...rest, issuedAt: issuedAt.toISOString(), expiresAt: expiresAt.toISOString() });
  return parsed.success && sigOk(parsed.data, entry.key);
}
