// WO-H02-K06-IDENTITY-01 · H02-G: service tokens for the hero entry programs (isolated MVP; not mounted in production).
//
// Trust boundary (hero-slot R6 §3):
//   - only H02 holds the signing private key (deployment secret; never in the database, never in the business back office);
//   - one step-up grant (passkey-confirmed intent for content.hero.publish|rollback|takedown) buys exactly one token;
//     the database consumes the grant and records the jti in the same transaction (identity.service_token_issue);
//   - entry programs verify with the public keys from the single trusted source, identity.token_public_keys()
//     (yy_identity_keyread), then consume the jti in their own transaction (r6 site_media_consume_entry_token).
// Token: compact JWS, header {alg:"EdDSA", typ:"JWT", kid}; Ed25519 via node:crypto (no extra dependency).
// WO-H02-HERO-INTEGRATION-01 A: verification lives in ./token-verify (pure, node:crypto only) so the entry programs
// never depend on signing or step-up/passkey code. Re-exported here unchanged for H02 and its tests.
import { createPublicKey, sign, type KeyObject } from "node:crypto";
import type pg from "pg";
import { parseGrantId } from "./step-up.service";
import { sha256hex } from "./passkey.service";
import {
  b64url, json64, KID, serviceRequestDigest, TOKEN43 as TOKEN, TOKEN_ISSUER, TOKEN_OPS,
  type ServiceTokenClaims, type TokenAudience, type TokenOp,
} from "./token-verify";

export {
  audienceOf, readTokenPublicKeys, serviceRequestDigest, TOKEN_ISSUER, TOKEN_OPS, TOKEN_TTL_SECONDS, verifyServiceToken,
} from "./token-verify";
export type { PublicKeyRecord, ServiceTokenClaims, TokenAudience, TokenOp, VerifyExpectation, VerifyResult } from "./token-verify";

const PARAM_KEY = /^[a-z][a-z_]{0,30}$/;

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
