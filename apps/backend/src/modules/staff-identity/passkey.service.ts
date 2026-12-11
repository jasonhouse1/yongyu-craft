// WO-H02-K06-IDENTITY-01 · H02-C: staff passkey registration and verification (isolated MVP; not mounted in production).
//
// Cryptographic verification uses @simplewebauthn/server (D1: version pinned exactly). The database
// (identity.* SECURITY DEFINER functions) enforces atomically: one-time challenges, purpose binding,
// invite authorization, revoked/suspended state, counter rules, and audit.
// Error policy: every failure the caller sees is the same PasskeyError("registration_failed" | "authentication_failed").
// Detailed reasons are only written to the identity audit, so account existence, revocation or suspension state never leaks.
import { createHash, randomBytes } from "node:crypto";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { decodeClientDataJSON, decodeCredentialPublicKey, isoBase64URL } from "@simplewebauthn/server/helpers";
import { validatePasskeyConfig, type StaffPasskeyConfig } from "./config";

/** Allowed algorithms (WO H02-C): ES256, EdDSA, RS256 */
export const SUPPORTED_ALGORITHMS = [-7, -8, -257] as const;
const CHALLENGE_TTL_MS = 5 * 60 * 1000;

export type RegistrationBegin =
  | { ok: false }
  | { ok: true; staffId: string; userHandle: Uint8Array; displayName: string; excludeCredentialIds: string[] };
export type FinishResult = { ok: false; reason: string } | { ok: true; staffId: string; credentialPk: string; sessionExpiresAt?: Date };
export type StoredCredential = { publicKey: Uint8Array; signCount: number; transports: string[] };
export type BurnReason = "verification_failed" | "counter_regression" | "credential_unknown" | "response_malformed";

/** The identity.* functions as seen through the svc connection (see pg-store.ts) */
export interface IdentityPasskeyStore {
  registrationBegin(tokenHash: string, challengeHash: string): Promise<RegistrationBegin>;
  registrationFinish(input: {
    challengeHash: string;
    tokenHash: string;
    credentialId: string;
    publicKey: Uint8Array;
    algorithm: number;
    signCount: number;
    transports: string[];
    userVerified: boolean;
    label: string | null;
  }): Promise<FinishResult>;
  loginBegin(challengeHash: string, bindingHash: string): Promise<boolean>;
  loginCredential(credentialId: string): Promise<StoredCredential | null>;
  loginFinish(input: {
    challengeHash: string;
    bindingHash: string;
    credentialId: string;
    newCount: number;
    userVerified: boolean;
    userHandle: Uint8Array | null;
    sessionHash: string;
    csrfHash: string;
  }): Promise<FinishResult>;
  /** E-F01: a failure burn names the flow binding (invite hash / pre-login browser hash); other flows cannot burn the challenge */
  burnChallenge(challengeHash: string, purpose: "register" | "login", bindingHash: string, reason: BurnReason): Promise<void>;
}

/** D-F03 pre-login browser cookie: short-lived, set at login begin, cleared after finish */
export const STAFF_PRELOGIN_COOKIE = "__Host-yy_staff_prelogin";
export const STAFF_PRELOGIN_COOKIE_OPTIONS = Object.freeze({
  httpOnly: true,
  secure: true,
  sameSite: "strict" as const,
  path: "/",
  maxAge: CHALLENGE_TTL_MS,
});
const PRELOGIN_TOKEN = /^[A-Za-z0-9_-]{43}$/;

export class PasskeyError extends Error {
  constructor(readonly code: "registration_failed" | "authentication_failed" | "unavailable") {
    super(code);
  }
}

export const sha256hex = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
const TOKEN = /^[A-Za-z0-9_-]{43,128}$/; // invite token: at least 32 bytes of base64url
const B64URL = /^[A-Za-z0-9_-]{1,2048}$/;

/** Issued at login (H02-D): the session id goes into an HttpOnly cookie, the CSRF token to the frontend; only their SHA-256 is stored */
export type StaffSessionGrant = { token: string; csrfToken: string; expiresAt: Date };

