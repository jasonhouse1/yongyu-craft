// H02-G unit acceptance: request digest, JWS signing/verification rules, issuing-service input policy (no database).
// Database-side grant consumption, jti recording and the public-key source are verified on real PostgreSQL
// by prisma/staff-identity/h02-g-acceptance.ts.
import { createHash, generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  StaffServiceTokenService, rawPublicKey, serviceRequestDigest, signServiceToken, verifyServiceToken,
  type IdentityServiceTokenStore, type PublicKeyRecord, type ServiceTokenClaims, type VerifyExpectation,
} from "./service-token";

const TOK = "S".repeat(43);
const CSRF = "C".repeat(43);
const NOW = Date.UTC(2026, 11, 11, 12, 0, 0);
const T = Math.floor(NOW / 1000);
const kp = () => generateKeyPairSync("ed25519").privateKey;
const K1 = kp(), K2 = kp();
const REQ = serviceRequestDigest("publish", "home", { version: "3", nonce: "n1" });
const key = (kid: string, k = K1, o: Partial<PublicKeyRecord> = {}): PublicKeyRecord =>
  ({ kid, alg: "EdDSA", publicKey: rawPublicKey(k), activatedAt: new Date(NOW - 86_400_000), retiredAt: null, revokedAt: null, ...o });
const claims = (o: Partial<ServiceTokenClaims> = {}): ServiceTokenClaims => ({
  iss: "h02-identity", aud: "media-publish-service", env: "ci", op: "publish", req: REQ, sid: "a".repeat(64),
  sub: "user:stf_aaaaaaaaaaaaaaaa", amr: ["webauthn", "uv"], authAt: T - 30, iat: T - 5, exp: T + 55, jti: "b".repeat(32), ...o,
});
const X: VerifyExpectation = { aud: "media-publish-service", env: "ci", op: "publish", req: REQ, nowMs: NOW };
/** Signs arbitrary header/payload text (to build validly signed but non-canonical tokens) */
const signRaw = (header: string, payload: string, k: KeyObject = K1) => {
  const input = `${Buffer.from(header).toString("base64url")}.${Buffer.from(payload).toString("base64url")}`;
  return `${input}.${sign(null, Buffer.from(input, "ascii"), k).toString("base64url")}`;
};
const HDR = JSON.stringify({ alg: "EdDSA", typ: "JWT", kid: "h02-key1" });
const tamper = (tok: string, f: (c: Record<string, unknown>) => void) => {
  const [h, p, s] = tok.split(".");
  const c = JSON.parse(Buffer.from(p, "base64url").toString());
  f(c);
  return [h, Buffer.from(JSON.stringify(c)).toString("base64url"), s].join(".");
};

describe("serviceRequestDigest (must equal identity.service_request_digest_v1)", () => {
  it("is length-prefixed, byte-order sorted, and independent of param insertion order", () => {
    const manual = createHash("sha256").update("yy-h02-req/v1\nop=7:publish\np.nonce=2:n1\np.version=1:3\ntarget=4:home\n").digest("hex");
    expect(serviceRequestDigest("publish", "home", { version: "3", nonce: "n1" })).toBe(manual);
    expect(serviceRequestDigest("publish", "home", { nonce: "n1", version: "3" })).toBe(manual);
  });
  it("binds every field: op, target, keys and values (UTF-8 byte length)", () => {
    const base = serviceRequestDigest("publish", "home", { reason: "a" });
    expect(new Set([base, serviceRequestDigest("rollback", "home", { reason: "a" }), serviceRequestDigest("publish", "home2", { reason: "a" }),
      serviceRequestDigest("publish", "home", { reasons: "a" }), serviceRequestDigest("publish", "home", { reason: "a\nb=1:c" }),
      serviceRequestDigest("publish", "home", { reason: "é" })]).size).toBe(6);
  });
});

