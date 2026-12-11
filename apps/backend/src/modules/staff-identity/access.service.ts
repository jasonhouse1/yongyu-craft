// WO-H02-K06-IDENTITY-01 · H02-E: staff RBAC and online identity administration (isolated MVP; not mounted in production).
//
// The acting staff member is derived only from the session token; no method accepts an actor, staff id, role or
// permission as "who I am". The database (identity.* SECURITY DEFINER functions) re-checks the session, CSRF and
// permission and performs the write in one transaction. Sensitive permissions also need a step-up grant bound to
// the exact operation; only H02-F can issue those, so sensitive operations fail closed until then.
import type pg from "pg";
import { newEnrollmentToken, sha256hex } from "./passkey.service";

const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const STAFF_ID = /^stf_[A-Za-z0-9]{16,32}$/;
const CREDENTIAL_PK = /^crd_[A-Za-z0-9]{16,32}$/;
const PERMISSION = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){1,4}$/;

export type Outcome = { ok: boolean; reason: string | null };
export type WhoAmI = { staffId: string; displayName: string; permissions: string[] };

export interface IdentityAccessStore {
  authorize(sessionHash: string, csrfHash: string | null, permission: string, stateChanging: boolean): Promise<string | null>;
  whoami(sessionHash: string): Promise<WhoAmI | null>;
  issueEnrollment(sessionHash: string, csrfHash: string, targetStaff: string, tokenHash: string): Promise<Outcome & { expiresAt: Date | null }>;
  setStatus(sessionHash: string, csrfHash: string, targetStaff: string, status: "suspended" | "offboarded"): Promise<Outcome>;
  revokeSessions(sessionHash: string, csrfHash: string, targetStaff: string): Promise<Outcome & { revoked: number }>;
  revokeCredential(sessionHash: string, csrfHash: string, credentialPk: string): Promise<Outcome>;
}

export class PgIdentityAccessStore implements IdentityAccessStore {
  constructor(private readonly db: Pick<pg.Pool, "query">) {}
  async authorize(h: string, c: string | null, permission: string, stateChanging: boolean) {
    const r = (await this.db.query(`SELECT * FROM identity.rbac_authorize($1, $2, $3, $4)`, [h, c, permission, stateChanging])).rows[0];
    return r?.ok ? (r.staff_id as string) : null;
  }
  async whoami(h: string) {
    const r = (await this.db.query(`SELECT * FROM identity.staff_whoami($1)`, [h])).rows[0];
    return r?.ok ? { staffId: r.staff_id, displayName: r.display_name, permissions: r.permissions ?? [] } : null;
  }
  async issueEnrollment(h: string, c: string, target: string, tokenHash: string) {
    const r = (await this.db.query(`SELECT * FROM identity.staff_enrollment_issue($1, $2, $3, $4)`, [h, c, target, tokenHash])).rows[0];
    return { ok: r?.ok === true, reason: r?.reason ?? null, expiresAt: r?.expires_at ?? null };
  }
  async setStatus(h: string, c: string, target: string, status: "suspended" | "offboarded") {
    const r = (await this.db.query(`SELECT * FROM identity.staff_set_status($1, $2, $3, $4)`, [h, c, target, status])).rows[0];
    return { ok: r?.ok === true, reason: r?.reason ?? null };
  }
  async revokeSessions(h: string, c: string, target: string) {
    const r = (await this.db.query(`SELECT * FROM identity.staff_sessions_revoke($1, $2, $3)`, [h, c, target])).rows[0];
    return { ok: r?.ok === true, reason: r?.reason ?? null, revoked: Number(r?.sessions_revoked ?? 0) };
  }
  async revokeCredential(h: string, c: string, pk: string) {
    const r = (await this.db.query(`SELECT * FROM identity.credential_revoke_other($1, $2, $3)`, [h, c, pk])).rows[0];
    return { ok: r?.ok === true, reason: r?.reason ?? null };
  }
}

const DENIED: Outcome = { ok: false, reason: "denied" };

export class StaffAccessService {
  constructor(private readonly store: IdentityAccessStore) {}

  private h(token: unknown): string | null {
    return typeof token === "string" && TOKEN.test(token) ? sha256hex(token) : null;
  }

  /**
   * Route guard for non-sensitive permissions. State-changing requests must carry the CSRF token.
   * Returns the acting staff id (derived from the session) or null.
   */
  async authorize(sessionToken: unknown, csrfToken: unknown, permission: string, stateChanging: boolean): Promise<string | null> {
    const s = this.h(sessionToken);
    const c = csrfToken === undefined || csrfToken === null ? null : this.h(csrfToken);
    if (!s || !PERMISSION.test(permission)) return null;
    if (stateChanging && !c) return null;
    if (csrfToken !== undefined && csrfToken !== null && !c) return null;
    return this.store.authorize(s, c, permission, stateChanging);
  }

  async whoami(sessionToken: unknown): Promise<WhoAmI | null> {
    const s = this.h(sessionToken);
    return s ? this.store.whoami(s) : null;
  }

  /** First-time enrollment invite. The plain token is returned once, to be handed to the new staff member out of band */
  async issueEnrollment(sessionToken: unknown, csrfToken: unknown, targetStaff: unknown): Promise<Outcome & { token?: string; expiresAt?: Date }> {
    const s = this.h(sessionToken), c = this.h(csrfToken);
    if (!s || !c || typeof targetStaff !== "string" || !STAFF_ID.test(targetStaff)) return DENIED;
    const t = newEnrollmentToken();
    const r = await this.store.issueEnrollment(s, c, targetStaff, t.tokenHash);
    return r.ok && r.expiresAt ? { ok: true, reason: null, token: t.token, expiresAt: r.expiresAt } : { ok: false, reason: r.reason };
  }

  async setStatus(sessionToken: unknown, csrfToken: unknown, targetStaff: unknown, status: unknown): Promise<Outcome> {
    const s = this.h(sessionToken), c = this.h(csrfToken);
    if (!s || !c || typeof targetStaff !== "string" || !STAFF_ID.test(targetStaff) || (status !== "suspended" && status !== "offboarded")) return DENIED;
    return this.store.setStatus(s, c, targetStaff, status);
  }

  async revokeSessions(sessionToken: unknown, csrfToken: unknown, targetStaff: unknown): Promise<Outcome & { revoked: number }> {
    const s = this.h(sessionToken), c = this.h(csrfToken);
    if (!s || !c || typeof targetStaff !== "string" || !STAFF_ID.test(targetStaff)) return { ...DENIED, revoked: 0 };
    return this.store.revokeSessions(s, c, targetStaff);
  }

  async revokeCredential(sessionToken: unknown, csrfToken: unknown, credentialPk: unknown): Promise<Outcome> {
    const s = this.h(sessionToken), c = this.h(csrfToken);
    if (!s || !c || typeof credentialPk !== "string" || !CREDENTIAL_PK.test(credentialPk)) return DENIED;
    return this.store.revokeCredential(s, c, credentialPk);
  }
}
