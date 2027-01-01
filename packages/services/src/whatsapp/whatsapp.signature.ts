import crypto from "node:crypto";

/**
 * Whether a webhook delivery really came from Meta: the
 * `X-Hub-Signature-256` header is "sha256=" plus the HMAC-SHA256 of the raw
 * body, keyed with the app secret. Compared in constant time.
 */
export function verifyWhatsAppSignature(
  rawBody: Buffer | string,
  signatureHeader: string | undefined,
  appSecret: string | undefined,
): boolean {
  if (!appSecret || !signatureHeader?.startsWith("sha256=")) return false;
  const given = Buffer.from(signatureHeader.slice("sha256=".length), "hex");
  const expected = crypto
    .createHmac("sha256", appSecret)
    .update(rawBody)
    .digest();
  return (
    given.length === expected.length && crypto.timingSafeEqual(given, expected)
  );
}

/** The header Meta would send for this body (tests and local tools). */
export function signWhatsAppBody(
  rawBody: Buffer | string,
  appSecret: string,
): string {
  return `sha256=${crypto.createHmac("sha256", appSecret).update(rawBody).digest("hex")}`;
}