describe("verifyServiceToken", () => {
  const good = signServiceToken(claims(), "h02-key1", K1);
  const keys = [key("h02-key1")];
  it("accepts a well-formed token", () => {
    expect(verifyServiceToken(good, keys, X)).toEqual({ ok: true, claims: claims() });
  });
  it("rejects malformed tokens, foreign headers and alg confusion", () => {
    expect(verifyServiceToken("a.b", keys, X).ok).toBe(false);
    expect(verifyServiceToken(good + "x".repeat(2048), keys, X)).toEqual({ ok: false, reason: "malformed" });
    const [, p, s] = good.split(".");
    for (const h of [{ alg: "none", typ: "JWT", kid: "h02-key1" }, { alg: "EdDSA", typ: "JWT", kid: "h02-key1", jku: "https://evil" }, { alg: "HS256", typ: "JWT", kid: "h02-key1" }]) {
      expect(verifyServiceToken(`${Buffer.from(JSON.stringify(h)).toString("base64url")}.${p}.${s}`, keys, X)).toEqual({ ok: false, reason: "bad_header" });
    }
  });
  it("rejects a wrong or unknown key and any payload change", () => {
    expect(verifyServiceToken(signServiceToken(claims(), "h02-key1", K2), keys, X)).toEqual({ ok: false, reason: "bad_signature" });
    expect(verifyServiceToken(signServiceToken(claims(), "h02-key9", K1), keys, X)).toEqual({ ok: false, reason: "unknown_key" });
    expect(verifyServiceToken(tamper(good, (c) => { c.sub = "user:stf_bbbbbbbbbbbbbbbb"; }), keys, X)).toEqual({ ok: false, reason: "bad_signature" });
  });
  it("applies the key lifecycle at iat: revoked never, retired only for tokens issued before retirement", () => {
    expect(verifyServiceToken(good, [key("h02-key1", K1, { revokedAt: new Date(NOW - 3_600_000) })], X)).toEqual({ ok: false, reason: "key_revoked" });
    expect(verifyServiceToken(good, [key("h02-key1", K1, { retiredAt: new Date((T - 10) * 1000) })], X)).toEqual({ ok: false, reason: "key_not_valid_at_iat" });
    expect(verifyServiceToken(good, [key("h02-key1", K1, { retiredAt: new Date((T - 1) * 1000) })], X).ok).toBe(true);
    expect(verifyServiceToken(good, [key("h02-key1", K1, { activatedAt: new Date(NOW) })], X)).toEqual({ ok: false, reason: "key_not_valid_at_iat" });
  });
  it("binds issuer, audience, environment, operation, subject and request", () => {
    const v = (o: Partial<ServiceTokenClaims>, x = X) => verifyServiceToken(signServiceToken(claims(o), "h02-key1", K1), keys, x);
    expect(v({ iss: "other" as never })).toEqual({ ok: false, reason: "bad_issuer" });
    expect(v({}, { ...X, aud: "media-takedown-service" })).toEqual({ ok: false, reason: "bad_audience" });
    expect(v({ env: "prod" })).toEqual({ ok: false, reason: "bad_env" });
    expect(v({ op: "takedown" })).toEqual({ ok: false, reason: "bad_op" });
    expect(v({ sub: "admin-key:request:1" })).toEqual({ ok: false, reason: "bad_subject" });
    expect(v({}, { ...X, req: serviceRequestDigest("publish", "home", { version: "4", nonce: "n1" }) })).toEqual({ ok: false, reason: "request_mismatch" });
  });
  it("enforces lifetime ≤ 60 s, expiry, future iat and step-up freshness", () => {
    const v = (o: Partial<ServiceTokenClaims>) => verifyServiceToken(signServiceToken(claims(o), "h02-key1", K1), keys, X);
    expect(v({ exp: T + 120 })).toEqual({ ok: false, reason: "bad_lifetime" });
    expect(v({ iat: T - 100, exp: T - 40, authAt: T - 100 })).toEqual({ ok: false, reason: "expired" });
    expect(v({ iat: T + 60, exp: T + 100, authAt: T })).toEqual({ ok: false, reason: "not_yet_valid" });
    // I-A: strict expiry (no grace) and a small forward tolerance only for iat
    expect(v({ iat: T - 60, exp: T, authAt: T - 60 })).toEqual({ ok: false, reason: "expired" });
    expect(v({ iat: T - 59, exp: T + 1, authAt: T - 60 }).ok).toBe(true);
    expect(v({ iat: T + 5, exp: T + 60, authAt: T }).ok).toBe(true);
    expect(v({ iat: T + 6, exp: T + 60, authAt: T }).ok === false).toBe(true);
    expect(v({ authAt: T - 700 })).toEqual({ ok: false, reason: "step_up_stale" });
    expect(v({ authAt: T })).toEqual({ ok: false, reason: "step_up_stale" }); // after iat: impossible
  });
});

