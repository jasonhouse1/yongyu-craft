// WO-H02-K06-IDENTITY-01 · H02-F: step-up ceremony with a trusted operation intent (isolated MVP; not mounted in production).
//
// R6-F04 / F-02 trust boundary:
//   1. any back office may *propose* an operation (propose) — that grants nothing;
//   2. the H02 confirmation page reads the intent back from the database (view) and shows it to the staff member;
//   3. the staff member confirms it with a passkey assertion (begin/finish); the challenge is bound to the intent digest
//      in the database, so the assertion cannot be replayed for another operation, session or staff member;
//   4. only then the database issues one step-up grant (5 minutes, one operation, one session);
//   5. the sensitive entry point names that grant id and the database re-checks and consumes it in the same transaction.
// The operation digest is computed only by the database (identity.op_digest_v1); this service never computes or trusts one.
import { randomBytes } from "node:crypto";
import { generateAuthenticationOptions, verifyAuthenticationResponse, type AuthenticationResponseJSON, type PublicKeyCredentialRequestOptionsJSON } from "@simplewebauthn/server";
import { decodeClientDataJSON, isoBase64URL } from "@simplewebauthn/server/helpers";
import type pg from "pg";
import { validatePasskeyConfig, type StaffPasskeyConfig } from "./config";
import { sha256hex, type BurnReason, type StoredCredential } from "./passkey.service";

const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const INTENT_ID = /^int_[A-Za-z0-9]{16,32}$/;
const ACTION = /^[a-z][a-z0-9_.]{1,60}$/;
const B64URL = /^[A-Za-z0-9_-]{1,2048}$/;
const GRANT_ID = /^[1-9][0-9]{0,17}$/;
const CHALLENGE_TTL_MS = 5 * 60 * 1000;

/** A grant id as sent by a client: a positive decimal integer (kept as a string; PostgreSQL bigint) */
export function parseGrantId(v: unknown): string | null {
  const s = typeof v === "number" && Number.isSafeInteger(v) ? String(v) : v;
  return typeof s === "string" && GRANT_ID.test(s) ? s : null;
}

export type IntentView = { action: string; target: string; targetLabel: string | null; params: Record<string, string>; expiresAt: Date; confirmed: boolean };
export type StepUpFinish = { ok: true; grantId: string; expiresAt: Date } | { ok: false; reason: string };

export interface IdentityStepUpStore {
  propose(sessionHash: string, csrfHash: string, action: string, target: string, params: Record<string, string>): Promise<{ ok: boolean; reason: string | null; intentId: string | null; expiresAt: Date | null }>;
  view(sessionHash: string, intentId: string): Promise<IntentView | null>;
  begin(sessionHash: string, csrfHash: string, intentId: string, challengeHash: string): Promise<string[] | null>;
  credential(credentialId: string): Promise<StoredCredential | null>;
  finish(i: { sessionHash: string; csrfHash: string; intentId: string; challengeHash: string; credentialId: string; newCount: number; userVerified: boolean; userHandle: Uint8Array | null }): Promise<StepUpFinish>;
  abort(sessionHash: string, csrfHash: string, intentId: string, challengeHash: string, reason: BurnReason): Promise<void>;
}

export class PgIdentityStepUpStore implements IdentityStepUpStore {
  constructor(private readonly db: Pick<pg.Pool, "query">) {}
  async propose(h: string, c: string, action: string, target: string, params: Record<string, string>) {
    const r = (await this.db.query(`SELECT * FROM identity.step_up_propose($1, $2, $3, $4, $5)`, [h, c, action, target, JSON.stringify(params)])).rows[0];
    return { ok: r?.ok === true, reason: r?.reason ?? null, intentId: r?.intent_id ?? null, expiresAt: r?.expires_at ?? null };
  }
  async view(h: string, id: string) {
    const r = (await this.db.query(`SELECT * FROM identity.step_up_intent_view($1, $2)`, [h, id])).rows[0];
    return r?.ok ? { action: r.action, target: r.target, targetLabel: r.target_label ?? null, params: r.params ?? {}, expiresAt: r.expires_at, confirmed: r.confirmed === true } : null;
  }
  async begin(h: string, c: string, id: string, ch: string) {
    const r = (await this.db.query(`SELECT * FROM identity.step_up_begin($1, $2, $3, $4)`, [h, c, id, ch])).rows[0];
    return r?.ok ? ((r.credential_ids ?? []) as string[]) : null;
  }
  async credential(credentialId: string) {
    const r = (await this.db.query(`SELECT * FROM identity.passkey_login_credential($1)`, [credentialId])).rows[0];
    if (!r) return null;
    const count = Number(r.sign_count);
    return Number.isSafeInteger(count) ? { publicKey: new Uint8Array(r.public_key), signCount: count, transports: r.transports ?? [] } : null;
  }
  async finish(i: Parameters<IdentityStepUpStore["finish"]>[0]): Promise<StepUpFinish> {
    const r = (await this.db.query(`SELECT * FROM identity.step_up_finish($1, $2, $3, $4, $5, $6, $7, $8)`,
      [i.sessionHash, i.csrfHash, i.intentId, i.challengeHash, i.credentialId, i.newCount, i.userVerified, i.userHandle ? Buffer.from(i.userHandle) : null])).rows[0];
    return r?.ok ? { ok: true, grantId: String(r.grant_id), expiresAt: r.expires_at } : { ok: false, reason: r?.reason ?? "no_result" };
  }
  async abort(h: string, c: string, id: string, ch: string, reason: BurnReason) {
    await this.db.query(`SELECT identity.step_up_abort($1, $2, $3, $4, $5)`, [h, c, id, ch, reason]);
  }
}

