// WO-H02-K06-IDENTITY-01 · H02-E: staff RBAC and online identity administration (isolated MVP; not mounted in production).
//
// The acting staff member is derived only from the session token; no method accepts an actor, staff id, role or
// permission as "who I am". The database (identity.* SECURITY DEFINER functions) re-checks the session, CSRF and
// permission and performs the write in one transaction. Sensitive permissions also need a step-up grant bound to
// the exact operation (H02-F: issued only by the passkey ceremony in step-up.service.ts); every sensitive method names
// the grant id explicitly, and the database consumes exactly that grant or denies.
// H02-F dual approval: requestApproval (requester A) → approve (independent approver B, atomic execution).
import type pg from "pg";
import { newEnrollmentToken, sha256hex } from "./passkey.service";
import { parseGrantId } from "./step-up.service";

const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const STAFF_ID = /^stf_[A-Za-z0-9]{16,32}$/;
const CREDENTIAL_PK = /^crd_[A-Za-z0-9]{16,32}$/;
const PERMISSION = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){1,4}$/;
const ROLE = /^[a-z][a-z0-9_]{1,40}$/;
const REQUEST_ID = /^apr_[A-Za-z0-9]{16,32}$/;
export const APPROVAL_KINDS = ["role_grant", "account_recovery", "staff_reactivate"] as const;
export type ApprovalKind = (typeof APPROVAL_KINDS)[number];
export type PendingApproval = { requestId: string; kind: ApprovalKind; targetStaff: string; targetName: string; roleKey: string | null; reason: string; requestedBy: string; requestedAt: Date; expiresAt: Date };

export type Outcome = { ok: boolean; reason: string | null };
export type WhoAmI = { staffId: string; displayName: string; permissions: string[] };

