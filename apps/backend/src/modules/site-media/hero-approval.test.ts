import { generateKeyPairSync, sign } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  APPROVAL_MAX_TTL_MS,
  ApprovalErrorCode,
  approvalMessage,
  buildKeyring,
  loadApprovalPublicKey,
  verifyApproval,
  verifyStoredApprovalSignature,
  type Approval,
  type ApprovalKeyRow,
} from "./hero-approval";

const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const pem = publicKey.export({ type: "spki", format: "pem" }).toString();
const ACTIVATED = new Date("2026-01-01T00:00:00Z");
const row = (over: Partial<ApprovalKeyRow> = {}): ApprovalKeyRow => ({ keyId: "key-1", publicKey: pem, activatedAt: ACTIVATED, retiredAt: null, revokedAt: null, ...over });
const key = buildKeyring([row()]);
const now = new Date("2026-12-10T08:00:00Z");
const hash = "c".repeat(64);

function signed(over: Partial<Omit<Approval, "signature">> = {}, signer = privateKey): Approval {
  const unsigned = {
    action: "publish" as const,
    slotKey: "hero.ring",
    generation: 3,
    environment: "ci",
    keyId: "key-1",
    targetVersionId: "v_2",
    contentHash: hash,
    nonce: "nonce_abcdefghijklmnop",
    issuedAt: "2026-12-10T07:00:00.000Z",
    expiresAt: "2026-12-11T07:00:00.000Z",
    decisionRef: "WO-HERO-SLOT-01/G4",
    approver: "yy-engineering-director",
    ...over,
  };
  return { ...unsigned, signature: sign(null, Buffer.from(approvalMessage(unsigned)), signer).toString("base64") };
}
const expect0 = { action: "publish" as const, slotKey: "hero.ring", targetVersionId: "v_2", contentHash: hash, generation: 3, environment: "ci", now, nonceUsed: false };
const code = (r: ReturnType<typeof verifyApproval>) => (r.ok ? "OK" : r.code);

