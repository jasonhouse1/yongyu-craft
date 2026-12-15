// WO-H02-HERO-INTEGRATION-01 · I-A5: a signed-in staff member adds another passkey to their own account
// (isolated MVP; not mounted in production).
//
// Flow: propose "passkey.add_own" (target = own staff id) → H02 confirmation page → passkey step-up → grant id →
// begin (the database consumes the grant and creates a register challenge bound to that grant) → WebAuthn create
// ceremony → finish (session + CSRF are checked before the challenge is consumed; the credential is inserted for the
// session's own staff member only). A cancelled ceremony needs a new step-up; nothing is ever retried with a spent grant.
import { randomBytes } from "node:crypto";
import { generateRegistrationOptions, verifyRegistrationResponse, type PublicKeyCredentialCreationOptionsJSON, type RegistrationResponseJSON } from "@simplewebauthn/server";
import { decodeClientDataJSON, decodeCredentialPublicKey, isoBase64URL } from "@simplewebauthn/server/helpers";
import type pg from "pg";
import { validatePasskeyConfig, type StaffPasskeyConfig } from "./config";
import { SUPPORTED_ALGORITHMS, sha256hex } from "./passkey.service";
import { parseGrantId } from "./step-up.service";

const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const B64URL = /^[A-Za-z0-9_-]{1,2048}$/;
const CHALLENGE_TTL_MS = 5 * 60 * 1000;

export type AddOwnBegin = { ok: true; userHandle: Uint8Array; displayName: string; excludeCredentialIds: string[] } | { ok: false; reason: string };
export type AddOwnFinishInput = {
  sessionHash: string; csrfHash: string; grantId: string; challengeHash: string; credentialId: string; publicKey: Uint8Array;
  algorithm: number; signCount: number; transports: string[]; userVerified: boolean; label: string | null;
};

export interface IdentityOwnPasskeyStore {
  begin(sessionHash: string, csrfHash: string, grantId: string, challengeHash: string): Promise<AddOwnBegin>;
  finish(i: AddOwnFinishInput): Promise<{ ok: boolean; reason: string | null; credentialPk: string | null }>;
  abort(sessionHash: string, csrfHash: string, grantId: string, challengeHash: string, reason: "verification_failed" | "response_malformed"): Promise<void>;
}

