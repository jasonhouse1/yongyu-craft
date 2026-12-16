// WO-H02-HERO-INTEGRATION-01 A: the split must not weaken verification (ruling 7773703488 supplementary item A).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as svc from "./service-token";
import * as tv from "./token-verify";

describe("token-verify split (A)", () => {
  it("service-token re-exports the very same verification functions and constants (no second implementation)", () => {
    expect(svc.verifyServiceToken).toBe(tv.verifyServiceToken);
    expect(svc.serviceRequestDigest).toBe(tv.serviceRequestDigest);
    expect(svc.readTokenPublicKeys).toBe(tv.readTokenPublicKeys);
    expect(svc.audienceOf).toBe(tv.audienceOf);
    expect(svc.TOKEN_OPS).toBe(tv.TOKEN_OPS);
    expect([svc.TOKEN_ISSUER, svc.TOKEN_TTL_SECONDS]).toEqual([tv.TOKEN_ISSUER, tv.TOKEN_TTL_SECONDS]);
  });

  it("token-verify holds no signing or issuing code and imports nothing but node:crypto", () => {
    const text = readFileSync(new URL("./token-verify.ts", import.meta.url), "utf8");
    const specs = [...text.matchAll(/^\s*import[^"']*["']([^"']+)["']/gm)].map((m) => m[1]);
    expect(specs).toEqual(["node:crypto"]);
    expect(Object.keys(tv)).not.toEqual(expect.arrayContaining(["signServiceToken"]));
    for (const name of ["signServiceToken", "StaffServiceTokenService", "rawPublicKey", "PgIdentityServiceTokenStore"]) {
      expect(Object.prototype.hasOwnProperty.call(tv, name)).toBe(false);
    }
    expect(/\bsign\s*\(|privateKey|service_token_issue/.test(text)).toBe(false);
  });
});
