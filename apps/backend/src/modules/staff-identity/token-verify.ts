// WO-H02-HERO-INTEGRATION-01 A (ruling 7773703488): pure verification half of the H02 service tokens.
//
// Split out of service-token.ts so the standalone hero entry programs depend on verification only:
//   - no signing, no issuing store, no step-up / passkey / WebAuthn code, no database driver;
//   - the only import is node:crypto (enforced by h02-import-guard.mjs rule 5, resolved + transitive);
//   - the code below is moved verbatim from service-token.ts (same checks, same order, same reasons);
//     service-token.ts re-exports these symbols, so H02 and its tests keep using the very same functions.
// Token: compact JWS, header {alg:"EdDSA", typ:"JWT", kid}; Ed25519 via node:crypto.
import { createHash, createPublicKey, verify, type KeyObject } from "node:crypto";

export const TOKEN_ISSUER = "h02-identity";
export const TOKEN_TTL_SECONDS = 60;
export type TokenOp = "publish" | "rollback" | "takedown";
export type TokenAudience = "media-publish-service" | "media-takedown-service";
export const TOKEN_OPS: readonly TokenOp[] = Object.freeze(["publish", "rollback", "takedown"]);
export const audienceOf = (op: TokenOp): TokenAudience => (op === "takedown" ? "media-takedown-service" : "media-publish-service");

export type ServiceTokenClaims = {
  iss: typeof TOKEN_ISSUER;
  aud: TokenAudience;
  env: string;
  op: TokenOp;
  req: string; // serviceRequestDigest(op, target, params)
  sid: string; // sha256 of the H02 session hash (never the session value)
  sub: string; // user:stf_…
  amr: string[];
  authAt: number; // passkey step-up confirmation time (epoch seconds)
  iat: number;
  exp: number;
  jti: string;
};

/** 43-char base64url value (raw Ed25519 public key; also the H02 session/CSRF token shape) */
export const TOKEN43 = /^[A-Za-z0-9_-]{43}$/;
const B64URL_PART = /^[A-Za-z0-9_-]+$/;
export const KID = /^h02-[a-z0-9-]{4,32}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const JTI = /^[0-9a-f]{32}$/;
const SUB = /^user:stf_[A-Za-z0-9]{16,32}$/;
const ENV = /^[a-z][a-z0-9_-]{1,30}$/;
/** I-A: the exact claim set, in the order the issuer serializes it (the encoding itself is checked byte for byte) */
const CLAIM_KEYS = ["iss", "aud", "env", "op", "req", "sid", "sub", "amr", "authAt", "iat", "exp", "jti"] as const;
const AMR = ["webauthn", "uv"] as const;

/**
 * Request digest v1 — identical to identity.service_request_digest_v1:
 * sha256("yy-h02-req/v1\n" + for each field sorted by key (byte order): key "=" utf8ByteLength ":" value "\n"),
 * fields = op, target, and every param as "p.<key>". Entry programs recompute it from their own request.
 */
export function serviceRequestDigest(op: string, target: string, params: Record<string, string>): string {
  const fields: [string, string][] = [["op", op], ["target", target], ...Object.entries(params).map(([k, v]) => [`p.${k}`, v] as [string, string])];
  fields.sort(([a], [b]) => Buffer.compare(Buffer.from(a, "utf8"), Buffer.from(b, "utf8")));
  const body = fields.map(([k, v]) => `${k}=${Buffer.byteLength(v, "utf8")}:${v}\n`).join("");
  return createHash("sha256").update(`yy-h02-req/v1\n${body}`, "utf8").digest("hex");
}

export const b64url = (b: Buffer) => b.toString("base64url");
/** Canonical JWS segment: base64url of JSON.stringify (the issuer's exact bytes) */
export const json64 = (o: unknown) => b64url(Buffer.from(JSON.stringify(o), "utf8"));

export type PublicKeyRecord = { kid: string; alg: string; publicKey: string; activatedAt: Date; retiredAt: Date | null; revokedAt: Date | null };
export type VerifyExpectation = {
  aud: TokenAudience;
  env: string;
  op: TokenOp; // the operation the entry program is about to execute
  req: string; // the entry program's own serviceRequestDigest of the request it is about to execute
  nowMs?: number;
  iatSkewSeconds?: number; // tolerance for an issuer clock slightly ahead, default 5 (exp has no grace at all)
  maxAuthAgeSeconds?: number; // step-up freshness, default 600 (hero R6: 10 minutes)
};
export type VerifyResult = { ok: true; claims: ServiceTokenClaims } | { ok: false; reason: string };

const decode = (part: string): unknown => JSON.parse(Buffer.from(part, "base64url").toString("utf8"));

/**
 * I-A strict verification (for the entry programs):
 *   - encoding: three base64url parts; header and payload must be byte-identical to the issuer's canonical JSON
 *     (exact key sets and order, no duplicate keys, no whitespace, no unknown members);
 *   - key: known kid, EdDSA, not revoked, activated at or before iat, and if retired, iat before retirement;
 *   - claims: iss, aud, env, op (as expected AND allowed for aud), personal sub, req match, amr exactly webauthn+uv,
 *     0 < exp - iat ≤ 60, strict expiry (now < exp, no grace), iat at most iatSkewSeconds ahead, step-up fresh.
 * jti one-time use is enforced by the entry program's database, not here.
 */