/** Invite token: 32 random bytes as base64url; only its SHA-256 is stored */
export function newEnrollmentToken(): { token: string; tokenHash: string } {
  const token = isoBase64URL.fromBuffer(randomBytes(32));
  return { token, tokenHash: sha256hex(token) };
}

function challengeOf(clientDataJSON: unknown, expectedType: string): string | null {
  if (typeof clientDataJSON !== "string" || !B64URL.test(clientDataJSON)) return null;
  try {
    const cd = decodeClientDataJSON(clientDataJSON);
    if (cd.type !== expectedType || cd.crossOrigin === true) return null;
    return typeof cd.challenge === "string" && B64URL.test(cd.challenge) ? cd.challenge : null;
  } catch {
    return null;
  }
}

export class StaffPasskeyService {
  private readonly cfg: StaffPasskeyConfig;

  constructor(cfg: StaffPasskeyConfig, private readonly store: IdentityPasskeyStore) {
    this.cfg = validatePasskeyConfig(cfg);
  }

  /** Registration begin: must present a valid invite token (controlled invite) */
  async beginRegistration(enrollmentToken: string): Promise<PublicKeyCredentialCreationOptionsJSON> {
    if (typeof enrollmentToken !== "string" || !TOKEN.test(enrollmentToken)) throw new PasskeyError("registration_failed");
    const challenge = isoBase64URL.fromBuffer(randomBytes(32));
    const begin = await this.store.registrationBegin(sha256hex(enrollmentToken), sha256hex(challenge));
    if (!begin.ok) throw new PasskeyError("registration_failed");
    return generateRegistrationOptions({
      rpName: this.cfg.rpName,
      rpID: this.cfg.rpId,
      userName: begin.displayName, // display only; no email; the user handle is a random value
      userDisplayName: begin.displayName,
      userID: begin.userHandle as Uint8Array<ArrayBuffer>,
      challenge: isoBase64URL.toBuffer(challenge),
      timeout: CHALLENGE_TTL_MS,
      attestationType: "none",
      excludeCredentials: begin.excludeCredentialIds.map((id) => ({ id })),
      authenticatorSelection: { residentKey: "required", userVerification: "required" },
      supportedAlgorithmIDs: [...SUPPORTED_ALGORITHMS],
    });
  }

  async finishRegistration(enrollmentToken: string, response: RegistrationResponseJSON, label?: string): Promise<{ staffId: string; credentialPk: string }> {
    if (typeof enrollmentToken !== "string" || !TOKEN.test(enrollmentToken)) throw new PasskeyError("registration_failed");
    const challenge = challengeOf(response?.response?.clientDataJSON, "webauthn.create");
    if (!challenge) throw new PasskeyError("registration_failed");
    const challengeHash = sha256hex(challenge);
    let info;
    try {
      const v = await verifyRegistrationResponse({
        response,
        expectedChallenge: challenge, // authoritative check: the database atomically consumes the matching hash
        expectedOrigin: [...this.cfg.origins],
        expectedRPID: this.cfg.rpId,
        requireUserVerification: true,
        supportedAlgorithmIDs: [...SUPPORTED_ALGORITHMS],
      });
      if (!v.verified || !v.registrationInfo.userVerified) throw new Error("not verified");
      info = v.registrationInfo;
    } catch {
      await this.store.burnChallenge(challengeHash, "register", sha256hex(enrollmentToken), "verification_failed");
      throw new PasskeyError("registration_failed");
    }
    const alg = decodeCredentialPublicKey(info.credential.publicKey).get(3 as never) as unknown;
    const r = await this.store.registrationFinish({
      challengeHash,
      tokenHash: sha256hex(enrollmentToken),
      credentialId: info.credential.id,
      publicKey: info.credential.publicKey,
      algorithm: typeof alg === "number" ? alg : 0,
      signCount: info.credential.counter,
      transports: (info.credential.transports ?? []).filter((t) => /^[a-z-]{2,20}$/.test(t)).slice(0, 8),
      userVerified: info.userVerified,
      label: typeof label === "string" ? label.slice(0, 60) : null,
    });
    if (!r.ok) throw new PasskeyError("registration_failed");
    return { staffId: r.staffId, credentialPk: r.credentialPk };
  }

