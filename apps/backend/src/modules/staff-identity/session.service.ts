// WO-H02-K06-IDENTITY-01 · H02-D: staff session validation, logout and self-revocation (isolated MVP; not mounted in production).
//
// Sessions are only created at passkey login (passkey.service finishLogin, same database transaction).
// The cookie carries only a 32-byte random token; the database stores only its SHA-256. Idle timeout 30 min, absolute 12 hours.
// Every failure is reported as "no valid session"; callers do not learn whether it expired, was logged out, the staff member was suspended, or the credential revoked.
import type pg from "pg";
import { sha256hex } from "./passkey.service";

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
  logout(sessionHash: string): Promise<boolean>;
  logoutAll(sessionHash: string): Promise<number>;
  revokeOwnCredential(sessionHash: string, credentialPk: string): Promise<{ ok: boolean; reason: string | null }>;
}

export class PgIdentitySessionStore implements IdentitySessionStore {
  constructor(private readonly db: Pick<pg.Pool, "query">) {}
  async validate(h: string) {
    const r = (await this.db.query(`SELECT * FROM identity.session_validate($1)`, [h])).rows[0];
    return r?.ok ? { staffId: r.staff_id, credentialPk: r.credential_pk, stepUpAt: r.step_up_at ?? null, absoluteExpiresAt: r.absolute_expires_at } : null;
  }
  async logout(h: string) {
    return (await this.db.query(`SELECT identity.session_logout($1) AS ok`, [h])).rows[0]?.ok === true;
  }
  async logoutAll(h: string) {
    return Number((await this.db.query(`SELECT identity.session_logout_all($1) AS n`, [h])).rows[0]?.n ?? 0);
  }
  async revokeOwnCredential(h: string, credentialPk: string) {
    const r = (await this.db.query(`SELECT * FROM identity.session_revoke_own_credential($1, $2)`, [h, credentialPk])).rows[0];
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

  async logout(token: unknown): Promise<boolean> {
    const h = this.hash(token);
    return h ? this.store.logout(h) : false;
  }

  async logoutAll(token: unknown): Promise<number> {
    const h = this.hash(token);
    return h ? this.store.logoutAll(h) : 0;
  }

  /** Revoke one of your own passkeys (cannot revoke your last one). Returns false for any other case */
  async revokeOwnCredential(token: unknown, credentialPk: unknown): Promise<boolean> {
    const h = this.hash(token);
    if (!h || typeof credentialPk !== "string" || !/^crd_[A-Za-z0-9]{16,32}$/.test(credentialPk)) return false;
    return (await this.store.revokeOwnCredential(h, credentialPk)).ok;
  }
}