export interface IdentityAccessStore {
  authorize(sessionHash: string, csrfHash: string | null, permission: string, stateChanging: boolean): Promise<string | null>;
  whoami(sessionHash: string): Promise<WhoAmI | null>;
  issueEnrollment(sessionHash: string, csrfHash: string, targetStaff: string, tokenHash: string, grantId: string): Promise<Outcome & { expiresAt: Date | null }>;
  setStatus(sessionHash: string, csrfHash: string, targetStaff: string, status: "suspended" | "offboarded", grantId: string): Promise<Outcome>;
  revokeSessions(sessionHash: string, csrfHash: string, targetStaff: string, grantId: string): Promise<Outcome & { revoked: number }>;
  revokeCredential(sessionHash: string, csrfHash: string, credentialPk: string, grantId: string): Promise<Outcome>;
  grantRole(sessionHash: string, csrfHash: string, targetStaff: string, roleKey: string, grantId: string): Promise<Outcome>;
  /** I-A6 */
  revokeRole(sessionHash: string, csrfHash: string, targetStaff: string, roleKey: string, grantId: string): Promise<Outcome>;
  requestApproval(sessionHash: string, csrfHash: string, kind: ApprovalKind, targetStaff: string, roleKey: string | null, reason: string, grantId: string): Promise<Outcome & { requestId: string | null; expiresAt: Date | null }>;
  listApprovals(sessionHash: string): Promise<PendingApproval[]>;
  approve(sessionHash: string, csrfHash: string, requestId: string, tokenHash: string | null, grantId: string): Promise<Outcome & { enrollmentId: string | null; expiresAt: Date | null }>;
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
  async issueEnrollment(h: string, c: string, target: string, tokenHash: string, g: string) {
    const r = (await this.db.query(`SELECT * FROM identity.staff_enrollment_issue($1, $2, $3, $4, $5)`, [h, c, target, tokenHash, g])).rows[0];
    return { ok: r?.ok === true, reason: r?.reason ?? null, expiresAt: r?.expires_at ?? null };
  }
  async setStatus(h: string, c: string, target: string, status: "suspended" | "offboarded", g: string) {
    const r = (await this.db.query(`SELECT * FROM identity.staff_set_status($1, $2, $3, $4, $5)`, [h, c, target, status, g])).rows[0];
    return { ok: r?.ok === true, reason: r?.reason ?? null };
  }
  async revokeSessions(h: string, c: string, target: string, g: string) {
    const r = (await this.db.query(`SELECT * FROM identity.staff_sessions_revoke($1, $2, $3, $4)`, [h, c, target, g])).rows[0];
    return { ok: r?.ok === true, reason: r?.reason ?? null, revoked: Number(r?.sessions_revoked ?? 0) };
  }
  async revokeCredential(h: string, c: string, pk: string, g: string) {
    const r = (await this.db.query(`SELECT * FROM identity.credential_revoke_other($1, $2, $3, $4)`, [h, c, pk, g])).rows[0];
    return { ok: r?.ok === true, reason: r?.reason ?? null };
  }
  async grantRole(h: string, c: string, target: string, role: string, g: string) {
    const r = (await this.db.query(`SELECT * FROM identity.staff_role_grant($1, $2, $3, $4, $5)`, [h, c, target, role, g])).rows[0];
    return { ok: r?.ok === true, reason: r?.reason ?? null };
  }
  async revokeRole(h: string, c: string, target: string, role: string, g: string) {
    const r = (await this.db.query(`SELECT * FROM identity.staff_role_revoke($1, $2, $3, $4, $5)`, [h, c, target, role, g])).rows[0];
    return { ok: r?.ok === true, reason: r?.reason ?? null };
  }
  async requestApproval(h: string, c: string, kind: ApprovalKind, target: string, role: string | null, reason: string, g: string) {
    const r = (await this.db.query(`SELECT * FROM identity.approval_request_create($1, $2, $3, $4, $5, $6, $7)`, [h, c, kind, target, role, reason, g])).rows[0];
    return { ok: r?.ok === true, reason: r?.reason ?? null, requestId: r?.request_id ?? null, expiresAt: r?.expires_at ?? null };
  }
  async listApprovals(h: string) {
    const rows = (await this.db.query(`SELECT * FROM identity.approval_request_list($1)`, [h])).rows;
    return rows.map((r) => ({ requestId: r.request_id, kind: r.kind, targetStaff: r.target_staff, targetName: r.target_name, roleKey: r.role_key ?? null,
      reason: r.reason, requestedBy: r.requested_by, requestedAt: r.requested_at, expiresAt: r.expires_at }));
  }
  async approve(h: string, c: string, id: string, tokenHash: string | null, g: string) {
    const r = (await this.db.query(`SELECT * FROM identity.approval_request_approve($1, $2, $3, $4, $5)`, [h, c, id, tokenHash, g])).rows[0];
    return { ok: r?.ok === true, reason: r?.reason ?? null, enrollmentId: r?.enrollment_id ?? null, expiresAt: r?.expires_at ?? null };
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
  async issueEnrollment(sessionToken: unknown, csrfToken: unknown, targetStaff: unknown, grantId: unknown): Promise<Outcome & { token?: string; expiresAt?: Date }> {
    const s = this.h(sessionToken), c = this.h(csrfToken), g = parseGrantId(grantId);
    if (!s || !c || !g || typeof targetStaff !== "string" || !STAFF_ID.test(targetStaff)) return DENIED;
    const t = newEnrollmentToken();
    const r = await this.store.issueEnrollment(s, c, targetStaff, t.tokenHash, g);
    return r.ok && r.expiresAt ? { ok: true, reason: null, token: t.token, expiresAt: r.expiresAt } : { ok: false, reason: r.reason };
  }

  async setStatus(sessionToken: unknown, csrfToken: unknown, targetStaff: unknown, status: unknown, grantId: unknown): Promise<Outcome> {
    const s = this.h(sessionToken), c = this.h(csrfToken), g = parseGrantId(grantId);
    if (!s || !c || !g || typeof targetStaff !== "string" || !STAFF_ID.test(targetStaff) || (status !== "suspended" && status !== "offboarded")) return DENIED;
    return this.store.setStatus(s, c, targetStaff, status, g);
  }

  async revokeSessions(sessionToken: unknown, csrfToken: unknown, targetStaff: unknown, grantId: unknown): Promise<Outcome & { revoked: number }> {
    const s = this.h(sessionToken), c = this.h(csrfToken), g = parseGrantId(grantId);
    if (!s || !c || !g || typeof targetStaff !== "string" || !STAFF_ID.test(targetStaff)) return { ...DENIED, revoked: 0 };
    return this.store.revokeSessions(s, c, targetStaff, g);
  }

  async revokeCredential(sessionToken: unknown, csrfToken: unknown, credentialPk: unknown, grantId: unknown): Promise<Outcome> {
    const s = this.h(sessionToken), c = this.h(csrfToken), g = parseGrantId(grantId);
    if (!s || !c || !g || typeof credentialPk !== "string" || !CREDENTIAL_PK.test(credentialPk)) return DENIED;
    return this.store.revokeCredential(s, c, credentialPk, g);
  }

  /** Non-sensitive role by one authorized manager; sensitive roles are refused here (requires_dual_approval) */
  async grantRole(sessionToken: unknown, csrfToken: unknown, targetStaff: unknown, roleKey: unknown, grantId: unknown): Promise<Outcome> {
    const s = this.h(sessionToken), c = this.h(csrfToken), g = parseGrantId(grantId);
    if (!s || !c || !g || typeof targetStaff !== "string" || !STAFF_ID.test(targetStaff) || typeof roleKey !== "string" || !ROLE.test(roleKey)) return DENIED;
    return this.store.grantRole(s, c, targetStaff, roleKey, g);
  }

  /**
   * I-A6 controlled role revocation: one identity manager (identity.role.grant) with a step-up grant bound to
   * (identity.role.revoke, target, role_key). Never self; the last active holder of identity_admin / identity_approver
   * stays (removing it is an offline-owner operation).
   */
  async revokeRole(sessionToken: unknown, csrfToken: unknown, targetStaff: unknown, roleKey: unknown, grantId: unknown): Promise<Outcome> {
    const s = this.h(sessionToken), c = this.h(csrfToken), g = parseGrantId(grantId);
    if (!s || !c || !g || typeof targetStaff !== "string" || !STAFF_ID.test(targetStaff) || typeof roleKey !== "string" || !ROLE.test(roleKey)) return DENIED;
    return this.store.revokeRole(s, c, targetStaff, roleKey, g);
  }

  /** Requester A: sensitive role grant, account recovery or reactivation of a suspended staff member */
  async requestApproval(sessionToken: unknown, csrfToken: unknown, kind: unknown, targetStaff: unknown, roleKey: unknown, reason: unknown, grantId: unknown) {
    const s = this.h(sessionToken), c = this.h(csrfToken), g = parseGrantId(grantId);
    const role = roleKey === undefined || roleKey === null ? null : roleKey;
    if (!s || !c || !g || !APPROVAL_KINDS.includes(kind as ApprovalKind) || typeof targetStaff !== "string" || !STAFF_ID.test(targetStaff)
        || (role !== null && (typeof role !== "string" || !ROLE.test(role))) || typeof reason !== "string" || reason.length < 4 || reason.length > 200) {
      return { ...DENIED, requestId: null, expiresAt: null };
    }
    return this.store.requestApproval(s, c, kind as ApprovalKind, targetStaff, role as string | null, reason, g);
  }

  async listApprovals(sessionToken: unknown): Promise<PendingApproval[]> {
    const s = this.h(sessionToken);
    return s ? this.store.listApprovals(s) : [];
  }

  /**
   * Approver B: approves exactly the stored request (the grant is bound to its content digest) and executes it atomically.
   * For account recovery a fresh invite token is generated here and returned once, for out-of-band hand-over.
   */
  async approve(sessionToken: unknown, csrfToken: unknown, requestId: unknown, grantId: unknown): Promise<Outcome & { enrollmentToken?: string; expiresAt?: Date }> {
    const s = this.h(sessionToken), c = this.h(csrfToken), g = parseGrantId(grantId);
    if (!s || !c || !g || typeof requestId !== "string" || !REQUEST_ID.test(requestId)) return DENIED;
    const t = newEnrollmentToken();
    const r = await this.store.approve(s, c, requestId, t.tokenHash, g);
    if (!r.ok) return { ok: false, reason: r.reason };
    return r.enrollmentId && r.expiresAt ? { ok: true, reason: null, enrollmentToken: t.token, expiresAt: r.expiresAt } : { ok: true, reason: null };
  }
}
