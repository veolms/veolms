import crypto from "node:crypto";

/**
 * Signing as Standard Webhooks describes it, so receivers can use its ready
 * libraries: https://www.standardwebhooks.com
 */
const SECRET_PREFIX = "whsec_";

export function createWebhookSecret(): string {
  return SECRET_PREFIX + crypto.randomBytes(32).toString("base64");
}

/**
 * The three headers for one try. `body` is signed exactly as it is sent.
 * While a secret is being renewed both sign, and the receiver accepts either.
 */
export function signatureHeaders(input: {
  id: string;
  sentAt: Date;
  body: string;
  secrets: readonly string[];
}): Record<string, string> {
  const timestamp = Math.floor(input.sentAt.getTime() / 1000);
  const signatures = input.secrets.map((secret) => {
    const key = Buffer.from(secret.slice(SECRET_PREFIX.length), "base64");
    const signature = crypto
      .createHmac("sha256", key)
      .update(`${input.id}.${timestamp}.${input.body}`)
      .digest("base64");
    return `v1,${signature}`;
  });
  return {
    "webhook-id": input.id,
    "webhook-timestamp": String(timestamp),
    "webhook-signature": signatures.join(" "),
  };
}
