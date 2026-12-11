// WO-H02-K06-IDENTITY-01 · H02-D: staff session validation, logout and self-revocation (isolated MVP; not mounted in production).
//
// Sessions are only created at passkey login (passkey.service finishLogin, same database transaction).
// The cookie carries only a 32-byte random token; the database stores only its SHA-256. Idle timeout 30 min, absolute 12 hours.
// Every failure is reported as "no valid session"; callers do not learn whether it expired, was logged out, the staff member was suspended, or the credential revoked.
import type pg from "pg";
import { sha256hex } from "./passkey.service";
import { parseGrantId } from "./step-up.service";

/** Cookie: the __Host- prefix forces Secure, Path=/ and no Domain; the frontend cannot read it; strict same-site */
export const STAFF_SESSION_COOKIE = "__Host-yy_staff_session";
export const STAFF_SESSION_COOKIE_OPTIONS = Object.freeze({
  httpOnly: true,
  secure: true,
  sameSite: "strict" as const,
  path: "/",
});

const TOKEN = /^[A-Za-z0-9_-]{43}$/;

export type ValidSession = { staffId: string; credentialPk: string; stepUpAt: Date | null; absoluteExpiresAt: Date };

export interface IdentitySessionStore {
  validate(sessionHash: string): Promise<ValidSession | null>;
  logout(sessionHash: string, csrfHash: string): Promise<boolean>;
  logoutAll(sessionHash: string, csrfHash: string): Promise<number>;
  revokeOwnCredential(sessionHash: string, csrfHash: string, credentialPk: string, grantId: string): Promise<{ ok: boolean; reason: string | null }>;
}

export class PgIdentitySessionStore implements IdentitySessionStore {
  constructor(private readonly db: Pick<pg.Pool, "query">) {}
  async validate(h: string) {
    const r = (await this.db.query(`SELECT * FROM identity.session_validate($1)`, [h])).rows[0];
    return r?.ok ? { staffId: r.staff_id, credentialPk: r.credential_pk, stepUpAt: r.step_up_at ?? null, absoluteExpiresAt: r.absolute_expires_at } : null;
  }
  async logout(h: string, c: string) {
    return (await this.db.query(`SELECT identity.session_logout($1, $2) AS ok`, [h, c])).rows[0]?.ok === true;
  }
  async logoutAll(h: string, c: string) {
    return Number((await this.db.query(`SELECT identity.session_logout_all($1, $2) AS n`, [h, c])).rows[0]?.n ?? 0);
  }
  async revokeOwnCredential(h: string, c: string, credentialPk: string, grantId: string) {
    const r = (await this.db.query(`SELECT * FROM identity.session_revoke_own_credential($1, $2, $3, $4)`, [h, c, credentialPk, grantId])).rows[0];
    return { ok: r?.ok === true, reason: r?.reason ?? null };
  }
}

export class StaffSessionService {
  constructor(private readonly store: IdentitySessionStore) {}

  private hash(token: unknown): string | null {
    return typeof token === "string" && TOKEN.test(token) ? sha256hex(token) : null;
  }

  /** Validate the session in the cookie; returns null when invalid (no reason given) */
  async validate(token: unknown): Promise<ValidSession | null> {
    const h = this.hash(token);
    return h ? this.store.validate(h) : null;
  }

  // State-changing calls require the session's CSRF token (D-F03); the database compares hashes in the same transaction.
  async logout(token: unknown, csrfToken: unknown): Promise<boolean> {
    const h = this.hash(token);
    const c = this.hash(csrfToken);
    return h && c ? this.store.logout(h, c) : false;
  }

  async logoutAll(token: unknown, csrfToken: unknown): Promise<number> {
    const h = this.hash(token);
    const c = this.hash(csrfToken);
    return h && c ? this.store.logoutAll(h, c) : 0;
  }

  /** Revoke one of your own passkeys: needs CSRF and a one-time step-up grant for exactly this passkey (F-16); never your last one */
  async revokeOwnCredential(token: unknown, csrfToken: unknown, credentialPk: unknown, grantId: unknown): Promise<boolean> {
    const h = this.hash(token);
    const c = this.hash(csrfToken);
    const g = parseGrantId(grantId);
    if (!h || !c || !g || typeof credentialPk !== "string" || !/^crd_[A-Za-z0-9]{16,32}$/.test(credentialPk)) return false;
    return (await this.store.revokeOwnCredential(h, c, credentialPk, g)).ok;
  }
}
