// WO-H02-K06-IDENTITY-01 · H02-G: service tokens for the hero entry programs (isolated MVP; not mounted in production).
//
// Trust boundary (hero-slot R6 §3):
//   - only H02 holds the signing private key (deployment secret; never in the database, never in the business back office);
//   - one step-up grant (passkey-confirmed intent for content.hero.publish|rollback|takedown) buys exactly one token;
//     the database consumes the grant and records the jti in the same transaction (identity.service_token_issue);
//   - entry programs verify with the public keys from the single trusted source, identity.token_public_keys()
//     (yy_identity_keyread), then consume the jti in their own transaction (r6 site_media_consume_entry_token).
// Token: compact JWS, header {alg:"EdDSA", typ:"JWT", kid}; Ed25519 via node:crypto (no extra dependency).
import { createHash, createPublicKey, sign, verify, type KeyObject } from "node:crypto";
import type pg from "pg";
import { parseGrantId } from "./step-up.service";
import { sha256hex } from "./passkey.service";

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

const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const B64URL_PART = /^[A-Za-z0-9_-]+$/;
const KID = /^h02-[a-z0-9-]{4,32}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const JTI = /^[0-9a-f]{32}$/;
const SUB = /^user:stf_[A-Za-z0-9]{16,32}$/;
const PARAM_KEY = /^[a-z][a-z_]{0,30}$/;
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

const b64url = (b: Buffer) => b.toString("base64url");
const json64 = (o: unknown) => b64url(Buffer.from(JSON.stringify(o), "utf8"));

/** Raw Ed25519 public key (base64url, 43 chars) of a private or public KeyObject */
export function rawPublicKey(key: KeyObject): string {
  const jwk = createPublicKey(key).export({ format: "jwk" }) as { kty?: string; crv?: string; x?: string };
  if (jwk.kty !== "OKP" || jwk.crv !== "Ed25519" || typeof jwk.x !== "string") throw new Error("signing key must be Ed25519");
  return jwk.x;
}

export function signServiceToken(claims: ServiceTokenClaims, kid: string, privateKey: KeyObject): string {
  const input = `${json64({ alg: "EdDSA", typ: "JWT", kid })}.${json64(claims)}`;
  return `${input}.${b64url(sign(null, Buffer.from(input, "ascii"), privateKey))}`;
}

// ── Verification (for the entry programs; H02 provides it with its tests, integration is HOLD) ──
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
 * I-A strict verification (for the entry programs; integration is I-C):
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
  if (!key || key.alg !== "EdDSA" || !TOKEN.test(key.publicKey)) return fail("unknown_key");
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

/** Reads the single trusted public-key source (run as a member of yy_identity_keyread) */
export async function readTokenPublicKeys(db: Pick<pg.Pool, "query">): Promise<PublicKeyRecord[]> {
  const rows = (await db.query(`SELECT * FROM identity.token_public_keys()`)).rows;
  return rows.map((r) => ({ kid: r.kid, alg: r.alg, publicKey: r.public_key, activatedAt: r.activated_at, retiredAt: r.retired_at, revokedAt: r.revoked_at }));
}

// ── Issuing (H02 side) ──
type IssueRow = { ok: boolean; reason: string | null; aud: TokenAudience; env: string; op: TokenOp; req: string; sid: string; sub: string; authAt: number; iat: number; exp: number; jti: string; kid: string };

export interface IdentityServiceTokenStore {
  issue(i: { sessionHash: string; csrfHash: string; grantId: string; op: TokenOp; target: string; params: Record<string, string>; kid: string; publicKey: string }): Promise<IssueRow>;
}

export class PgIdentityServiceTokenStore implements IdentityServiceTokenStore {
  constructor(private readonly db: Pick<pg.Pool, "query">) {}
  async issue(i: Parameters<IdentityServiceTokenStore["issue"]>[0]): Promise<IssueRow> {
    const r = (await this.db.query(`SELECT * FROM identity.service_token_issue($1, $2, $3, $4, $5, $6, $7, $8)`,
      [i.sessionHash, i.csrfHash, i.grantId, i.op, i.target, JSON.stringify(i.params), i.kid, i.publicKey])).rows[0];
    return {
      ok: r?.ok === true, reason: r?.reason ?? null, aud: r?.aud, env: r?.env, op: r?.op, req: r?.req, sid: r?.sid, sub: r?.sub,
      authAt: Number(r?.auth_at), iat: Number(r?.iat), exp: Number(r?.exp), jti: r?.jti, kid: r?.kid,
    };
  }
}

export type SigningKey = { kid: string; privateKey: KeyObject };
export type IssueResult = { ok: true; token: string; jti: string; expiresAt: Date } | { ok: false; reason: string };
/** Signing step, replaceable in tests (I-A: a failure after the database committed must never reuse the grant) */
export type TokenSigner = (claims: ServiceTokenClaims, kid: string, privateKey: KeyObject) => string;

export class StaffServiceTokenService {
  private readonly publicKey: string;
  constructor(private readonly store: IdentityServiceTokenStore, private readonly key: SigningKey, private readonly signer: TokenSigner = signServiceToken) {
    if (!KID.test(key.kid)) throw new Error("signing kid must match h02-<id>");
    this.publicKey = rawPublicKey(key.privateKey); // throws unless Ed25519
  }

  private h(token: unknown): string | null {
    return typeof token === "string" && TOKEN.test(token) ? sha256hex(token) : null;
  }

  /**
   * Exchange one confirmed step-up grant for one signed service token for exactly that operation.
   * I-A: the database commits the consumption and the jti before signing. If anything fails after that commit
   * (digest drift, signer error), the result is "redo_intent": the grant is spent for good (a retry with it is
   * step_up_used) and the staff member has to propose and confirm the operation again. Nothing is retried here.
   */
  async issue(sessionToken: unknown, csrfToken: unknown, grantId: unknown, op: unknown, target: unknown, params: unknown): Promise<IssueResult> {
    const s = this.h(sessionToken), c = this.h(csrfToken), g = parseGrantId(grantId);
    const p = params === undefined || params === null ? {} : params;
    if (!s || !c || !g || typeof op !== "string" || !TOKEN_OPS.includes(op as TokenOp) || typeof target !== "string"
        || target.length < 1 || target.length > 120 || typeof p !== "object" || Array.isArray(p)
        || Object.entries(p).some(([k, v]) => !PARAM_KEY.test(k) || typeof v !== "string")) {
      return { ok: false, reason: "denied" };
    }
    const prm = p as Record<string, string>;
    const r = await this.store.issue({ sessionHash: s, csrfHash: c, grantId: g, op: op as TokenOp, target, params: prm, kid: this.key.kid, publicKey: this.publicKey });
    if (!r.ok) return { ok: false, reason: r.reason ?? "denied" };
    if (r.req !== serviceRequestDigest(op, target, prm) || r.kid !== this.key.kid) return { ok: false, reason: "redo_intent" };
    const claims: ServiceTokenClaims = {
      iss: TOKEN_ISSUER, aud: r.aud, env: r.env, op: r.op, req: r.req, sid: r.sid, sub: r.sub,
      amr: ["webauthn", "uv"], authAt: r.authAt, iat: r.iat, exp: r.exp, jti: r.jti,
    };
    let token: string;
    try {
      token = this.signer(claims, this.key.kid, this.key.privateKey);
    } catch {
      return { ok: false, reason: "redo_intent" };
    }
    return { ok: true, token, jti: r.jti, expiresAt: new Date(r.exp * 1000) };
  }
}
