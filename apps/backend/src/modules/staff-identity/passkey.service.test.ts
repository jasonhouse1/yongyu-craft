// H02-C unit acceptance: service-layer cryptographic verification and error policy (in-memory store, no database).
// The database's atomicity, revocation, suspension and concurrency rules are verified against real PostgreSQL by
// prisma/staff-identity/h02-c-acceptance.ts.
import { describe, expect, it } from "vitest";
import { PasskeyConfigError, validatePasskeyConfig } from "./config";
import {
  PasskeyError,
  StaffPasskeyService,
  newEnrollmentToken,
  sha256hex,
  type BurnReason,
  type FinishResult,
  type IdentityPasskeyStore,
  type RegistrationBegin,
  type StoredCredential,
} from "./passkey.service";
import { SoftAuthenticator, type SoftAlg, type Tamper } from "./testing/soft-authenticator";

const RP = { rpId: "admin.yongyu.test", rpName: "永裕工藝後台", origins: ["https://admin.yongyu.test"] };
const ORIGIN = "https://admin.yongyu.test";

/** Simplified in-memory store: only enough semantics to exercise the service layer */
class MemStore implements IdentityPasskeyStore {
  challenges = new Map<string, { purpose: string; binding: string | null; used: boolean }>();
  tokens = new Map<string, { staffId: string; used: boolean }>();
  creds = new Map<string, StoredCredential & { staffId: string; alg: number }>();
  burns: BurnReason[] = [];
  sessions: { sessionHash: string; csrfHash: string }[] = [];
  handle = new Uint8Array(32).fill(7);
  addToken(staffId: string) {
    const t = newEnrollmentToken();
    this.tokens.set(t.tokenHash, { staffId, used: false });
    return t.token;
  }
  async registrationBegin(tokenHash: string, challengeHash: string): Promise<RegistrationBegin> {
    const t = this.tokens.get(tokenHash);
    if (!t || t.used) return { ok: false };
    this.challenges.set(challengeHash, { purpose: "register", binding: tokenHash, used: false });
    return { ok: true, staffId: t.staffId, userHandle: this.handle, displayName: "合成員工", excludeCredentialIds: [] };
  }
  private consume(h: string, purpose: string, binding: string | null) {
    const c = this.challenges.get(h);
    if (!c || c.used || c.purpose !== purpose || c.binding !== binding) return false;
    c.used = true;
    return true;
  }
  async registrationFinish(i: Parameters<IdentityPasskeyStore["registrationFinish"]>[0]): Promise<FinishResult> {
    if (!this.consume(i.challengeHash, "register", i.tokenHash)) return { ok: false, reason: "challenge_invalid" };
    const t = this.tokens.get(i.tokenHash)!;
    if (this.creds.has(i.credentialId)) return { ok: false, reason: "credential_exists" };
    t.used = true;
    this.creds.set(i.credentialId, { publicKey: i.publicKey, signCount: i.signCount, transports: i.transports, staffId: t.staffId, alg: i.algorithm });
    return { ok: true, staffId: t.staffId, credentialPk: "crd_mem" };
  }
  async loginBegin(challengeHash: string) {
    this.challenges.set(challengeHash, { purpose: "login", binding: null, used: false });
    return true;
  }
  async loginCredential(id: string) {
    return this.creds.get(id) ?? null;
  }
  async loginFinish(i: Parameters<IdentityPasskeyStore["loginFinish"]>[0]): Promise<FinishResult> {
    if (!this.consume(i.challengeHash, "login", null)) return { ok: false, reason: "challenge_invalid" };
    const c = this.creds.get(i.credentialId)!;
    if (!i.userHandle || Buffer.compare(Buffer.from(i.userHandle), Buffer.from(this.handle)) !== 0) return { ok: false, reason: "user_handle_mismatch" };
    c.signCount = Math.max(c.signCount, i.newCount);
    this.sessions.push({ sessionHash: i.sessionHash, csrfHash: i.csrfHash });
    return { ok: true, staffId: c.staffId, credentialPk: "crd_mem", sessionExpiresAt: new Date(Date.now() + 12 * 3600e3) };
  }
  async burnChallenge(h: string, _p: "register" | "login", reason: BurnReason) {
    const c = this.challenges.get(h);
    if (c) c.used = true;
    this.burns.push(reason);
  }
}