describe("發布核定", () => {
  it("有效核定通過", () => {
    expect(code(verifyApproval(signed(), key, expect0))).toBe("OK");
  });

  it("未設定公鑰時一律拒絕（fail-closed）", () => {
    expect(loadApprovalPublicKey(undefined)).toBeNull();
    expect(code(verifyApproval(signed(), null, expect0))).toBe(ApprovalErrorCode.NOT_CONFIGURED);
  });

  it("其他金鑰簽的（偽造）被拒絕", () => {
    const other = generateKeyPairSync("ed25519").privateKey;
    expect(code(verifyApproval(signed({}, other), key, expect0))).toBe(ApprovalErrorCode.BAD_SIGNATURE);
  });

  it("簽完後竄改任何欄位都被拒絕", () => {
    const a = signed();
    expect(code(verifyApproval({ ...a, targetVersionId: "v_3" }, key, { ...expect0, targetVersionId: "v_3" }))).toBe(ApprovalErrorCode.BAD_SIGNATURE);
    expect(code(verifyApproval({ ...a, approver: "someone" }, key, expect0))).toBe(ApprovalErrorCode.BAD_SIGNATURE);
  });

  it("跨版本使用被拒絕", () => {
    expect(code(verifyApproval(signed(), key, { ...expect0, targetVersionId: "v_9" }))).toBe(ApprovalErrorCode.TARGET_MISMATCH);
  });

  it("發布核定不能拿去回退", () => {
    expect(code(verifyApproval(signed(), key, { ...expect0, action: "rollback" }))).toBe(ApprovalErrorCode.TARGET_MISMATCH);
  });

  it("核定後版本內容被改，核定失效", () => {
    expect(code(verifyApproval(signed(), key, { ...expect0, contentHash: "d".repeat(64) }))).toBe(ApprovalErrorCode.STALE_CONTENT);
  });

  it("重播被拒絕", () => {
    expect(code(verifyApproval(signed(), key, { ...expect0, nonceUsed: true }))).toBe(ApprovalErrorCode.REPLAYED);
  });

  it("過期、有效期過長、未來簽發都被拒絕", () => {
    expect(code(verifyApproval(signed(), key, { ...expect0, now: new Date("2026-12-11T07:00:01Z") }))).toBe(ApprovalErrorCode.EXPIRED);
    const tooLong = signed({ expiresAt: new Date(Date.parse("2026-12-10T07:00:00Z") + APPROVAL_MAX_TTL_MS + 1000).toISOString() });
    expect(code(verifyApproval(tooLong, key, expect0))).toBe(ApprovalErrorCode.EXPIRED);
    const future = signed({ issuedAt: "2026-12-10T09:00:00.000Z", expiresAt: "2026-12-11T09:00:00.000Z" });
    expect(code(verifyApproval(future, key, expect0))).toBe(ApprovalErrorCode.EXPIRED);
  });

  it("格式錯誤被拒絕", () => {
    expect(code(verifyApproval({ ...signed(), extra: 1 }, key, expect0))).toBe(ApprovalErrorCode.MALFORMED);
    expect(code(verifyApproval("not-an-object", key, expect0))).toBe(ApprovalErrorCode.MALFORMED);
  });

  it("G1 重現：移動欄位邊界（decisionRef／approver 換行）不能保留簽章", () => {
    const LF = String.fromCharCode(10);
    const a = signed({ decisionRef: "WO-1", approver: "director" });
    // 舊版以換行串接時，把 approver 搬進 decisionRef 後簽章仍成立；新版一律拒絕
    expect(code(verifyApproval({ ...a, decisionRef: "WO-1" + LF + "director", approver: "x" }, key, expect0)))
      .toBe(ApprovalErrorCode.MALFORMED);
    expect(code(verifyApproval({ ...a, decisionRef: "WO-", approver: "1director" }, key, expect0)))
      .toBe(ApprovalErrorCode.BAD_SIGNATURE);
  });

  it("文字欄位含 CR／LF 或控制字元一律拒絕", () => {
    for (const c of [0x0a, 0x0d, 0x00, 0x7f, 0x85, 0x2028, 0x2029]) {
      const bad = "a" + String.fromCharCode(c) + "b";
      expect(code(verifyApproval({ ...signed(), decisionRef: bad }, key, expect0))).toBe(ApprovalErrorCode.MALFORMED);
      expect(code(verifyApproval({ ...signed(), approver: bad }, key, expect0))).toBe(ApprovalErrorCode.MALFORMED);
    }
  });

  it("簽章訊息為無歧義編碼：不同欄位切分必得不同訊息", () => {
    const base = { ...signed() } as Record<string, unknown>;
    delete base.signature;
    const m1 = approvalMessage({ ...(base as Omit<Approval, "signature">), decisionRef: "ab", approver: "c" });
    const m2 = approvalMessage({ ...(base as Omit<Approval, "signature">), decisionRef: "a", approver: "bc" });
    expect(m1).not.toBe(m2);
  });

  it("伺服器時間無效時拒絕", () => {
    expect(code(verifyApproval(signed(), key, { ...expect0, now: new Date(Number.NaN) }))).toBe(ApprovalErrorCode.CLOCK_INVALID);
  });

  it("時鐘容差：簽發時間最多可比伺服器快 5 分鐘", () => {
    const ok = signed({ issuedAt: "2026-12-10T08:04:59.000Z", expiresAt: "2026-12-11T08:00:00.000Z" });
    expect(code(verifyApproval(ok, key, expect0))).toBe("OK");
    const tooEarly = signed({ issuedAt: "2026-12-10T08:05:01.000Z", expiresAt: "2026-12-11T08:00:00.000Z" });
    expect(code(verifyApproval(tooEarly, key, expect0))).toBe(ApprovalErrorCode.EXPIRED);
  });

  it("公鑰表中格式錯誤或非 Ed25519 的列被略過（fail-closed）", () => {
    const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey.export({ type: "spki", format: "pem" }).toString();
    expect(buildKeyring([row({ publicKey: "not-a-key" }), row({ keyId: "key-rsa", publicKey: rsa })]).size).toBe(0);
    expect(code(verifyApproval(signed(), buildKeyring([]), expect0))).toBe(ApprovalErrorCode.NOT_CONFIGURED);
  });

  it("公鑰也接受 base64 DER，且拒絕非 Ed25519", () => {
    const der = publicKey.export({ type: "spki", format: "der" }).toString("base64");
    expect(code(verifyApproval(signed(), buildKeyring([row({ publicKey: der })]), expect0))).toBe("OK");
    const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey.export({ type: "spki", format: "pem" }).toString();
    expect(() => loadApprovalPublicKey(rsa)).toThrow();
  });
});