describe("verifyServiceToken — I-A strict schema", () => {
  const keys = [key("h02-key1")];
  it("requires amr exactly [webauthn, uv]", () => {
    for (const amr of [[], ["webauthn"], ["uv", "webauthn"], ["webauthn", "uv", "pwd"], "webauthn uv"]) {
      expect(verifyServiceToken(signServiceToken(claims({ amr: amr as never }), "h02-key1", K1), keys, X)).toEqual({ ok: false, reason: "bad_amr" });
    }
  });
  it("requires the expected operation even when the audience allows it", () => {
    const t = signServiceToken(claims(), "h02-key1", K1);
    expect(verifyServiceToken(t, keys, { ...X, op: "rollback" })).toEqual({ ok: false, reason: "bad_op" });
  });
  it("rejects unknown or missing claims, duplicate keys and non-canonical encodings even when validly signed", () => {
    const body = JSON.stringify(claims());
    expect(verifyServiceToken(signServiceToken({ ...claims(), extra: 1 } as never, "h02-key1", K1), keys, X)).toEqual({ ok: false, reason: "bad_claims" });
    const { jti: _jti, ...noJti } = claims();
    expect(verifyServiceToken(signServiceToken(noJti as never, "h02-key1", K1), keys, X)).toEqual({ ok: false, reason: "bad_claims" });
    expect(verifyServiceToken(signRaw(HDR, body.replace('"sub":"user:stf_aaaaaaaaaaaaaaaa"', '"sub":"user:stf_bbbbbbbbbbbbbbbb","sub":"user:stf_aaaaaaaaaaaaaaaa"')), keys, X)).toEqual({ ok: false, reason: "bad_claims" });
    expect(verifyServiceToken(signRaw(HDR, JSON.stringify(claims(), null, 1)), keys, X)).toEqual({ ok: false, reason: "bad_claims" });
    const reordered = JSON.stringify(Object.fromEntries(Object.entries(claims()).reverse()));
    expect(verifyServiceToken(signRaw(HDR, reordered), keys, X)).toEqual({ ok: false, reason: "bad_claims" });
    expect(verifyServiceToken(signRaw(HDR, "[]"), keys, X)).toEqual({ ok: false, reason: "bad_claims" });
    expect(verifyServiceToken(signRaw(HDR, body), keys, X).ok).toBe(true); // the canonical form itself is fine
  });
  it("rejects non-canonical headers and non-JSON parts", () => {
    const body = JSON.stringify(claims());
    expect(verifyServiceToken(signRaw('{"alg":"EdDSA", "typ":"JWT","kid":"h02-key1"}', body), keys, X)).toEqual({ ok: false, reason: "bad_header" });
    expect(verifyServiceToken(signRaw('{"typ":"JWT","alg":"EdDSA","kid":"h02-key1"}', body), keys, X)).toEqual({ ok: false, reason: "bad_header" });
    expect(verifyServiceToken(signRaw("not json", body), keys, X)).toEqual({ ok: false, reason: "malformed" });
  });
  it("rejects non-positive times and bad environments", () => {
    const v = (o: Partial<ServiceTokenClaims>, x = X) => verifyServiceToken(signServiceToken(claims(o), "h02-key1", K1), keys, x);
    expect(v({ authAt: 0 })).toEqual({ ok: false, reason: "bad_claims" });
    expect(v({ iat: 1.5 as never })).toEqual({ ok: false, reason: "bad_claims" });
    expect(v({ env: "CI" }, { ...X, env: "CI" })).toEqual({ ok: false, reason: "bad_env" });
  });
});

