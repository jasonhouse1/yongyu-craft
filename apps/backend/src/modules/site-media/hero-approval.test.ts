import { generateKeyPairSync, sign } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  APPROVAL_MAX_TTL_MS,
  ApprovalErrorCode,
  approvalMessage,
  loadApprovalPublicKey,
  verifyApproval,
  type Approval,
} from "./hero-approval";

const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const pem = publicKey.export({ type: "spki", format: "pem" }).toString();
const key = loadApprovalPublicKey(pem);
const now = new Date("2026-12-10T08:00:00Z");
const hash = "c".repeat(64);

function signed(over: Partial<Omit<Approval, "signature">> = {}, signer = privateKey): Approval {
  const unsigned = {
    action: "publish" as const,
    slotKey: "hero.ring",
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
const expect0 = { action: "publish" as const, slotKey: "hero.ring", targetVersionId: "v_2", contentHash: hash, now, nonceUsed: false };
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

  it("公鑰也接受 base64 DER，且拒絕非 Ed25519", () => {
    const der = publicKey.export({ type: "spki", format: "der" }).toString("base64");
    expect(code(verifyApproval(signed(), loadApprovalPublicKey(der), expect0))).toBe("OK");
    const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey.export({ type: "spki", format: "pem" }).toString();
    expect(() => loadApprovalPublicKey(rsa)).toThrow();
  });
});
