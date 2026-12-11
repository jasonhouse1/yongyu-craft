// WO-H02-K06-IDENTITY-01 · H02-C: trusted WebAuthn configuration for staff passkeys.
//
// The RP ID and the origin allowlist come only from trusted configuration (environment or deployment settings
// passed in by the caller). Never derive them from the Host, Origin or X-Forwarded-* request headers.
// An invalid configuration throws at startup instead of being loosened at runtime.

export type StaffPasskeyConfig = {
  /** RP ID: a bare hostname (no scheme, port or path), e.g. admin.example.com */
  rpId: string;
  /** Name shown to the user by the authenticator */
  rpName: string;
  /** Exact origin allowlist. https required; only http://localhost[:port] is allowed when rpId is localhost */
  origins: readonly string[];
};

export class PasskeyConfigError extends Error {}

const HOST = /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;

export function validatePasskeyConfig(input: StaffPasskeyConfig): StaffPasskeyConfig {
  const rpId = input.rpId;
  if (typeof rpId !== "string" || !HOST.test(rpId) || /^\d+(\.\d+){3}$/.test(rpId)) {
    throw new PasskeyConfigError("rpId must be a lowercase hostname (no scheme, port, path or IP)");
  }
  if (typeof input.rpName !== "string" || input.rpName.length < 1 || input.rpName.length > 64) {
    throw new PasskeyConfigError("rpName must be 1-64 characters");
  }
  if (!Array.isArray(input.origins) || input.origins.length < 1 || input.origins.length > 8) {
    throw new PasskeyConfigError("origins must list 1-8 exact origins");
  }
  const origins = input.origins.map((o) => {
    let u: URL;
    try {
      u = new URL(o);
    } catch {
      throw new PasskeyConfigError(`origin is not a URL: ${o}`);
    }
    if (u.origin !== o) throw new PasskeyConfigError(`origin must be exact (no path, query, trailing slash or credentials): ${o}`);
    const local = rpId === "localhost" && u.hostname === "localhost";
    if (u.protocol !== "https:" && !(local && u.protocol === "http:")) {
      throw new PasskeyConfigError(`origin must use https: ${o}`);
    }
    if (u.hostname !== rpId && !u.hostname.endsWith("." + rpId)) {
      throw new PasskeyConfigError(`origin ${o} is not within rpId ${rpId}`);
    }
    return o;
  });
  return Object.freeze({ rpId, rpName: input.rpName, origins: Object.freeze([...new Set(origins)]) });
}
