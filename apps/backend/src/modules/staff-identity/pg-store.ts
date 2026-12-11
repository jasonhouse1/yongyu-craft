// WO-H02-K06-IDENTITY-01 · H02-C: implements IdentityPasskeyStore with the yy_identity_svc login.
// Calls only the SECURITY DEFINER functions identity.passkey_*; this connection has no table privileges.
// The connection string comes from the H02 service's own secret management. It must not reuse the yy_app connection.
import type pg from "pg";
import type { BurnReason, FinishResult, IdentityPasskeyStore, RegistrationBegin, StoredCredential } from "./passkey.service";

type Queryable = Pick<pg.Pool, "query">;

type FinishRow = { ok: boolean; reason: string | null; staff_id: string | null; credential_pk: string | null; session_expires_at?: Date | null };
const finish = (row: FinishRow | undefined): FinishResult =>
  row?.ok && row.staff_id && row.credential_pk
    ? { ok: true, staffId: row.staff_id, credentialPk: row.credential_pk, ...(row.session_expires_at ? { sessionExpiresAt: row.session_expires_at } : {}) }
    : { ok: false, reason: row?.reason ?? "no_result" };

export class PgIdentityPasskeyStore implements IdentityPasskeyStore {
  constructor(private readonly db: Queryable) {}

  async registrationBegin(tokenHash: string, challengeHash: string): Promise<RegistrationBegin> {
    const { rows } = await this.db.query(`SELECT * FROM identity.passkey_registration_begin($1, $2)`, [tokenHash, challengeHash]);
    const r = rows[0];
    if (!r?.ok) return { ok: false };
    return {
      ok: true,
      staffId: r.staff_id,
      userHandle: new Uint8Array(r.user_handle),
      displayName: r.display_name,
      excludeCredentialIds: r.exclude_credential_ids ?? [],
    };
  }

  async registrationFinish(i: Parameters<IdentityPasskeyStore["registrationFinish"]>[0]): Promise<FinishResult> {
    const { rows } = await this.db.query(
      `SELECT * FROM identity.passkey_registration_finish($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [i.challengeHash, i.tokenHash, i.credentialId, Buffer.from(i.publicKey), i.algorithm, i.signCount, i.transports, i.userVerified, i.label],
    );
    return finish(rows[0]);
  }

  async loginBegin(challengeHash: string, bindingHash: string): Promise<boolean> {
    const { rows } = await this.db.query(`SELECT identity.passkey_login_begin($1, $2) AS ok`, [challengeHash, bindingHash]);
    return rows[0]?.ok === true;
  }

  async loginCredential(credentialId: string): Promise<StoredCredential | null> {
    const { rows } = await this.db.query(`SELECT * FROM identity.passkey_login_credential($1)`, [credentialId]);
    const r = rows[0];
    if (!r) return null;
    const count = Number(r.sign_count);
    if (!Number.isSafeInteger(count)) return null;
    return { publicKey: new Uint8Array(r.public_key), signCount: count, transports: r.transports ?? [] };
  }

  async loginFinish(i: Parameters<IdentityPasskeyStore["loginFinish"]>[0]): Promise<FinishResult> {
    const { rows } = await this.db.query(
      `SELECT * FROM identity.passkey_login_finish($1, $2, $3, $4, $5, $6, $7, $8)`,
      [i.challengeHash, i.bindingHash, i.credentialId, i.newCount, i.userVerified, i.userHandle ? Buffer.from(i.userHandle) : null, i.sessionHash, i.csrfHash],
    );
    return finish(rows[0]);
  }

  async burnChallenge(challengeHash: string, purpose: "register" | "login", bindingHash: string, reason: BurnReason): Promise<void> {
    await this.db.query(`SELECT identity.passkey_challenge_burn($1, $2, $3, $4)`, [challengeHash, purpose, bindingHash, reason]);
  }
}