export class StepUpError extends Error {
  constructor(readonly code: "step_up_failed") {
    super(code);
  }
}

export class StaffStepUpService {
  private readonly cfg: StaffPasskeyConfig;
  constructor(cfg: StaffPasskeyConfig, private readonly store: IdentityStepUpStore) {
    this.cfg = validatePasskeyConfig(cfg);
  }

  private h(token: unknown): string | null {
    return typeof token === "string" && TOKEN.test(token) ? sha256hex(token) : null;
  }

  /** Propose an operation (any back office). Grants nothing; returns the intent id to open on the H02 confirmation page */
  async propose(sessionToken: unknown, csrfToken: unknown, action: unknown, target: unknown, params: unknown) {
    const s = this.h(sessionToken), c = this.h(csrfToken);
    const p = params === undefined || params === null ? {} : params;
    if (!s || !c || typeof action !== "string" || !ACTION.test(action) || typeof target !== "string" || target.length < 1 || target.length > 120
        || typeof p !== "object" || Array.isArray(p) || Object.values(p).some((v) => typeof v !== "string")) {
      return { ok: false, reason: "denied", intentId: null, expiresAt: null };
    }
    return this.store.propose(s, c, action, target, p as Record<string, string>);
  }

  /** What the H02 confirmation page shows: read back from the database, only for the proposing session */
  async view(sessionToken: unknown, intentId: unknown): Promise<IntentView | null> {
    const s = this.h(sessionToken);
    return s && typeof intentId === "string" && INTENT_ID.test(intentId) ? this.store.view(s, intentId) : null;
  }

  async begin(sessionToken: unknown, csrfToken: unknown, intentId: unknown): Promise<PublicKeyCredentialRequestOptionsJSON> {
    const s = this.h(sessionToken), c = this.h(csrfToken);
    if (!s || !c || typeof intentId !== "string" || !INTENT_ID.test(intentId)) throw new StepUpError("step_up_failed");
    const challenge = isoBase64URL.fromBuffer(randomBytes(32));
    const ids = await this.store.begin(s, c, intentId, sha256hex(challenge));
    if (!ids || ids.length === 0) throw new StepUpError("step_up_failed");
    return generateAuthenticationOptions({
      rpID: this.cfg.rpId,
      challenge: isoBase64URL.toBuffer(challenge),
      allowCredentials: ids.map((id) => ({ id })),
      userVerification: "required",
      timeout: CHALLENGE_TTL_MS,
    });
  }

  /** Verify the assertion, then let the database confirm the intent and issue the grant */
  async finish(sessionToken: unknown, csrfToken: unknown, intentId: unknown, response: AuthenticationResponseJSON): Promise<{ grantId: string; expiresAt: Date }> {
    const s = this.h(sessionToken), c = this.h(csrfToken);
    if (!s || !c || typeof intentId !== "string" || !INTENT_ID.test(intentId)) throw new StepUpError("step_up_failed");
    const raw = response?.response?.clientDataJSON;
    let challenge: string | null = null;
    try {
      const cd = typeof raw === "string" && B64URL.test(raw) ? decodeClientDataJSON(raw) : null;
      if (cd && cd.type === "webauthn.get" && cd.crossOrigin !== true && typeof cd.challenge === "string" && B64URL.test(cd.challenge)) challenge = cd.challenge;
    } catch {
      challenge = null;
    }
    if (!challenge || typeof response.id !== "string" || !B64URL.test(response.id)) throw new StepUpError("step_up_failed");
    const challengeHash = sha256hex(challenge);
    const cred = await this.store.credential(response.id);
    if (!cred) {
      await this.store.abort(s, c, intentId, challengeHash, "credential_unknown");
      throw new StepUpError("step_up_failed");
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
      await this.store.abort(s, c, intentId, challengeHash, e instanceof Error && /counter/i.test(e.message) ? "counter_regression" : "verification_failed");
      throw new StepUpError("step_up_failed");
    }
    const uh = response.response.userHandle;
    const r = await this.store.finish({
      sessionHash: s,
      csrfHash: c,
      intentId,
      challengeHash,
      credentialId: response.id,
      newCount: info.newCounter,
      userVerified: info.userVerified,
      userHandle: typeof uh === "string" && B64URL.test(uh) ? isoBase64URL.toBuffer(uh) : null,
    });
    if (!r.ok) throw new StepUpError("step_up_failed");
    return { grantId: r.grantId, expiresAt: r.expiresAt };
  }
}
