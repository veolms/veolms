import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test } from "node:test";

import {
  createTrackingToken,
  readTrackingToken,
} from "./marketing-tracking.ts";

const secret = "a-test-secret-that-is-long-enough-for-hmac";
const recipientId = "7c1d2e3f-4a5b-4c6d-8e9f-0a1b2c3d4e5f";
const emailId = "3f2a9c1e-8b7d-4e6f-a5c4-1b2d3e4f5a6b";
const userId = "9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d";

function sign(payload: string): string {
  return crypto
    .createHmac("sha256", `marketing-tracking:${secret}`)
    .update(payload)
    .digest()
    .subarray(0, 18)
    .toString("base64url");
}

function mint(text: string): string {
  const payload = Buffer.from(text).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

await test("a v2 token names the recipient and round-trips", () => {
  const claims = {
    version: 2,
    kind: "click",
    recipientId,
    blockIndex: 3,
  } as const;
  assert.deepEqual(
    readTrackingToken(createTrackingToken(claims, secret), secret),
    claims,
  );
});

await test("a v1 token minted before this change still reads", () => {
  assert.deepEqual(
    readTrackingToken(mint(`c.${emailId}.${userId}.2`), secret),
    { version: 1, kind: "click", emailId, userId, blockIndex: 2 },
  );
});

await test("a tampered or unknown-version token is refused", () => {
  assert.equal(readTrackingToken(mint(`3.c.${recipientId}.1`), secret), null);
  const token = createTrackingToken(
    { version: 2, kind: "open", recipientId, blockIndex: 0 },
    secret,
  );
  const flipped = token.endsWith("A") ? "B" : "A";
  assert.equal(
    readTrackingToken(`${token.slice(0, -1)}${flipped}`, secret),
    null,
  );
});
