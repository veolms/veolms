import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test } from "node:test";

import { AppError } from "@veolms/api-core";
import {
  PayGlocalKeyError,
  PayGlocalPaymentGateway,
  fromDecimalAmount,
  isPayGlocalTxnId,
  isSameKeyPair,
  parsePayGlocalPrivateKey,
  parsePayGlocalPublicKey,
  toDecimalAmount,
  type PayGlocalAccount,
} from "@veolms/services/payment";

import { FakePayGlocal } from "../../../../test/flows/setup/fake-payglocal.ts";

const payglocal = new FakePayGlocal();
const baseUrl = await payglocal.start();

function accountOf(
  fake: FakePayGlocal,
  changes: Partial<PayGlocalAccount> = {},
): PayGlocalAccount {
  const { credentials } = fake;
  return {
    ref: "abc123",
    mode: "test",
    apiBaseUrl: "https://api.academy.test/v1",
    merchantId: credentials.merchantId,
    publicKeyId: credentials.publicKeyId,
    publicKey: parsePayGlocalPublicKey(credentials.publicKey),
    privateKeyId: credentials.privateKeyId,
    privateKey: parsePayGlocalPrivateKey(credentials.privateKey),
    ...changes,
  };
}

const account = accountOf(payglocal);
const gateway = new PayGlocalPaymentGateway({
  active: account,
  baseUrls: { test: baseUrl },
});

function order(amount = 4399, currency = "USD") {
  return {
    orderId: crypto.randomUUID(),
    orderNumber: "ORD-1",
    amount,
    currency,
    receipt: "ORD-1",
    customer: { id: "u1", name: "Asha Rao Iyer", email: "asha@example.com" },
  };
}

function fails(status: number) {
  return (err: unknown) =>
    err instanceof AppError &&
    err.code === "PAYMENT_GATEWAY_ERROR" &&
    err.statusCode === status;
}