export class PgIdentityOwnPasskeyStore implements IdentityOwnPasskeyStore {
  constructor(private readonly db: Pick<pg.Pool, "query">) {}
  async begin(h: string, c: string, g: string, ch: string): Promise<AddOwnBegin> {
    const r = (await this.db.query(`SELECT * FROM identity.passkey_add_own_begin($1, $2, $3, $4)`, [h, c, g, ch])).rows[0];
    return r?.ok
      ? { ok: true, userHandle: new Uint8Array(r.user_handle), displayName: r.display_name, excludeCredentialIds: r.exclude_credential_ids ?? [] }
      : { ok: false, reason: r?.reason ?? "no_result" };
  }
  async finish(i: AddOwnFinishInput) {
    const r = (await this.db.query(`SELECT * FROM identity.passkey_add_own_finish($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [i.sessionHash, i.csrfHash, i.grantId, i.challengeHash, i.credentialId, Buffer.from(i.publicKey), i.algorithm, i.signCount,
       i.transports, i.userVerified, i.label])).rows[0];
    return { ok: r?.ok === true, reason: r?.reason ?? null, credentialPk: r?.credential_pk ?? null };
  }
  async abort(h: string, c: string, g: string, ch: string, reason: "verification_failed" | "response_malformed") {
    await this.db.query(`SELECT identity.passkey_add_own_abort($1, $2, $3, $4, $5)`, [h, c, g, ch, reason]);
  }
}

export class OwnPasskeyError extends Error {
  constructor(readonly code: "add_passkey_failed") {
    super(code);
  }
}

export class StaffOwnPasskeyService {
  private readonly cfg: StaffPasskeyConfig;
  constructor(cfg: StaffPasskeyConfig, private readonly store: IdentityOwnPasskeyStore) {
    this.cfg = validatePasskeyConfig(cfg);
  }

  private h(token: unknown): string | null {
    return typeof token === "string" && TOKEN.test(token) ? sha256hex(token) : null;
  }

  async begin(sessionToken: unknown, csrfToken: unknown, grantId: unknown): Promise<PublicKeyCredentialCreationOptionsJSON> {
    const s = this.h(sessionToken), c = this.h(csrfToken), g = parseGrantId(grantId);
    if (!s || !c || !g) throw new OwnPasskeyError("add_passkey_failed");
    const challenge = isoBase64URL.fromBuffer(randomBytes(32));
    const b = await this.store.begin(s, c, g, sha256hex(challenge));
    if (!b.ok) throw new OwnPasskeyError("add_passkey_failed");
    return generateRegistrationOptions({
      rpName: this.cfg.rpName,
      rpID: this.cfg.rpId,
      userName: b.displayName,
      userDisplayName: b.displayName,
      userID: b.userHandle as Uint8Array<ArrayBuffer>,
      challenge: isoBase64URL.toBuffer(challenge),
      timeout: CHALLENGE_TTL_MS,
      attestationType: "none",
      excludeCredentials: b.excludeCredentialIds.map((id) => ({ id })),
      authenticatorSelection: { residentKey: "required", userVerification: "required" },
      supportedAlgorithmIDs: [...SUPPORTED_ALGORITHMS],
    });
  }

  async finish(sessionToken: unknown, csrfToken: unknown, grantId: unknown, response: RegistrationResponseJSON, label?: unknown): Promise<{ credentialPk: string }> {
    const s = this.h(sessionToken), c = this.h(csrfToken), g = parseGrantId(grantId);
    if (!s || !c || !g) throw new OwnPasskeyError("add_passkey_failed");
    const raw = response?.response?.clientDataJSON;
    let challenge: string | null = null;
    try {
      const cd = typeof raw === "string" && B64URL.test(raw) ? decodeClientDataJSON(raw) : null;
      if (cd && cd.type === "webauthn.create" && cd.crossOrigin !== true && typeof cd.challenge === "string" && B64URL.test(cd.challenge)) challenge = cd.challenge;
    } catch {
      challenge = null;
    }
    if (!challenge) throw new OwnPasskeyError("add_passkey_failed");
    const challengeHash = sha256hex(challenge);
    let info;
    try {
      const v = await verifyRegistrationResponse({
        response,
        expectedChallenge: challenge,
        expectedOrigin: [...this.cfg.origins],
        expectedRPID: this.cfg.rpId,
        requireUserVerification: true,
        supportedAlgorithmIDs: [...SUPPORTED_ALGORITHMS],
      });
      if (!v.verified || !v.registrationInfo.userVerified) throw new Error("not verified");
      info = v.registrationInfo;
    } catch {
      await this.store.abort(s, c, g, challengeHash, "verification_failed");
      throw new OwnPasskeyError("add_passkey_failed");
    }
    const alg = decodeCredentialPublicKey(info.credential.publicKey).get(3 as never) as unknown;
    const r = await this.store.finish({
      sessionHash: s, csrfHash: c, grantId: g, challengeHash,
      credentialId: info.credential.id,
      publicKey: info.credential.publicKey,
      algorithm: typeof alg === "number" ? alg : 0,
      signCount: info.credential.counter,
      transports: (info.credential.transports ?? []).filter((t) => /^[a-z-]{2,20}$/.test(t)).slice(0, 8),
      userVerified: info.userVerified,
      label: typeof label === "string" ? label.slice(0, 60) : null,
    });
    if (!r.ok || !r.credentialPk) throw new OwnPasskeyError("add_passkey_failed");
    return { credentialPk: r.credentialPk };
  }
}
