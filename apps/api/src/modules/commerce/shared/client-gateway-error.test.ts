import assert from "node:assert/strict";
import { test } from "node:test";

import { AppError } from "../../../lib/errors.ts";
import { toClientGatewayError } from "./commerce.errors.ts";

// 3 Dec 2026: Razorpay refused refunds from the new server's IP with a 403
// "Access is forbidden". The API answered 502, Cloudflare swapped that for
// its own HTML page, and staff saw only "Something went wrong on our end".

const refused = () =>
  new AppError(403, "PAYMENT_GATEWAY_ERROR", "Access is forbidden");

await test("a provider refusal reaches the client as a 4xx, never a 502", () => {
  const out = toClientGatewayError(refused()) as AppError;
  assert.equal(out.statusCode, 422);
  assert.equal(out.code, "PAYMENT_GATEWAY_ERROR");
  assert.equal(
    out.message,
    "The payment provider could not process this request.",
  );
  assert.equal((out.cause as AppError).message, "Access is forbidden");
});

await test("staff are shown the provider's own words", () => {
  const out = toClientGatewayError(refused(), {
    showProviderText: true,
  }) as AppError;
  assert.equal(out.statusCode, 422);
  assert.equal(
    out.message,
    'The payment provider refused this request: "Access is forbidden".',
  );
});

await test("gateway outages and other errors pass through unchanged", () => {
  const timeout = new AppError(504, "PAYMENT_GATEWAY_ERROR", "timed out");
  assert.equal(toClientGatewayError(timeout), timeout);
  const other = new AppError(400, "SOMETHING_ELSE", "x");
  assert.equal(toClientGatewayError(other, { showProviderText: true }), other);
});
