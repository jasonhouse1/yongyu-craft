// Test only: a software WebAuthn authenticator (fmt=none) that produces registration and login responses
// following the WebAuthn spec, for H02-C acceptance. Not shipped to production and not imported by any route.
// Supports ES256, EdDSA (Ed25519) and RS256; can tamper with origin, RP ID, UV, counter, type and user handle to build negative cases.
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";
import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
} from "@simplewebauthn/server";

type CborValue = number | string | Uint8Array | CborValue[] | Map<CborValue, CborValue>;

function head(major: number, n: number): number[] {
  if (n < 24) return [(major << 5) | n];
  if (n < 0x100) return [(major << 5) | 24, n];
  if (n < 0x10000) return [(major << 5) | 25, n >> 8, n & 0xff];
  return [(major << 5) | 26, (n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
}
export function cbor(v: CborValue): Uint8Array {
  const out: number[] = [];
  const enc = (x: CborValue): void => {
    if (typeof x === "number") {
      if (!Number.isInteger(x)) throw new Error("ints only");
      out.push(...(x >= 0 ? head(0, x) : head(1, -1 - x)));
    } else if (typeof x === "string") {
      const b = Buffer.from(x, "utf8");
      out.push(...head(3, b.length), ...b);
    } else if (x instanceof Uint8Array) {
      out.push(...head(2, x.length), ...x);
    } else if (Array.isArray(x)) {
      out.push(...head(4, x.length));
      x.forEach(enc);
    } else {
      out.push(...head(5, x.size));
      for (const [k, val] of x) {
        enc(k);
        enc(val);
      }
    }
  };
  enc(v);
  return Uint8Array.from(out);
}

const b64u = (b: Uint8Array | Buffer) => Buffer.from(b).toString("base64url");
const sha256 = (b: Uint8Array | string) => createHash("sha256").update(b).digest();

export type SoftAlg = -7 | -8 | -257 | -35;

export type Tamper = {
  origin?: string;
  rpId?: string;
  userVerified?: boolean;
  type?: string;
  crossOrigin?: boolean;
  challenge?: string;
  counter?: number;
  userHandle?: Uint8Array | null;
  credentialId?: Uint8Array;
};

export class SoftAuthenticator {
  readonly credentialId: Uint8Array;
  private readonly privateKey: KeyObject;
  private readonly cose: Uint8Array;
  private counter: number;
  userHandle: Uint8Array | null = null;

  constructor(
    readonly alg: SoftAlg,
    readonly origin: string,
    private readonly counterMode: "increment" | "zero" = "increment",
    credentialId?: Uint8Array,
  ) {
    this.credentialId = credentialId ?? randomBytes(32);
    this.counter = 0;
    if (alg === -7 || alg === -35) {
      const curve = alg === -7 ? "P-256" : "P-384";
      const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: curve });
      const j = publicKey.export({ format: "jwk" });
      this.privateKey = privateKey;
      this.cose = cbor(new Map<CborValue, CborValue>([[1, 2], [3, alg], [-1, alg === -7 ? 1 : 2],
        [-2, Buffer.from(j.x!, "base64url")], [-3, Buffer.from(j.y!, "base64url")]]));
    } else if (alg === -8) {
      const { privateKey, publicKey } = generateKeyPairSync("ed25519");
      const j = publicKey.export({ format: "jwk" });
      this.privateKey = privateKey;
      this.cose = cbor(new Map<CborValue, CborValue>([[1, 1], [3, -8], [-1, 6], [-2, Buffer.from(j.x!, "base64url")]]));
    } else {
      const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
      const j = publicKey.export({ format: "jwk" });
      this.privateKey = privateKey;
      this.cose = cbor(new Map<CborValue, CborValue>([[1, 3], [3, -257],
        [-1, Buffer.from(j.n!, "base64url")], [-2, Buffer.from(j.e!, "base64url")]]));
    }
  }

  get id(): string {
    return b64u(this.credentialId);
  }

  private authData(rpId: string, uv: boolean, counter: number, attested: boolean, credId: Uint8Array): Buffer {
    const flags = 0x01 | (uv ? 0x04 : 0) | (attested ? 0x40 : 0);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(counter >>> 0);
    const parts = [sha256(rpId), Buffer.from([flags]), c];
    if (attested) {
      const len = Buffer.alloc(2);
      len.writeUInt16BE(credId.length);
      parts.push(Buffer.alloc(16), len, Buffer.from(credId), Buffer.from(this.cose));
    }
    return Buffer.concat(parts);
  }

  private clientData(type: string, challenge: string, t: Tamper): Buffer {
    return Buffer.from(JSON.stringify({
      type: t.type ?? type,
      challenge: t.challenge ?? challenge,
      origin: t.origin ?? this.origin,
      crossOrigin: t.crossOrigin ?? false,
    }));
  }

  register(o: PublicKeyCredentialCreationOptionsJSON, t: Tamper = {}): RegistrationResponseJSON {
    this.userHandle = Buffer.from(o.user.id, "base64url");
    const credId = t.credentialId ?? this.credentialId;
    const authData = this.authData(t.rpId ?? o.rp.id!, t.userVerified ?? true, t.counter ?? 0, true, credId);
    const attestationObject = cbor(new Map<CborValue, CborValue>([["fmt", "none"], ["attStmt", new Map()], ["authData", authData]]));
    return {
      id: b64u(credId),
      rawId: b64u(credId),
      type: "public-key",
      clientExtensionResults: {},
      response: {
        clientDataJSON: b64u(this.clientData("webauthn.create", o.challenge, t)),
        attestationObject: b64u(attestationObject),
        transports: ["internal", "hybrid"],
      },
    };
  }

  login(o: PublicKeyCredentialRequestOptionsJSON, t: Tamper = {}): AuthenticationResponseJSON {
    if (t.counter === undefined && this.counterMode === "increment") this.counter += 1;
    const counter = t.counter ?? this.counter;
    const authData = this.authData(t.rpId ?? o.rpId!, t.userVerified ?? true, counter, false, this.credentialId);
    const clientDataJSON = this.clientData("webauthn.get", o.challenge, t);
    const data = Buffer.concat([authData, sha256(clientDataJSON)]);
    const signature = sign(this.alg === -8 ? null : this.alg === -35 ? "sha384" : "sha256", data, this.privateKey);
    const uh = t.userHandle === undefined ? this.userHandle : t.userHandle;
    return {
      id: this.id,
      rawId: this.id,
      type: "public-key",
      clientExtensionResults: {},
      response: {
        clientDataJSON: b64u(clientDataJSON),
        authenticatorData: b64u(authData),
        signature: b64u(signature),
        ...(uh ? { userHandle: b64u(uh) } : {}),
      },
    };
  }
}
