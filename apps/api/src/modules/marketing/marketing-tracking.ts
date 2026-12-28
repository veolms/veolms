import crypto from "node:crypto";

import { config } from "../../config.ts";
import { apiBaseUrl } from "../notifications/email-unsubscribe.ts";

/**
 * Open and click tracking for marketing emails (creator-features/34 §3).
 *
 * A token names the recipient row (or, for older emails, the email and person) and, for a click, the block whose
 * link was clicked — never the address itself, so a token cannot be made
 * to send anyone elsewhere. It is signed so nobody can mark someone
 * else's email as opened, and needs no sign-in.
 */

export type TrackingKind = "open" | "click";

export type TrackingClaims =
  | {
      version: 1;
      kind: TrackingKind;
      emailId: string;
      userId: string;
      /** The block's place in the email (clicks only). */
      blockIndex: number;
    }
  | {
      version: 2;
      kind: TrackingKind;
      recipientId: string;
      blockIndex: number;
    };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

function signature(payload: string, secret: string): string {
  return crypto
    .createHmac("sha256", `marketing-tracking:${secret}`)
    .update(payload)
    .digest()
    .subarray(0, 18)
    .toString("base64url");
}

export function createTrackingToken(
  claims: TrackingClaims,
  secret: string = config.SESSION_SECRET,
): string {
  const letter = claims.kind === "open" ? "o" : "c";
  const text =
    claims.version === 2
      ? `2.${letter}.${claims.recipientId}.${claims.blockIndex}`
      : `${letter}.${claims.emailId}.${claims.userId}.${claims.blockIndex}`;
  const payload = Buffer.from(text).toString("base64url");
  return `${payload}.${signature(payload, secret)}`;
}

function validIndex(text: string): number | null {
  const blockIndex = Number(text);
  return Number.isInteger(blockIndex) && blockIndex >= 0 && blockIndex <= 1000
    ? blockIndex
    : null;
}

export function readTrackingToken(
  token: string,
  secret: string = config.SESSION_SECRET,
): TrackingClaims | null {
  const [payload, signed, extra] = token.split(".");
  if (!payload || !signed || extra !== undefined) return null;
  const expected = signature(payload, secret);
  if (
    signed.length !== expected.length ||
    !crypto.timingSafeEqual(Buffer.from(signed), Buffer.from(expected))
  ) {
    return null;
  }
  const fields = Buffer.from(payload, "base64url").toString("utf8").split(".");
  if (fields.length === 4 && fields[0] === "2") {
    const [, kind, recipientId, indexText] = fields as [
      string,
      string,
      string,
      string,
    ];
    const blockIndex = validIndex(indexText);
    if (
      (kind !== "o" && kind !== "c") ||
      !UUID.test(recipientId) ||
      blockIndex === null
    ) {
      return null;
    }
    return {
      version: 2,
      kind: kind === "o" ? "open" : "click",
      recipientId,
      blockIndex,
    };
  }
  if (fields.length !== 4) return null;
  const [kind, emailId, userId, indexText] = fields as [
    string,
    string,
    string,
    string,
  ];
  const blockIndex = validIndex(indexText);
  if (
    (kind !== "o" && kind !== "c") ||
    !UUID.test(emailId) ||
    !UUID.test(userId) ||
    blockIndex === null
  ) {
    return null;
  }
  return {
    version: 1,
    kind: kind === "o" ? "open" : "click",
    emailId,
    userId,
    blockIndex,
  };
}

export function openPixelUrl(recipientId: string): string {
  return `${apiBaseUrl()}/v1/email/o/${createTrackingToken({ version: 2, kind: "open", recipientId, blockIndex: 0 })}`;
}

export function clickUrl(recipientId: string, blockIndex: number): string {
  return `${apiBaseUrl()}/v1/email/c/${createTrackingToken({ version: 2, kind: "click", recipientId, blockIndex })}`;
}

/** A transparent 1×1 GIF. */
export const TRACKING_PIXEL = Buffer.from(
  "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
  "base64",
);