describe("G2-R2：核定綁定世代／環境與公鑰輪換", () => {
  it("版位已再發布過（世代不同）→ 舊核定失效", () => {
    expect(code(verifyApproval(signed(), key, { ...expect0, generation: 4 }))).toBe(ApprovalErrorCode.STALE_GENERATION);
  });
  it("跨環境使用被拒絕", () => {
    expect(code(verifyApproval(signed(), key, { ...expect0, environment: "production" }))).toBe(ApprovalErrorCode.WRONG_ENVIRONMENT);
  });
  it("世代、環境、keyId 都在簽章內：竄改即簽章無效", () => {
    const a = signed();
    expect(code(verifyApproval({ ...a, generation: 4 }, key, { ...expect0, generation: 4 }))).toBe(ApprovalErrorCode.BAD_SIGNATURE);
    expect(code(verifyApproval({ ...a, environment: "staging" }, key, { ...expect0, environment: "staging" }))).toBe(ApprovalErrorCode.BAD_SIGNATURE);
    const two = buildKeyring([row(), row({ keyId: "key-2" })]);
    expect(code(verifyApproval({ ...a, keyId: "key-2" }, two, expect0))).toBe(ApprovalErrorCode.BAD_SIGNATURE);
  });
  it("未知、尚未啟用、已退役、已撤銷的鑰匙不能簽新核定", () => {
    expect(code(verifyApproval(signed({ keyId: "key-x" }), key, expect0))).toBe(ApprovalErrorCode.KEY_UNKNOWN);
    expect(code(verifyApproval(signed(), buildKeyring([row({ activatedAt: new Date("2026-12-10T07:30:00Z") })]), expect0))).toBe(ApprovalErrorCode.KEY_UNKNOWN);
    expect(code(verifyApproval(signed(), buildKeyring([row({ retiredAt: new Date("2026-12-10T07:59:00Z") })]), expect0))).toBe(ApprovalErrorCode.KEY_UNKNOWN);
    expect(code(verifyApproval(signed(), buildKeyring([row({ revokedAt: new Date("2026-12-10T07:59:00Z") })]), expect0))).toBe(ApprovalErrorCode.KEY_UNKNOWN);
  });
  it("歷史重驗：退役鑰匙仍可驗退役前簽的核定（即使現在已過期）；撤銷的鑰匙一律不可信", () => {
    const a = signed();
    const stored = { ...a, issuedAt: new Date(a.issuedAt), expiresAt: new Date(a.expiresAt) };
    const retired = buildKeyring([row({ retiredAt: new Date("2026-12-10T07:30:00Z") })]);
    expect(verifyStoredApprovalSignature(stored, retired)).toBe(true);
    const retiredBefore = buildKeyring([row({ retiredAt: new Date("2026-12-10T06:00:00Z") })]);
    expect(verifyStoredApprovalSignature(stored, retiredBefore)).toBe(false);
    const revoked = buildKeyring([row({ revokedAt: new Date("2026-12-20T00:00:00Z") })]);
    expect(verifyStoredApprovalSignature(stored, revoked)).toBe(false);
    expect(verifyStoredApprovalSignature({ ...stored, contentHash: "d".repeat(64) }, key)).toBe(false);
  });
});