async function enrolled(alg: SoftAlg = -7, mode: "increment" | "zero" = "increment") {
  const store = new MemStore();
  const svc = new StaffPasskeyService(RP, store);
  const token = store.addToken("stf_aaaaaaaaaaaaaaaa");
  const auth = new SoftAuthenticator(alg, ORIGIN, mode);
  await svc.finishRegistration(token, auth.register(await svc.beginRegistration(token)));
  return { store, svc, auth };
}
const fails = async (p: Promise<unknown>, code: string) => {
  const e = await p.then(() => null, (x) => x);
  expect(e).toBeInstanceOf(PasskeyError);
  expect((e as PasskeyError).code).toBe(code);
  expect((e as Error).message).toBe(code); // the external message carries only the generic code
};

describe("H02-C trusted configuration", () => {
  it("accepts an exact https origin within the rpId", () => {
    expect(validatePasskeyConfig(RP).origins).toEqual([ORIGIN]);
  });
  it.each([
    [{ ...RP, rpId: "https://admin.yongyu.test" }, "rpId with scheme"],
    [{ ...RP, rpId: "Admin.Yongyu.Test" }, "uppercase rpId"],
    [{ ...RP, rpId: "10.0.0.1" }, "IP rpId"],
    [{ ...RP, origins: ["http://admin.yongyu.test"] }, "non-https origin"],
    [{ ...RP, origins: ["https://admin.yongyu.test/"] }, "origin with trailing slash"],
    [{ ...RP, origins: ["https://evil.test"] }, "origin outside rpId"],
    [{ ...RP, origins: ["https://admin.yongyu.test.evil.test"] }, "origin suffix forgery"],
    [{ ...RP, origins: [] }, "empty allowlist"],
  ])("rejects %s (%s)", (cfg) => {
    expect(() => validatePasskeyConfig(cfg as typeof RP)).toThrow(PasskeyConfigError);
  });
  it("allows http only for localhost", () => {
    expect(validatePasskeyConfig({ rpId: "localhost", rpName: "dev", origins: ["http://localhost:3001"] }).rpId).toBe("localhost");
  });
});

describe("H02-C registration", () => {
  it("options: UV required, attestation none, discoverable credential, three algorithms only, opaque user handle", async () => {
    const store = new MemStore();
    const svc = new StaffPasskeyService(RP, store);
    const o = await svc.beginRegistration(store.addToken("stf_aaaaaaaaaaaaaaaa"));
    expect(o.rp.id).toBe(RP.rpId);
    expect(o.authenticatorSelection).toMatchObject({ userVerification: "required", residentKey: "required" });
    expect(o.attestation).toBe("none");
    expect(o.pubKeyCredParams.map((p) => p.alg).sort((a, b) => a - b)).toEqual([-257, -8, -7]);
    expect(Buffer.from(o.user.id, "base64url")).toEqual(Buffer.from(store.handle));
    expect(o.user.id).not.toMatch(/stf_|@/);
    expect(o.timeout).toBe(300000);
    const stored = [...store.challenges.keys()][0];
    expect(stored).toBe(sha256hex(o.challenge)); // the store only ever sees the hash
  });
  it.each([[-7], [-8], [-257]] as const)("algorithm %i registers and logs in", async (alg) => {
    const { svc, auth, store } = await enrolled(alg);
    expect([...store.creds.values()][0].alg).toBe(alg);
    await expect(svc.finishLogin(auth.login(await svc.beginLogin()))).resolves.toMatchObject({ staffId: "stf_aaaaaaaaaaaaaaaa" });
  });
  it("rejects an invalid or missing invite token", async () => {
    const svc = new StaffPasskeyService(RP, new MemStore());
    await fails(svc.beginRegistration("short"), "registration_failed");
    await fails(svc.beginRegistration(newEnrollmentToken().token), "registration_failed");
  });
  it.each<[Tamper, string]>([
    [{ origin: "https://evil.test" }, "wrong origin"],
    [{ rpId: "evil.test" }, "wrong RP ID"],
    [{ userVerified: false }, "no user verification"],
    [{ type: "webauthn.get" }, "wrong type"],
    [{ crossOrigin: true }, "cross-origin"],
  ])("rejects registration with %s and burns the challenge (%s)", async (t) => {
    const store = new MemStore();
    const svc = new StaffPasskeyService(RP, store);
    const token = store.addToken("stf_aaaaaaaaaaaaaaaa");
    const o = await svc.beginRegistration(token);
    await fails(svc.finishRegistration(token, new SoftAuthenticator(-7, ORIGIN).register(o, t)), "registration_failed");
    expect(store.creds.size).toBe(0);
  });
  it("rejects an unsupported algorithm (ES384)", async () => {
    const store = new MemStore();
    const svc = new StaffPasskeyService(RP, store);
    const token = store.addToken("stf_aaaaaaaaaaaaaaaa");
    await fails(svc.finishRegistration(token, new SoftAuthenticator(-35, ORIGIN).register(await svc.beginRegistration(token))), "registration_failed");
    expect(store.burns).toEqual(["verification_failed"]);
  });
  it("one registration response cannot be submitted twice", async () => {
    const store = new MemStore();
    const svc = new StaffPasskeyService(RP, store);
    const token = store.addToken("stf_aaaaaaaaaaaaaaaa");
    const r = new SoftAuthenticator(-7, ORIGIN).register(await svc.beginRegistration(token));
    await svc.finishRegistration(token, r);
    await fails(svc.finishRegistration(token, r), "registration_failed");
  });
});