await test("a payment is started sealed to PayGlocal and signed by the merchant", async () => {
  const input = order();
  const made = await gateway.createOrder(input);
  assert.ok(isPayGlocalTxnId(made.gatewayOrderId));
  assert.ok(made.gatewayOrderId.startsWith("abc123"));
  assert.equal(made.amount, 4399);
  assert.equal(made.currency, "USD");
  assert.match(made.checkoutUrl!, /^https:\/\/api\.uat\.pygcl\.com\//u);
  // The page's address is found again from what the payment row keeps.
  assert.equal(
    gateway.checkoutUrl(made.gatewayOrderId, made.keyId),
    made.checkoutUrl,
  );

  const { payload } = payglocal.requests.at(-1)!;
  assert.deepEqual(payload, {
    merchantTxnId: made.gatewayOrderId,
    merchantUniqueId: made.gatewayOrderId,
    paymentData: {
      totalAmount: "43.99",
      txnCurrency: "USD",
      billingData: {
        firstName: "Asha",
        lastName: "Rao Iyer",
        emailId: "asha@example.com",
      },
    },
    merchantCallbackURL: `https://api.academy.test/v1/payments/return/payglocal/${input.orderId}`,
  });
});

await test("only SENT_FOR_CAPTURE is paid; an unknown state is neither paid nor over", async () => {
  const { gatewayOrderId } = await gateway.createOrder(order());
  for (const [state, expected] of [
    ["INPROGRESS", "processing"],
    ["CREATED", "processing"],
    ["AUTHORIZED", "processing"],
    ["SOMETHING_NEW", "processing"],
    ["SENT_FOR_REFUND", "processing"],
    ["ABANDONED", "failed"],
    ["CUSTOMER_CANCELLED", "failed"],
    ["ISSUER_DECLINE", "failed"],
    ["GENERAL_DECLINE", "failed"],
    ["CONDITIONAL_DECLINE", "failed"],
    ["SENT_FOR_CAPTURE", "captured"],
  ] as const) {
    payglocal.settle(gatewayOrderId, state);
    const payment = await gateway.getPayment(gatewayOrderId);
    assert.equal(payment.status, expected, state);
    assert.equal(
      (await gateway.fetchOrder(gatewayOrderId)).status,
      expected === "captured" ? "paid" : "attempted",
      state,
    );
  }
  const payment = await gateway.getPayment(gatewayOrderId);
  // What was paid in (USD), not what it settles in (INR).
  assert.equal(payment.currency, "USD");
  assert.equal(payment.amount, 4399);
  assert.equal(payment.gatewayOrderId, gatewayOrderId);
  assert.equal(payment.method, "card");
  assert.equal(payment.cardNetwork, "VISA");
});

await test("an answer about another payment, or one that cannot be read, decides nothing", async () => {
  const { gatewayOrderId } = await gateway.createOrder(order());
  payglocal.settle(gatewayOrderId);
  const good = {
    gid: "gl_1",
    status: "SENT_FOR_CAPTURE",
    data: {
      merchantTxnId: gatewayOrderId,
      status: "SENT_FOR_CAPTURE",
      Amount: "43.99",
      txnCurrency: "USD",
    },
  };
  const hostile: unknown[] = [
    {
      ...good,
      data: { ...good.data, merchantTxnId: "abc123".padEnd(32, "0") },
    },
    { ...good, data: { ...good.data, merchantTxnId: undefined } },
    { ...good, data: { ...good.data, Amount: undefined } },
    { ...good, data: { ...good.data, Amount: "43.995" } },
    { ...good, data: { ...good.data, Amount: "-43.99" } },
    { ...good, data: { ...good.data, Amount: "4.399e1" } },
    { ...good, data: { ...good.data, txnCurrency: undefined } },
    { ...good, data: null },
    { ...good, gid: null },
    ["not", "an", "object"],
    "nonsense",
  ];
  for (const body of hostile) {
    payglocal.failNext(/^GET .*status$/u, 200, body);
    await assert.rejects(
      gateway.getPayment(gatewayOrderId),
      fails(502),
      JSON.stringify(body),
    );
  }
});

await test("a way to pay whose answer leaves txnCurrency out is read by the currency it has", async () => {
  const { gatewayOrderId } = await gateway.createOrder(order());
  for (const [data, currency, amount] of [
    [{ Amount: "43.99", Currency: "USD" }, "USD", 4399],
    [
      { upiTxnAmount: "100", upiTxnCurrency: "INR", Currency: "INR" },
      "INR",
      10000,
    ],
    // Where it is the settlement's, it is not the order's: kept for staff.
    [{ Amount: "43.99", Currency: "INR" }, "INR", 4399],
  ] as const) {
    payglocal.failNext(/^GET .*status$/u, 200, {
      gid: "gl_1",
      status: "SENT_FOR_CAPTURE",
      data: { merchantTxnId: gatewayOrderId, ...data },
    });
    const payment = await gateway.getPayment(gatewayOrderId);
    assert.deepEqual(
      [payment.status, payment.currency, payment.amount],
      ["captured", currency, amount],
    );
  }
});

await test("an id of unknown credentials is not asked about", async () => {
  const before = payglocal.requests.length;
  for (const id of ["ffffff".padEnd(32, "0"), "../x", "", "abc123"]) {
    await assert.rejects(gateway.getPayment(id), fails(503));
  }
  assert.equal(payglocal.requests.length, before);
});

await test("a payment made with earlier credentials is asked about with those", async () => {
  const { gatewayOrderId } = await gateway.createOrder(order());
  payglocal.settle(gatewayOrderId);
  const newer = new FakePayGlocal("newmerchant");
  const switched = new PayGlocalPaymentGateway({
    active: accountOf(newer, { ref: "def456", mode: "live" }),
    retired: [account],
    baseUrls: { test: baseUrl, live: "http://127.0.0.1:9" },
  });
  const payment = await switched.getPayment(gatewayOrderId);
  assert.equal(payment.status, "captured");
});

await test("the buyer is only ever sent to a page of PayGlocal's", async () => {
  for (const redirectUrl of [
    "https://evil.example/pay",
    "https://payglocal.in.evil.example/",
    "https://evilpayglocal.in/",
    "https://pygcl.com.evil.example/",
    "https://evilpygcl.com/",
    "https://payglocal.com.evil.example/",
    "https://evilpayglocal.com/",
    "http://api.payglocal.com/",
    "http://api.uat.pygcl.com/",
    "http://api.uat.payglocal.in/",
    "https://api.payglocal.in@evil.example/",
    "https://user@api.payglocal.in/",
    "javascript:alert(1)",
    "",
    null,
  ]) {
    payglocal.failNext(/paycollect$/u, 200, {
      gid: "gl_1",
      status: "INPROGRESS",
      data: { redirectUrl },
    });
    await assert.rejects(
      gateway.createOrder(order()),
      fails(502),
      String(redirectUrl),
    );
  }
});

await test("the live system's and the test system's own pages are opened", async () => {
  for (const redirectUrl of [
    "https://api.payglocal.com/gl/payflow-ui/?x-gl-token=t",
    "https://api.uat.pygcl.com/gl/payflow-ui/?x-gl-token=t",
    "https://api.prod.payglocal.in/gl/payflow-ui/?x-gl-token=t",
  ]) {
    payglocal.failNext(/paycollect$/u, 200, {
      gid: "gl_1",
      status: "INPROGRESS",
      data: { redirectUrl },
    });
    assert.equal((await gateway.createOrder(order())).checkoutUrl, redirectUrl);
  }
});

await test("PayGlocal refusing or not answering is told apart", async () => {
  payglocal.failNext(/paycollect$/u, 400);
  await assert.rejects(gateway.createOrder(order()), fails(400));
  payglocal.failNext(/paycollect$/u, 503);
  await assert.rejects(gateway.createOrder(order()), fails(503));
  const nowhere = new PayGlocalPaymentGateway({
    active: account,
    baseUrls: { test: "http://127.0.0.1:9" },
  });
  await assert.rejects(nowhere.createOrder(order()), fails(502));
  const unset = new PayGlocalPaymentGateway({ retired: [account] });
  await assert.rejects(unset.createOrder(order()), fails(503));
});

await test("credentials are accepted or refused by PayGlocal, not by us", async () => {
  assert.equal(await gateway.checkCredentials(account), "ok");
  assert.equal(
    await gateway.checkCredentials({ ...account, merchantId: "someoneelse" }),
    "rejected",
  );
  const otherKey = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  assert.equal(
    await gateway.checkCredentials({
      ...account,
      privateKey: otherKey.privateKey,
    }),
    "rejected",
  );
  payglocal.failNext(/status$/u, 503);
  assert.equal(await gateway.checkCredentials(account), "unreachable");
  payglocal.failNext(/status$/u, 400);
  assert.equal(await gateway.checkCredentials(account), "rejected");
});

await test("in a portfolio account, whose key it is is signed along", async () => {
  const fake = new FakePayGlocal("childmerchant");
  fake.keyMerchantId = "parentmerchant";
  const url = await fake.start();
  const portfolio = (changes: Partial<PayGlocalAccount>) => {
    const active = accountOf(fake, changes);
    const made = new PayGlocalPaymentGateway({
      active,
      baseUrls: { test: url },
    });
    return { active, made };
  };
  const { active, made } = portfolio({ keyMerchantId: "parentmerchant" });
  assert.equal(await made.checkCredentials(active), "ok");
  const { gatewayOrderId } = await made.createOrder(order());
  fake.settle(gatewayOrderId);
  assert.equal((await made.getPayment(gatewayOrderId)).status, "captured");
  for (const keyMerchantId of [undefined, "childmerchant", "another"]) {
    const wrong = portfolio({ keyMerchantId });
    assert.equal(await wrong.made.checkCredentials(wrong.active), "rejected");
  }
  // Named, but the same: nothing is added.
  assert.equal(
    await gateway.checkCredentials({
      ...account,
      keyMerchantId: account.merchantId,
    }),
    "ok",
  );
});

async function paid(amount = 4399) {
  const { gatewayOrderId } = await gateway.createOrder(order(amount));
  payglocal.settle(gatewayOrderId);
  return gatewayOrderId;
}

function refundOf(gatewayPaymentId: string, amount: number, key: string) {
  return {
    gatewayPaymentId,
    amount,
    currency: "USD",
    idempotencyKey: key,
  };
}

await test("full and partial refunds, in the payment's currency", async () => {
  const id = await paid();
  const full = await gateway.refundPayment(refundOf(id, 4399, "k1"));
  assert.equal(full.status, "processed");
  assert.equal(full.amount, 4399);
  assert.deepEqual(
    payglocal.refunds
      .filter((one) => one.of === id)
      .map((one) => [one.type, one.amount, one.currency]),
    [["F", "43.99", "USD"]],
  );
  assert.deepEqual(await gateway.fetchRefund(full.gatewayRefundId), {
    gatewayRefundId: full.gatewayRefundId,
    gatewayPaymentId: id,
    amount: 4399,
    currency: "USD",
    status: "processed",
  });

  const other = await paid();
  await gateway.refundPayment(refundOf(other, 1005, "k2"));
  assert.deepEqual(
    payglocal.refunds
      .filter((one) => one.of === other)
      .map((one) => [one.type, one.amount]),
    [["P", "10.05"]],
  );
  await assert.rejects(
    gateway.refundPayment({ ...refundOf(other, 100, "k3"), currency: "INR" }),
    fails(422),
  );
  await assert.rejects(
    gateway.refundPayment(refundOf(other, 4400, "k4")),
    fails(422),
  );
});

await test("asking again for a refund whose answer was lost makes no second one", async () => {
  const id = await paid();
  payglocal.loseNextAnswer(/refund$/u);
  await assert.rejects(
    gateway.refundPayment(refundOf(id, 1000, "same")),
    fails(503),
  );
  assert.equal(payglocal.refunds.filter((one) => one.of === id).length, 1);
  const first = await gateway.refundPayment(refundOf(id, 1000, "same"));
  const again = await gateway.refundPayment(refundOf(id, 1000, "same"));
  assert.equal(again.gatewayRefundId, first.gatewayRefundId);
  assert.equal(payglocal.refunds.filter((one) => one.of === id).length, 1);

  // It cannot be looked up: nothing is sent.
  payglocal.failNext(/^GET .*status$/u, 500);
  const posts = payglocal.countRequests(/^POST .*refund$/u);
  await assert.rejects(
    gateway.refundPayment(refundOf(id, 1000, "another")),
    fails(500),
  );
  assert.equal(payglocal.countRequests(/^POST .*refund$/u), posts);

  // It can be found by its key, whatever became of the answer.
  assert.equal(
    (
      await gateway.findRefund({
        gatewayPaymentId: id,
        idempotencyKey: "same",
      })
    )?.gatewayRefundId,
    first.gatewayRefundId,
  );
  for (const [status, body] of [
    [404, undefined],
    [400, { reasonCode: "GL-400-999", data: null }],
  ] as const) {
    payglocal.failNext(/^GET .*status$/u, status, body);
    assert.equal(
      await gateway.findRefund({
        gatewayPaymentId: id,
        idempotencyKey: "never",
      }),
      undefined,
    );
  }
  payglocal.failNext(/^GET .*status$/u, 400);
  await assert.rejects(
    gateway.findRefund({ gatewayPaymentId: id, idempotencyKey: "never" }),
    fails(400),
  );
  // The same code says credentials were not accepted: no proof of no refund.
  for (const [status, message] of [
    [420, "Authentication failed, please contact support"],
    [401, "Transaction not found"],
  ] as const) {
    payglocal.failNext(/^GET .*status$/u, status, {
      reasonCode: "GL-400-001",
      message,
      data: null,
    });
    await assert.rejects(
      gateway.findRefund({ gatewayPaymentId: id, idempotencyKey: "never" }),
      fails(status),
    );
  }

  // A question refused before anything is sent is no refusal of the refund.
  payglocal.failNext(/^GET .*status$/u, 400);
  await assert.rejects(
    gateway.refundPayment(refundOf(id, 1000, "another")),
    fails(502),
  );
  assert.equal(payglocal.countRequests(/^POST .*refund$/u), posts);

  // PayGlocal says it has seen the id, though it did not find it: unknown.
  payglocal.failNext(/^GET .*status$/u, 404);
  await assert.rejects(
    gateway.refundPayment(refundOf(id, 1000, "same")),
    fails(409),
  );
});

await test("a payment PayGlocal does not have the money of is not refunded", async () => {
  const { gatewayOrderId } = await gateway.createOrder(order());
  payglocal.settle(gatewayOrderId, "AUTHORIZED");
  await assert.rejects(
    gateway.refundPayment(refundOf(gatewayOrderId, 4399, "k")),
    fails(409),
  );
  assert.equal(
    payglocal.refunds.filter((one) => one.of === gatewayOrderId).length,
    0,
  );
});

await test("no webhook is accepted as proof of anything", async () => {
  assert.equal(gateway.verifyWebhookSignature(), false);
  assert.equal(
    gateway.normalizeWebhookEvent({ status: "SENT_FOR_CAPTURE" }).eventType,
    "ignored",
  );
});

await test("amounts are turned over in whole digits", () => {
  assert.equal(toDecimalAmount(4399, "USD"), "43.99");
  assert.equal(toDecimalAmount(5, "USD"), "0.05");
  assert.equal(toDecimalAmount(100, "INR"), "1.00");
  assert.equal(toDecimalAmount(500, "JPY"), "500");
  assert.throws(() => toDecimalAmount(0, "USD"));
  assert.throws(() => toDecimalAmount(1.5, "USD"));
  for (const [value, minor] of [
    ["43.99", 4399],
    ["43.9900", 4399],
    ["43.9", 4390],
    ["100", 10000],
    ["1699.0", 169900],
    [100, 10000],
    [1.1, 110],
    ["0.1", 10],
    ["43.991", null],
    ["", null],
    ["1,000", null],
    ["1e3", null],
    ["-1", null],
    ["0x10", null],
    [null, null],
    [{}, null],
  ] as const) {
    assert.equal(fromDecimalAmount(value, "USD"), minor, String(value));
  }
  assert.equal(fromDecimalAmount("500", "JPY"), 500);
  assert.equal(fromDecimalAmount("500.5", "JPY"), null);
});

await test("keys that cannot be used are refused with the reason", () => {
  const { credentials } = payglocal;
  const refused = (field: string) => (err: unknown) =>
    err instanceof PayGlocalKeyError && err.field === field;
  // A private key in the public key's place must not be read as one.
  assert.throws(
    () => parsePayGlocalPublicKey(credentials.privateKey),
    refused("publicKey"),
  );
  assert.throws(
    () => parsePayGlocalPrivateKey(credentials.publicKey),
    refused("privateKey"),
  );
  assert.throws(
    () => parsePayGlocalPublicKey("nonsense"),
    refused("publicKey"),
  );
  assert.throws(
    () =>
      parsePayGlocalPrivateKey(
        "-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----",
      ),
    refused("privateKey"),
  );
  const small = crypto.generateKeyPairSync("rsa", {
    modulusLength: 1024,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  assert.throws(
    () => parsePayGlocalPublicKey(small.publicKey),
    refused("publicKey"),
  );
  // PKCS#1 private keys and Windows line ends are read too.
  const pkcs1 = crypto
    .createPrivateKey(credentials.privateKey)
    .export({ type: "pkcs1", format: "pem" })
    .toString()
    .replaceAll("\n", "\r\n");
  assert.equal(parsePayGlocalPrivateKey(pkcs1).asymmetricKeyType, "rsa");

  const own = parsePayGlocalPrivateKey(credentials.privateKey);
  assert.equal(isSameKeyPair(crypto.createPublicKey(own), own), true);
  assert.equal(
    isSameKeyPair(parsePayGlocalPublicKey(credentials.publicKey), own),
    false,
  );
});
