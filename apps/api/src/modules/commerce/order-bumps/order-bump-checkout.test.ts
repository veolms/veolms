import assert from "node:assert/strict";
import { test } from "node:test";

import type { PaymentGateways } from "@veolms/contracts";
import { httpError } from "../../../lib/errors.ts";
import { gatewayForBump } from "./order-bump-checkout.ts";

const gatewaysThatThrow = (error: Error) =>
  ({
    forCountry: () => {
      throw error;
    },
  }) as unknown as PaymentGateways;

test("no gateway configured means no gateway, not an error", () => {
  const gateways = gatewaysThatThrow(
    httpError(503, "PAYMENTS_NOT_CONFIGURED", "none"),
  );
  assert.equal(gatewayForBump(gateways, "IN"), undefined);
});

test("any other gateway error is not swallowed", () => {
  const gateways = gatewaysThatThrow(httpError(500, "BOOM", "boom"));
  assert.throws(() => gatewayForBump(gateways, "IN"), { code: "BOOM" });
});

test("a configured gateway is returned", () => {
  const gateway = { providerName: "razorpay" };
  const gateways = { forCountry: () => gateway } as unknown as PaymentGateways;
  assert.equal(gatewayForBump(gateways, "IN"), gateway);
});