describe("H02-D login creates a session", () => {
  it("returns random session and CSRF tokens; the store only sees their SHA-256", async () => {
    const { svc, auth, store } = await enrolled();
    const r = await svc.finishLogin(auth.login(await svc.beginLogin()));
    expect(r.session.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(r.session.csrfToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(r.session.token).not.toBe(r.session.csrfToken);
    expect(store.sessions[store.sessions.length - 1]).toEqual({ sessionHash: sha256hex(r.session.token), csrfHash: sha256hex(r.session.csrfToken) });
    expect(r.session.expiresAt.getTime() - Date.now()).toBeGreaterThan(11.9 * 3600e3);
  });
});

describe("H02-C login", () => {
  it("options: usernameless (no allowCredentials), UV required", async () => {
    const { svc } = await enrolled();
    const o = await svc.beginLogin();
    expect(o.allowCredentials ?? []).toEqual([]);
    expect(o.userVerification).toBe("required");
    expect(o.rpId).toBe(RP.rpId);
  });
  it.each<[Tamper, string]>([
    [{ origin: "https://evil.test" }, "wrong origin"],
    [{ rpId: "evil.test" }, "wrong RP ID"],
    [{ userVerified: false }, "no user verification"],
    [{ type: "webauthn.create" }, "wrong type"],
    [{ crossOrigin: true }, "cross-origin"],
  ])("rejects login with %s (%s)", async (t) => {
    const { svc, auth } = await enrolled();
    await fails(svc.finishLogin(auth.login(await svc.beginLogin(), t)), "authentication_failed");
  });
  it("rejects a signature from a different key with the same generic error", async () => {
    const { svc, auth } = await enrolled();
    const forger = new SoftAuthenticator(-7, ORIGIN, "increment", auth.credentialId);
    forger.userHandle = auth.userHandle;
    await fails(svc.finishLogin(forger.login(await svc.beginLogin())), "authentication_failed");
  });
  it("unknown credential, wrong user handle and replay all get the same generic error", async () => {
    const { svc, auth, store } = await enrolled();
    await fails(svc.finishLogin(new SoftAuthenticator(-7, ORIGIN).login(await svc.beginLogin())), "authentication_failed");
    await fails(svc.finishLogin(auth.login(await svc.beginLogin(), { userHandle: new Uint8Array(32) })), "authentication_failed");
    const ok = auth.login(await svc.beginLogin());
    await svc.finishLogin(ok);
    await fails(svc.finishLogin(ok), "authentication_failed");
    expect(store.burns).toContain("credential_unknown");
  });
  it("counter: rejects a regression (possible clone) and audits counter_regression", async () => {
    const { svc, auth, store } = await enrolled();
    await svc.finishLogin(auth.login(await svc.beginLogin(), { counter: 5 }));
    await fails(svc.finishLogin(auth.login(await svc.beginLogin(), { counter: 5 })), "authentication_failed");
    await fails(svc.finishLogin(auth.login(await svc.beginLogin(), { counter: 3 })), "authentication_failed");
    expect(store.burns.filter((b) => b === "counter_regression")).toHaveLength(2);
  });
  it("counter: a passkey that always stays at 0 (synced credential) can log in repeatedly", async () => {
    const { svc, auth } = await enrolled(-7, "zero");
    for (let i = 0; i < 3; i++) await expect(svc.finishLogin(auth.login(await svc.beginLogin()))).resolves.toBeTruthy();
  });
  it("rejects a malformed response", async () => {
    const { svc } = await enrolled();
    await fails(svc.finishLogin({} as never), "authentication_failed");
    await fails(svc.finishLogin({ id: "x", response: { clientDataJSON: "!!" } } as never), "authentication_failed");
  });
});
