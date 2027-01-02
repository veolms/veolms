import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { DodoPaymentGateway } from "@veolms/services";
import { settlementFromEarnings } from "./payment-settlement.ts";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const PAYMENT = "pay_1";
const SOLD_AT = "2027-01-01T15:16:00Z";

const entry = (
  event_type: string,
  amount: number,
  is_credit: boolean,
  payout_id: string | null = null,
) => ({
  event_type,
  amount,
  is_credit,
  currency: "USD",
  created_at: SOLD_AT,
  payout_id,
  reference_object_id: PAYMENT,
});

/** A Dodo gateway whose API answers these, by path. */
function dodo(answers: Record<string, unknown>) {
  const asked: string[] = [];
  globalThis.fetch = (async (input: string) => {
    const url = new URL(input);
    asked.push(url.pathname + url.search);
    const answer = answers[url.pathname];
    return answer === undefined
      ? new Response("{}", { status: 404 })
      : new Response(JSON.stringify(answer), { status: 200 });
  }) as unknown as typeof fetch;
  const gateway = new DodoPaymentGateway({
    apiKey: "dodo_test_key",
    environment: "test_mode",
    returnUrl: "http://localhost:3000/purchase-history",
  });
  return { gateway, asked };
}

/** $36.94 and $6.65 tax on top, as the payment itself reports it. */
const payment = {
  payment_id: PAYMENT,
  status: "succeeded",
  total_amount: 4359,
  tax: 665,
  currency: "USD",
  settlement_amount: 4359,
  settlement_currency: "USD",
  settlement_tax: 665,
  settlement_fee: 238,
};

await test("a Dodo sale earns what is left after the tax and the fees", async () => {
  const { gateway, asked } = dodo({
    "/balances/ledger": {
      items: [
        entry("payment", 4359, true),
        entry("tax", 665, false),
        entry("payment_fees", 238, false),
        // Not part of what the sale earned: refunds are counted apart.
        entry("refund", 1000, false),
      ],
    },
    [`/payments/${PAYMENT}`]: payment,
  });
  assert.deepEqual(await gateway.fetchEarnings(PAYMENT), {
    net: { amount: 3456, currency: "USD" },
    feesKnown: true,
    paidOut: null,
  });
  assert.match(asked[0]!, /reference_object_id=pay_1/);
});

await test("a fee not listed under the payment is read from the payment", async () => {
  const { gateway } = dodo({
    "/balances/ledger": {
      items: [entry("payment", 4359, true), entry("tax", 665, false)],
    },
    [`/payments/${PAYMENT}`]: payment,
  });
  const earnings = await gateway.fetchEarnings(PAYMENT);
  assert.equal(earnings.net.amount, 3456);
  assert.equal(earnings.feesKnown, true);
});

await test("a sale not on the balance yet is never taken as final", async () => {
  const { gateway } = dodo({
    "/balances/ledger": { items: [] },
    [`/payments/${PAYMENT}`]: { ...payment, settlement_fee: null },
  });
  assert.deepEqual(await gateway.fetchEarnings(PAYMENT), {
    net: { amount: 3694, currency: "USD" },
    feesKnown: false,
    paidOut: null,
  });
});

await test("a key that may not read the balance still gives an estimate", async () => {
  const { gateway } = dodo({ [`/payments/${PAYMENT}`]: payment });
  assert.deepEqual(await gateway.fetchEarnings(PAYMENT), {
    net: { amount: 3456, currency: "USD" },
    feesKnown: false,
    paidOut: null,
  });
});

await test("a key that may not read the payouts keeps the estimate", async () => {
  const { gateway } = dodo({
    "/balances/ledger": {
      items: [
        entry("payment", 4359, true, "pyt_1"),
        entry("tax", 665, false, "pyt_1"),
        entry("payment_fees", 238, false, "pyt_1"),
      ],
    },
    [`/payments/${PAYMENT}`]: payment,
  });
  const earnings = await gateway.fetchEarnings(PAYMENT);
  assert.equal(earnings.net.amount, 3456);
  assert.equal(earnings.paidOut, null);
});

const paidOutAnswers = (status: string) => ({
  "/balances/ledger": {
    items: [
      entry("payment", 4359, true, "pyt_1"),
      entry("tax", 665, false, "pyt_1"),
      entry("payment_fees", 238, false, "pyt_1"),
    ],
  },
  [`/payments/${PAYMENT}`]: payment,
  "/payouts": {
    items: [
      { payout_id: "pyt_0", status: "success", currency: "USD" },
      { payout_id: "pyt_1", status, currency: "INR" },
    ],
  },
  "/payouts/pyt_1/breakup/details": {
    items: [
      {
        event_type: "payment",
        original_amount: 4359,
        original_currency: "USD",
        payout_currency_amount: 392310,
        reference_object_id: PAYMENT,
      },
    ],
  },
});

await test("once paid out, the rupees are at the payout's own rate", async () => {
  const { gateway } = dodo(paidOutAnswers("success"));
  const earnings = await gateway.fetchEarnings(PAYMENT);
  // ₹90 to the dollar, whatever the day's rate is.
  assert.deepEqual(earnings.paidOut, { amount: 311040, currency: "INR" });
  assert.deepEqual(settlementFromEarnings(earnings, { USD: 1, INR: 95 }), {
    amount: 311040,
    currency: "INR",
    estimated: false,
  });
});

await test("a payout on its way is not one yet", async () => {
  const { gateway } = dodo(paidOutAnswers("in_progress"));
  assert.equal((await gateway.fetchEarnings(PAYMENT)).paidOut, null);
});

await test("before the payout it is an estimate at the day's rate", () => {
  const earnings = {
    net: { amount: 3456, currency: "USD" },
    feesKnown: true,
    paidOut: null,
  };
  assert.deepEqual(settlementFromEarnings(earnings, { USD: 1, INR: 90 }), {
    amount: 311040,
    currency: "INR",
    estimated: true,
  });
  assert.equal(settlementFromEarnings(earnings, { USD: 1 }), null);
  // Euros go through the dollar.
  assert.equal(
    settlementFromEarnings(
      { ...earnings, net: { amount: 1000, currency: "EUR" } },
      { USD: 1, INR: 90, EUR: 0.8 },
    )?.amount,
    112500,
  );
});