export function verifyServiceToken(token: unknown, keys: readonly PublicKeyRecord[], x: VerifyExpectation): VerifyResult {
  const fail = (reason: string): VerifyResult => ({ ok: false, reason });
  if (typeof token !== "string" || token.length > 2048) return fail("malformed");
  const parts = token.split(".");
  if (parts.length !== 3 || !parts.every((p) => B64URL_PART.test(p))) return fail("malformed");
  let header: unknown, payload: unknown;
  try {
    header = decode(parts[0]);
    payload = decode(parts[1]);
  } catch {
    return fail("malformed");
  }
  if (!header || typeof header !== "object" || Array.isArray(header)) return fail("bad_header");
  const hd = header as Record<string, unknown>;
  if (hd.alg !== "EdDSA" || hd.typ !== "JWT" || typeof hd.kid !== "string" || !KID.test(hd.kid)
      || parts[0] !== json64({ alg: "EdDSA", typ: "JWT", kid: hd.kid })) {
    return fail("bad_header");
  }
  const key = keys.find((k) => k.kid === hd.kid);
  if (!key || key.alg !== "EdDSA" || !TOKEN43.test(key.publicKey)) return fail("unknown_key");
  let pub: KeyObject;
  try {
    pub = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: key.publicKey }, format: "jwk" });
  } catch {
    return fail("unknown_key");
  }
  if (!verify(null, Buffer.from(`${parts[0]}.${parts[1]}`, "ascii"), pub, Buffer.from(parts[2], "base64url"))) return fail("bad_signature");
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return fail("bad_claims");
  const c = payload as Record<string, unknown>;
  if (Object.keys(c).length !== CLAIM_KEYS.length || !CLAIM_KEYS.every((k) => Object.prototype.hasOwnProperty.call(c, k))) return fail("bad_claims");
  if (parts[1] !== json64(Object.fromEntries(CLAIM_KEYS.map((k) => [k, c[k]])))) return fail("bad_claims");
  if (!Number.isSafeInteger(c.iat) || !Number.isSafeInteger(c.exp) || !Number.isSafeInteger(c.authAt)) return fail("bad_claims");
  const iat = c.iat as number, exp = c.exp as number, authAt = c.authAt as number;
  if (iat <= 0 || authAt <= 0) return fail("bad_claims");
  if (key.revokedAt) return fail("key_revoked");
  if (Math.floor(key.activatedAt.getTime() / 1000) > iat || (key.retiredAt && iat * 1000 >= key.retiredAt.getTime())) return fail("key_not_valid_at_iat");
  if (c.iss !== TOKEN_ISSUER) return fail("bad_issuer");
  if (c.aud !== x.aud) return fail("bad_audience");
  if (typeof c.env !== "string" || !ENV.test(c.env) || c.env !== x.env) return fail("bad_env");
  if (typeof c.op !== "string" || !TOKEN_OPS.includes(c.op as TokenOp) || c.op !== x.op || audienceOf(c.op as TokenOp) !== c.aud) return fail("bad_op");
  if (typeof c.sub !== "string" || !SUB.test(c.sub)) return fail("bad_subject");
  if (!Array.isArray(c.amr) || c.amr.length !== AMR.length || !AMR.every((m, i) => (c.amr as unknown[])[i] === m)) return fail("bad_amr");
  if (typeof c.jti !== "string" || !JTI.test(c.jti) || typeof c.sid !== "string" || !HEX64.test(c.sid)) return fail("bad_claims");
  if (typeof c.req !== "string" || !HEX64.test(c.req) || c.req !== x.req) return fail("request_mismatch");
  if (exp <= iat || exp - iat > TOKEN_TTL_SECONDS) return fail("bad_lifetime");
  const now = Math.floor((x.nowMs ?? Date.now()) / 1000);
  if (now >= exp) return fail("expired");
  if (iat > now + (x.iatSkewSeconds ?? 5)) return fail("not_yet_valid");
  if (authAt > iat || now - authAt > (x.maxAuthAgeSeconds ?? 600)) return fail("step_up_stale");
  return { ok: true, claims: c as unknown as ServiceTokenClaims };
}

/** Minimal query surface (structural; keeps this module free of any database driver import) */
export type KeyReadQueryable = { query(sql: string): Promise<{ rows: Record<string, unknown>[] }> };

/** Reads the single trusted public-key source (run as a member of yy_identity_keyread) */
export async function readTokenPublicKeys(db: KeyReadQueryable): Promise<PublicKeyRecord[]> {
  const rows = (await db.query(`SELECT * FROM identity.token_public_keys()`)).rows;
  return rows.map((r) => ({
    kid: r.kid as string, alg: r.alg as string, publicKey: r.public_key as string,
    activatedAt: r.activated_at as Date, retiredAt: (r.retired_at ?? null) as Date | null, revokedAt: (r.revoked_at ?? null) as Date | null,
  }));
}
