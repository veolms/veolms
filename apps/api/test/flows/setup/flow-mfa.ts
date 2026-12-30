/** Second-step sign-in (authenticator app, backup codes) for flow tests. */
import crypto from "node:crypto";

import { config } from "../../../src/config.ts";
import type { FlowClient } from "./flow-app.ts";

/** The authenticator code for `secret` (base32) at this moment. */
export function totpCode(secret: string, stepOffset = 0): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const char of secret) {
    bits += alphabet.indexOf(char).toString(2).padStart(5, "0");
  }
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    bytes.push(parseInt(bits.slice(i, i + 8), 2));
  }
  const step =
    Math.floor(Date.now() / 1000 / config.TOTP_STEP_SECONDS) + stepOffset;
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = crypto
    .createHmac("sha1", Buffer.from(bytes))
    .update(counter)
    .digest();
  const offset = digest[digest.length - 1]! & 0xf;
  const binary =
    ((digest[offset]! & 0x7f) << 24) |
    (digest[offset + 1]! << 16) |
    (digest[offset + 2]! << 8) |
    digest[offset + 3]!;
  return String(binary % 1_000_000).padStart(6, "0");
}

/**
 * Sets up an authenticator app as the settings page does. Returns the backup
 * codes: a 6-digit code works once per 30 seconds and setting up used the
 * current one, so each later check spends one of these.
 */
export async function enrolTotp(client: FlowClient): Promise<string[]> {
  const setup = await client.post<{ secret: string }>("/v1/auth/totp/setup");
  if (setup.status !== 200)
    throw new Error(`Setting up a code answered ${setup.status}`);
  const { secret } = setup.body.data!;
  const enabled = await client.post<{ backupCodes: string[] }>(
    "/v1/auth/totp/enable",
    { secret, code: totpCode(secret) },
  );
  if (enabled.status !== 200)
    throw new Error(
      `Turning the code on answered ${enabled.status}: ${JSON.stringify(enabled.body)}`,
    );
  return enabled.body.data!.backupCodes;
}
