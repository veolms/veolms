import assert from "node:assert/strict";
import test from "node:test";
import type { PaymentGateway } from "@veolms/contracts";
import { RazorpayPaymentGateway } from "@veolms/services";
import { readEmiBanks } from "../../../../../../packages/services/src/payment/razorpay/razorpay.emi.ts";
import { emiInstalment, emiPlansFor, listEmiPlans } from "./emi.ts";

const option = {
  duration: 6,
  interest: 13,
  subvention: "customer",
  min_amount: 250_000,
  merchant_payback: "3.68",
  processing_fee_plan: { type: "fixed", amount: 19_900 },
};

test("the instalment matches Razorpay's own example, 0% and rounding", () => {
  // 10,000 rupees, 12 months, 9% a year: Razorpay shows 874.
  assert.equal(Math.floor(emiInstalment(1_000_000, 9, 12) / 100), 874);
  assert.equal(emiInstalment(1_000_000, 9, 12), 87_452);
  assert.equal(emiInstalment(600_000, 0, 6), 100_000);
  assert.equal(emiInstalment(100_000, 0, 3), 33_334);
});

test("only plans the buyer pays interest on are read; odd entries are skipped", () => {
  const banks = readEmiBanks({
    emi_options: {
      HDFC_DC: [option],
      ICIC: [
        { ...option, subvention: "merchant" },
        { duration: "six" },
        null,
        { ...option, duration: 3, processing_fee_plan: { type: "odd" } },
      ],
      NEWB: "not a list",
    },
  });
  assert.deepEqual(banks, [
    {
      code: "HDFC_DC",
      name: "HDFC Bank debit card",
      type: "debit",
      plans: [
        {
          months: 6,
          annualRate: 13,
          minAmount: 250_000,
          fee: { fixed: 19_900 },
        },
      ],
    },
    {
      code: "ICIC",
      name: "ICICI Bank",
      type: "credit",
      plans: [{ months: 3, annualRate: 13, minAmount: 250_000 }],
    },
  ]);
  assert.deepEqual(readEmiBanks({}), []);
  assert.deepEqual(
    readEmiBanks({ emi: false, emi_options: { HDFC: [option] } }),
    [],
  );
});

test("plans below their minimum are left out, and totals add up", () => {
  const banks = readEmiBanks({ emi_options: { HDFC: [option] } });
  assert.deepEqual(emiPlansFor(banks, 249_999), []);
  const [plan] = emiPlansFor(banks, 900_000)[0]!.plans;
  assert.equal(plan!.totalPayable, plan!.monthlyInstalment * 6);
  assert.equal(plan!.totalInterest, plan!.totalPayable - 900_000);
  assert.equal(plan!.processingFee, 19_900);
});

test("other currencies, gateways without EMI and a failing gateway give no plans", async () => {
  const failing = {
    listEmiPlans: () => Promise.reject(new Error("down")),
  } as unknown as PaymentGateway;
  const errors: unknown[] = [];
  const ask = (gateway: PaymentGateway, currency: string) =>
    listEmiPlans(gateway, { amount: 900_000, currency }, (e) => errors.push(e));
  assert.deepEqual(await ask(failing, "USD"), { banks: [] });
  assert.deepEqual(await ask({} as PaymentGateway, "INR"), { banks: [] });
  assert.equal(errors.length, 0);
  assert.deepEqual(await ask(failing, "INR"), { banks: [] });
  assert.equal(errors.length, 1);
});

test("Razorpay is asked once, with the key id alone, and answers are kept per key", async (t) => {
  const calls: string[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (_url: string, init: RequestInit) => {
      calls.push(
        Buffer.from(
          String((init.headers as Record<string, string>).Authorization).slice(
            6,
          ),
          "base64",
        ).toString(),
      );
      return Response.json({ emi_options: { HDFC: [option] } });
    },
  );
  const of = (keyId: string) =>
    new RazorpayPaymentGateway({ keyId, keySecret: "secret" });
  await Promise.all([
    of("rzp_test_a").listEmiPlans(),
    of("rzp_test_a").listEmiPlans(),
  ]);
  await of("rzp_test_b").listEmiPlans();
  assert.deepEqual(calls, ["rzp_test_a:", "rzp_test_b:"]);
});
