import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";

/**
 * A passkey authenticator in software, so tests can register and sign in with a passkey without a browser.
 * It makes ES256 keys, answers with "none" attestation and always reports user presence and verification.
 */

type CborValue = number | string | Uint8Array | CborValue[] | Map<number | string, CborValue>;

function head(major: number, length: number): Buffer {
  if (length < 24) return Buffer.from([(major << 5) | length]);
  if (length < 0x100) return Buffer.from([(major << 5) | 24, length]);
  if (length < 0x10000) return Buffer.from([(major << 5) | 25, length >> 8, length & 0xff]);
  const out = Buffer.alloc(5);
  out[0] = (major << 5) | 26;
  out.writeUInt32BE(length, 1);
  return out;
}

/** The little CBOR WebAuthn needs: integers, byte and text strings, arrays and maps. */
export function cbor(value: CborValue): Buffer {
  if (typeof value === "number") return value >= 0 ? head(0, value) : head(1, -1 - value);
  if (typeof value === "string") {
    const bytes = Buffer.from(value, "utf8");
    return Buffer.concat([head(3, bytes.length), bytes]);
  }
  if (value instanceof Uint8Array) return Buffer.concat([head(2, value.length), value]);
  if (Array.isArray(value)) return Buffer.concat([head(4, value.length), ...value.map(cbor)]);
  return Buffer.concat([head(5, value.size), ...[...value].flatMap(([key, item]) => [cbor(key), cbor(item)])]);
}

const sha256 = (data: Uint8Array) => createHash("sha256").update(data).digest();
const base64url = (data: Uint8Array) => Buffer.from(data).toString("base64url");

const USER_PRESENT = 0x01;
const USER_VERIFIED = 0x04;
const CREDENTIAL_INCLUDED = 0x40;

export type Credential = { id: Buffer; privateKey: KeyObject; publicKey: KeyObject; userHandle: string };

export class SoftwareAuthenticator {
  private signCount = 0;
  readonly credentials: Credential[] = [];

  constructor(private readonly origin: string) {}

  private get rpIdHash(): Buffer {
    return sha256(Buffer.from(new URL(this.origin).hostname));
  }

  private clientData(type: string, challenge: string): Buffer {
    return Buffer.from(JSON.stringify({ type, challenge, origin: this.origin, crossOrigin: false }));
  }

  private counter(): Buffer {
    this.signCount += 1;
    const out = Buffer.alloc(4);
    out.writeUInt32BE(this.signCount);
    return out;
  }

  /** Answers navigator.credentials.create() for the given registration options. */
  create(options: { challenge: string; user: { id: string } }) {
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const jwk = publicKey.export({ format: "jwk" });
    const id = randomBytes(16);
    this.credentials.push({ id, privateKey, publicKey, userHandle: options.user.id });
    const coseKey = new Map<number, CborValue>([
      [1, 2], // EC2
      [3, -7], // ES256
      [-1, 1], // P-256
      [-2, Buffer.from(jwk.x ?? "", "base64url")],
      [-3, Buffer.from(jwk.y ?? "", "base64url")],
    ]);
    const idLength = Buffer.alloc(2);
    idLength.writeUInt16BE(id.length);
    const authData = Buffer.concat([
      this.rpIdHash,
      Buffer.from([USER_PRESENT | USER_VERIFIED | CREDENTIAL_INCLUDED]),
      this.counter(),
      Buffer.alloc(16), // AAGUID
      idLength,
      id,
      cbor(coseKey),
    ]);
    const attestationObject = cbor(
      new Map<string, CborValue>([
        ["fmt", "none"],
        ["attStmt", new Map()],
        ["authData", authData],
      ]),
    );
    return {
      id: base64url(id),
      rawId: base64url(id),
      type: "public-key",
      authenticatorAttachment: "platform",
      clientExtensionResults: {},
      response: {
        clientDataJSON: base64url(this.clientData("webauthn.create", options.challenge)),
        attestationObject: base64url(attestationObject),
        transports: ["internal"],
      },
    };
  }

  /** Answers navigator.credentials.get() with the first passkey this authenticator holds. */
  get(options: { challenge: string }) {
    const credential = this.credentials[0];
    if (!credential) throw new Error("this authenticator has no passkey yet");
    const clientDataJSON = this.clientData("webauthn.get", options.challenge);
    const authenticatorData = Buffer.concat([
      this.rpIdHash,
      Buffer.from([USER_PRESENT | USER_VERIFIED]),
      this.counter(),
    ]);
    const signature = sign("sha256", Buffer.concat([authenticatorData, sha256(clientDataJSON)]), credential.privateKey);
    return {
      id: base64url(credential.id),
      rawId: base64url(credential.id),
      type: "public-key",
      authenticatorAttachment: "platform",
      clientExtensionResults: {},
      response: {
        clientDataJSON: base64url(clientDataJSON),
        authenticatorData: base64url(authenticatorData),
        signature: base64url(signature),
        userHandle: base64url(Buffer.from(credential.userHandle)),
      },
    };
  }
}