  /**
   * Login begin: usernameless (discoverable credential); no account is specified.
   * D-F03: also returns a fresh pre-login browser token. The HTTP layer puts it in the PRELOGIN cookie; the
   * challenge is bound to its hash, and finishLogin needs the same token (login CSRF / cross-browser completion).
   */
  async beginLogin(): Promise<{ options: PublicKeyCredentialRequestOptionsJSON; preloginToken: string }> {
    const challenge = isoBase64URL.fromBuffer(randomBytes(32));
    const preloginToken = isoBase64URL.fromBuffer(randomBytes(32));
    if (!(await this.store.loginBegin(sha256hex(challenge), sha256hex(preloginToken)))) throw new PasskeyError("unavailable");
    const options = await generateAuthenticationOptions({
      rpID: this.cfg.rpId,
      challenge: isoBase64URL.toBuffer(challenge),
      allowCredentials: [],
      userVerification: "required",
      timeout: CHALLENGE_TTL_MS,
    });
    return { options, preloginToken };
  }

  /** Login finish: returns the verified staff member and credential, and creates the session in the same database transaction (H02-D) */
  async finishLogin(response: AuthenticationResponseJSON, preloginToken: unknown): Promise<{ staffId: string; credentialPk: string; session: StaffSessionGrant }> {
    if (typeof preloginToken !== "string" || !PRELOGIN_TOKEN.test(preloginToken)) throw new PasskeyError("authentication_failed");
    const challenge = challengeOf(response?.response?.clientDataJSON, "webauthn.get");
    if (!challenge || typeof response.id !== "string" || !B64URL.test(response.id)) throw new PasskeyError("authentication_failed");
    const challengeHash = sha256hex(challenge);
    const cred = await this.store.loginCredential(response.id);
    if (!cred) {
      await this.store.burnChallenge(challengeHash, "login", sha256hex(preloginToken), "credential_unknown");
      throw new PasskeyError("authentication_failed");
    }
    let info;
    try {
      const v = await verifyAuthenticationResponse({
        response,
        expectedChallenge: challenge,
        expectedOrigin: [...this.cfg.origins],
        expectedRPID: this.cfg.rpId,
        credential: { id: response.id, publicKey: cred.publicKey as Uint8Array<ArrayBuffer>, counter: cred.signCount },
        requireUserVerification: true,
      });
      if (!v.verified || !v.authenticationInfo.userVerified) throw new Error("not verified");
      info = v.authenticationInfo;
    } catch (e) {
      const counter = e instanceof Error && /counter/i.test(e.message);
      await this.store.burnChallenge(challengeHash, "login", sha256hex(preloginToken), counter ? "counter_regression" : "verification_failed");
      throw new PasskeyError("authentication_failed");
    }
    const uh = response.response.userHandle;
    const token = isoBase64URL.fromBuffer(randomBytes(32));
    const csrfToken = isoBase64URL.fromBuffer(randomBytes(32));
    const r = await this.store.loginFinish({
      sessionHash: sha256hex(token),
      csrfHash: sha256hex(csrfToken),
      challengeHash,
      bindingHash: sha256hex(preloginToken),
      credentialId: response.id,
      newCount: info.newCounter,
      userVerified: info.userVerified,
      userHandle: typeof uh === "string" && B64URL.test(uh) ? isoBase64URL.toBuffer(uh) : null,
    });
    if (!r.ok || !r.sessionExpiresAt) throw new PasskeyError("authentication_failed");
    return { staffId: r.staffId, credentialPk: r.credentialPk, session: { token, csrfToken, expiresAt: r.sessionExpiresAt } };
  }
}