describe("StaffServiceTokenService input policy", () => {
  const row = { ok: true, reason: null, aud: "media-publish-service" as const, env: "ci", op: "publish" as const, req: REQ, sid: "a".repeat(64),
    sub: "user:stf_aaaaaaaaaaaaaaaa", authAt: T - 30, iat: T, exp: T + 60, jti: "c".repeat(32), kid: "h02-key1" };
  const spy = (r: object = row) => {
    const calls: unknown[] = [];
    const store: IdentityServiceTokenStore = { async issue(i) { calls.push(i); return { ...row, ...r }; } };
    return { store, calls };
  };
  it("rejects bad input before the database", async () => {
    const { store, calls } = spy();
    const s = new StaffServiceTokenService(store, { kid: "h02-key1", privateKey: K1 });
    for (const a of [[null, CSRF, "1", "publish", "home", {}], [TOK, "x", "1", "publish", "home", {}], [TOK, CSRF, "0", "publish", "home", {}],
      [TOK, CSRF, "1", "delete", "home", {}], [TOK, CSRF, "1", "publish", "", {}], [TOK, CSRF, "1", "publish", "home", { v: 1 }],
      [TOK, CSRF, "1", "publish", "home", { "Bad-Key": "x" }], [TOK, CSRF, "1", "publish", "home", ["x"]]] as [unknown, unknown, unknown, unknown, unknown, unknown][]) {
      expect(await s.issue(a[0], a[1], a[2], a[3], a[4], a[5])).toEqual({ ok: false, reason: "denied" });
    }
    expect(calls).toHaveLength(0);
  });
  it("passes hashes and its own public key, never raw values; signs a verifiable token", async () => {
    const { store, calls } = spy();
    const s = new StaffServiceTokenService(store, { kid: "h02-key1", privateKey: K1 });
    const o = await s.issue(TOK, CSRF, "7", "publish", "home", { version: "3", nonce: "n1" });
    expect(calls[0]).toMatchObject({ grantId: "7", publicKey: rawPublicKey(K1), kid: "h02-key1" });
    expect(JSON.stringify(calls)).not.toContain(TOK);
    expect(JSON.stringify(calls)).not.toContain(CSRF);
    expect(o.ok && verifyServiceToken(o.token, [key("h02-key1")], { ...X, nowMs: (T + 1) * 1000 }).ok).toBe(true);
  });
  it("refuses to sign when the database digest disagrees (redo_intent), and requires an Ed25519 key", async () => {
    const s = new StaffServiceTokenService(spy({ req: "f".repeat(64) }).store, { kid: "h02-key1", privateKey: K1 });
    expect(await s.issue(TOK, CSRF, "7", "publish", "home", { version: "3", nonce: "n1" })).toEqual({ ok: false, reason: "redo_intent" });
    expect(() => new StaffServiceTokenService(spy().store, { kid: "h02-key1", privateKey: generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey })).toThrow();
    expect(() => new StaffServiceTokenService(spy().store, { kid: "bad kid", privateKey: K1 })).toThrow();
  });
});

describe("StaffServiceTokenService — I-A signing failure after the database commit", () => {
  it("returns redo_intent once and never retries the spent grant", async () => {
    const calls: unknown[] = [];
    const store: IdentityServiceTokenStore = {
      async issue(i) {
        calls.push(i);
        return { ok: true, reason: null, aud: "media-publish-service", env: "ci", op: "publish", req: REQ, sid: "a".repeat(64),
          sub: "user:stf_aaaaaaaaaaaaaaaa", authAt: T - 30, iat: T, exp: T + 60, jti: "c".repeat(32), kid: "h02-key1" };
      },
    };
    const s = new StaffServiceTokenService(store, { kid: "h02-key1", privateKey: K1 }, () => { throw new Error("hsm unavailable"); });
    expect(await s.issue(TOK, CSRF, "7", "publish", "home", { version: "3", nonce: "n1" })).toEqual({ ok: false, reason: "redo_intent" });
    expect(calls).toHaveLength(1);
  });
});
