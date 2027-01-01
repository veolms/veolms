import { createPrivateKey, createPublicKey, randomBytes } from "node:crypto";
import { generateSealingKeyPair } from "@veolms/code-checker/seal";
import type { ServerConfig } from "@veolms/config";

export interface SealingKeys {
  current: { kid: string; publicKey: string } | null;
  privateKeys: Record<string, string>;
}

// DER header that wraps a raw 32-byte X25519 public key (same as seal.ts).
const SPKI_PREFIX_LENGTH = 12;

function publicKeyOf(privateKey: string): string {
  const key = createPrivateKey({
    key: Buffer.from(privateKey, "base64url"),
    format: "der",
    type: "pkcs8",
  });
  return createPublicKey(key)
    .export({ format: "der", type: "spki" })
    .subarray(SPKI_PREFIX_LENGTH)
    .toString("base64url");
}

let devPair: { kid: string; privateKey: string } | null = null;

/** The keys that seal and open lab attempts, from CODE_ATTEMPT_SEALING_KEYS. */
export function sealingKeys(
  config: ServerConfig,
  logger?: { debug(message: string): void },
): SealingKeys {
  const raw = config.CODE_ATTEMPT_SEALING_KEYS?.trim();
  let privateKeys: Record<string, string> = {};
  if (raw) {
    try {
      privateKeys = JSON.parse(raw) as Record<string, string>;
    } catch {
      throw new Error("CODE_ATTEMPT_SEALING_KEYS is not valid JSON.");
    }
  } else if (!config.PRODUCTION_DEPLOYMENT) {
    if (!devPair) {
      // A kid of its own per process: an attempt sealed to an older process's
      // key then says "unknown key" (retried), not "broken" (dropped).
      devPair = {
        kid: `dev-${randomBytes(4).toString("hex")}`,
        privateKey: generateSealingKeyPair().privateKey,
      };
      logger?.debug(
        "No CODE_ATTEMPT_SEALING_KEYS: made a key for this process only.",
      );
    }
    privateKeys = { [devPair.kid]: devPair.privateKey };
  }
  const kids = Object.keys(privateKeys);
  const kid =
    config.CODE_ATTEMPT_SEALING_KID ||
    (kids.length === 1 ? kids[0] : undefined);
  const current =
    kid && privateKeys[kid]
      ? { kid, publicKey: publicKeyOf(privateKeys[kid]) }
      : null;
  return { current, privateKeys };
}
