import {
  createHash,
  createPrivateKey,
  createPublicKey,
  type KeyObject,
} from "node:crypto";
import { CompactEncrypt, CompactSign } from "jose";

/**
 * How a request to PayGlocal is sealed, as their SDKs (JavaScript, Java,
 * Python, PHP) and shop plugins all do it
 * (https://payglocal.in/docs/key-management/overview): the JSON body is
 * encrypted to PayGlocal's public key (a JWE), and a token signed with our
 * private key (a JWS, sent as `x-gl-token-external`) carries a digest of
 * what is sent. Both name who they are from and are good for five minutes.
 */
export interface PayGlocalKeys {
  merchantId: string;
  /** PayGlocal's key: what we encrypt to. */
  publicKey: KeyObject;
  publicKeyId: string;
  /** Ours: what we sign with. */
  privateKey: KeyObject;
  privateKeyId: string;
  /**
   * The merchant our key belongs to, where it is not `merchantId`: in a
   * portfolio account one merchant's key signs for another.
   */
  keyMerchantId?: string;
}

/** `exp` is how long the token is good for, in milliseconds. */
const TOKEN_LIFETIME_MS = 300_000;
const MINIMUM_RSA_BITS = 2048;

/** Why a key cannot be used, in words for the person who pasted it. */
export class PayGlocalKeyError extends Error {
  readonly field: "publicKey" | "privateKey";

  constructor(field: "publicKey" | "privateKey", message: string) {
    super(message);
    this.field = field;
  }
}

function requireRsa(key: KeyObject, field: "publicKey" | "privateKey") {
  const bits = key.asymmetricKeyDetails?.modulusLength ?? 0;
  if (key.asymmetricKeyType !== "rsa" || bits < MINIMUM_RSA_BITS) {
    throw new PayGlocalKeyError(
      field,
      "This is not an RSA key of at least 2048 bits. Download the key from PayGlocal again.",
    );
  }
}

/** PayGlocal's public key, from the PEM text of its key or certificate. */
export function parsePayGlocalPublicKey(pem: string): KeyObject {
  // A private key would also be read as a public one (its public half).
  if (/PRIVATE KEY/u.test(pem)) {
    throw new PayGlocalKeyError(
      "publicKey",
      "This is a private key. Paste PayGlocal's public key here.",
    );
  }
  let key: KeyObject;
  try {
    key = createPublicKey(pem.trim());
  } catch {
    throw new PayGlocalKeyError(
      "publicKey",
      "This public key can't be read. Paste the whole .pem file, with its BEGIN and END lines.",
    );
  }
  requireRsa(key, "publicKey");
  return key;
}

/** The academy's own private key, from its PEM text. */
export function parsePayGlocalPrivateKey(pem: string): KeyObject {
  if (!/PRIVATE KEY/u.test(pem)) {
    throw new PayGlocalKeyError(
      "privateKey",
      "This is not a private key. Paste the private .pem file you generated in PayGlocal.",
    );
  }
  let key: KeyObject;
  try {
    key = createPrivateKey(pem.trim());
  } catch {
    throw new PayGlocalKeyError(
      "privateKey",
      "This private key can't be read. Paste the whole .pem file, with its BEGIN and END lines.",
    );
  }
  requireRsa(key, "privateKey");
  return key;
}

/** Whether the two keys are halves of one pair (they must not be). */
export function isSameKeyPair(
  publicKey: KeyObject,
  privateKey: KeyObject,
): boolean {
  return createPublicKey(privateKey).equals(publicKey);
}

/** The body of a POST: the payload, encrypted to PayGlocal. */
export async function sealPayload(
  payload: unknown,
  keys: PayGlocalKeys,
  now = Date.now(),
): Promise<string> {
  return await new CompactEncrypt(
    new TextEncoder().encode(JSON.stringify(payload)),
  )
    .setProtectedHeader({
      alg: "RSA-OAEP-256",
      enc: "A128CBC-HS256",
      kid: keys.publicKeyId,
      "issued-by": keys.merchantId,
      iat: String(now),
      exp: TOKEN_LIFETIME_MS,
    })
    .encrypt(keys.publicKey);
}

/**
 * The signed token of a request. `content` is what it vouches for: the
 * sealed body of a POST, the path of a GET.
 */
export async function signRequest(
  content: string,
  keys: PayGlocalKeys,
  now = Date.now(),
): Promise<string> {
  const payload = {
    digest: createHash("sha256").update(content).digest("base64"),
    digestAlgorithm: "SHA-256",
    exp: TOKEN_LIFETIME_MS,
    iat: String(now),
  };
  return await new CompactSign(
    new TextEncoder().encode(JSON.stringify(payload)),
  )
    .setProtectedHeader({
      alg: "RS256",
      kid: keys.privateKeyId,
      "x-gl-merchantId": keys.merchantId,
      "issued-by": keys.merchantId,
      "is-digested": "true",
      "x-gl-enc": "true",
      ...(keys.keyMerchantId && keys.keyMerchantId !== keys.merchantId
        ? { "x-gl-kid-mid": keys.keyMerchantId }
        : {}),
    })
    .sign(keys.privateKey);
}
