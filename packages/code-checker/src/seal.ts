import {
  createCipheriv,
  createDecipheriv,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  type KeyObject,
} from "node:crypto";
import {
  attemptEnvelopeSchema,
  attemptPlainSchema,
  type AttemptEnvelope,
  type AttemptPlain,
} from "@veolms/contracts";

export class SealError extends Error {
  readonly code: "UNKNOWN_KEY" | "BROKEN";
  constructor(code: "UNKNOWN_KEY" | "BROKEN", message: string) {
    super(message);
    this.code = code;
    this.name = "SealError";
  }
}

const INFO = "veolms-attempt-v1";
// DER header that wraps a raw 32-byte X25519 public key.
const SPKI_PREFIX = Buffer.from("302a300506032b656e032100", "hex");

const publicFromRaw = (raw: Buffer): KeyObject =>
  createPublicKey({
    key: Buffer.concat([SPKI_PREFIX, raw]),
    format: "der",
    type: "spki",
  });
const rawFromPublic = (key: KeyObject): Buffer =>
  key.export({ format: "der", type: "spki" }).subarray(SPKI_PREFIX.length);

function deriveKey(priv: KeyObject, pub: KeyObject, epkRaw: Buffer): Buffer {
  const shared = diffieHellman({ privateKey: priv, publicKey: pub });
  return Buffer.from(hkdfSync("sha256", shared, epkRaw, INFO, 32));
}

export function generateSealingKeyPair(): {
  publicKey: string;
  privateKey: string;
} {
  const { publicKey, privateKey } = generateKeyPairSync("x25519");
  return {
    publicKey: rawFromPublic(publicKey).toString("base64url"),
    privateKey: privateKey
      .export({ format: "der", type: "pkcs8" })
      .toString("base64url"),
  };
}

export function sealAttempt(
  plain: AttemptPlain,
  key: { kid: string; publicKey: string },
): AttemptEnvelope {
  const eph = generateKeyPairSync("x25519");
  const epkRaw = rawFromPublic(eph.publicKey);
  const aesKey = deriveKey(
    eph.privateKey,
    publicFromRaw(Buffer.from(key.publicKey, "base64url")),
    epkRaw,
  );
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", aesKey, iv);
  cipher.setAAD(Buffer.from(`${INFO}|${key.kid}`));
  const ct = Buffer.concat([
    cipher.update(JSON.stringify(plain), "utf8"),
    cipher.final(),
  ]);
  return {
    v: 1,
    kid: key.kid,
    epk: epkRaw.toString("base64url"),
    iv: iv.toString("base64url"),
    tag: cipher.getAuthTag().toString("base64url"),
    ct: ct.toString("base64url"),
  };
}

export function openAttempt(
  envelope: AttemptEnvelope,
  privateKeys: Record<string, string>,
): AttemptPlain {
  const parsed = attemptEnvelopeSchema.safeParse(envelope);
  if (!parsed.success) throw new SealError("BROKEN", "Envelope is malformed.");
  const env = parsed.data;
  const privB64 = Object.hasOwn(privateKeys, env.kid)
    ? privateKeys[env.kid]
    : undefined;
  if (!privB64) throw new SealError("UNKNOWN_KEY", "No key for this envelope.");
  try {
    const epkRaw = Buffer.from(env.epk, "base64url");
    const aesKey = deriveKey(
      createPrivateKey({
        key: Buffer.from(privB64, "base64url"),
        format: "der",
        type: "pkcs8",
      }),
      publicFromRaw(epkRaw),
      epkRaw,
    );
    const tag = Buffer.from(env.tag, "base64url");
    if (tag.length !== 16) throw new Error("bad tag length");
    const decipher = createDecipheriv(
      "aes-256-gcm",
      aesKey,
      Buffer.from(env.iv, "base64url"),
      { authTagLength: 16 },
    );
    decipher.setAAD(Buffer.from(`${INFO}|${env.kid}`));
    decipher.setAuthTag(tag);
    const text = Buffer.concat([
      decipher.update(Buffer.from(env.ct, "base64url")),
      decipher.final(),
    ]).toString("utf8");
    return attemptPlainSchema.parse(JSON.parse(text));
  } catch {
    throw new SealError("BROKEN", "Attempt could not be opened.");
  }
}
