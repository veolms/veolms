/**
 * PayGlocal: an admin connects it and gives it the payments from India, from
 * outside it, or both. The stand-in (setup/fake-payglocal.ts) speaks
 * PayGlocal's real protocol over HTTP and refuses what is not sealed and
 * signed right. Only PayGlocal's own answer to our question makes an order
 * paid: never the buyer's return, the browser or a notice. Payments stay
 * with the gateway, and the keys, they were started with.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { sql } from "kysely";

import { FakePayGlocal } from "./setup/fake-payglocal.ts";
import type { FlowClient } from "./setup/flow-app.ts";
import type { FlowCourse } from "./setup/flow-courses.ts";

const payglocal = new FakePayGlocal();
const other = new FakePayGlocal("secondmerchant");
// Before the API's config is read.
process.env.PAYGLOCAL_API_URL_TEST = await payglocal.start();
process.env.PAYGLOCAL_API_URL_LIVE = await other.start();

const { signedInAdmin, signedUpLearner, startFlowApp } =
  await import("./setup/flow-app.ts");
const { createCourse, myCourseIds } = await import("./setup/flow-courses.ts");
const { config } = await import("../../src/config.ts");
const { createPaymentRecoveryWorker } =
  await import("../../src/modules/commerce/fulfillment/payment-recovery.worker.ts");
const { createRefundReconciliationWorker } =
  await import("../../src/modules/commerce/fulfillment/refund-reconciliation.worker.ts");
const { academyGatewaysChanged } =
  await import("../../src/modules/commerce/payments/gateways/academy-gateways.ts");

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);

const FROM_JAPAN = { "cf-ipcountry": "JP" };
const FROM_INDIA = { "cf-ipcountry": "IN" };
const API = { host: "api.flow.test" };
const API_BASE = "https://api.flow.test/v1";

interface Settings {
  gateways: {
    provider: string;
    connected: boolean;
    mode: string | null;
    account: string | null;
    webhookUrl: string | null;
  }[];
  routing: { domestic: string | null; international: string | null };
  defaults: { domestic: string; international: string };
  testGatewaysAllowed: boolean;
}

interface CheckoutOrder {
  order: { id: string; status: string };
  gateway: {
    provider: string;
    gatewayOrderId: string;
    checkoutUrl?: string;
    amount: number;
    currency: string;
  } | null;
}

type Outcome = { outcome: string };

async function connect(
  client: FlowClient,
  fake: FakePayGlocal = payglocal,
  changes: Record<string, unknown> = {},
) {
  // These tests change more in a minute than an admin may.
  await sql`delete from rate_limit_counters`.execute(flow.database);
  return await client.request<Settings>(
    "PUT",
    "/v1/payments/gateways/payglocal",
    {
      mode: "test",
      ...fake.credentials,
      apiBaseUrl: API_BASE,
      ...changes,
    },
    API,
  );
}

async function route(
  domestic: string | null,
  international: string | null,
): Promise<Settings> {
  await sql`delete from rate_limit_counters`.execute(flow.database);
  const saved = await admin.put<Settings>("/v1/payments/gateway-routing", {
    domestic,
    international,
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  return saved.body.data!;
}

/** ₹3,499 in India, $43.99 outside it. */
async function dualPricedCourse(): Promise<FlowCourse> {
  const course = await createCourse(flow, { price: 3499 });
  const saved = await admin.request("PUT", `/v1/courses/${course.id}/pricing`, {
    price: 3499,
    salePrice: 3499,
    currency: "INR",
    international: {
      currency: "USD",
      priceMinor: 6499,
      salePriceMinor: 4399,
    },
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  return course;
}

function checkout(
  client: FlowClient,
  course: FlowCourse,
  headers: Record<string, string> = FROM_JAPAN,
  body: Record<string, unknown> = {},
) {
  return client.request<CheckoutOrder>(
    "POST",
    "/v1/checkout/orders",
    { items: [{ itemType: "course", courseId: course.id }], ...body },
    headers,
  );
}

async function startCheckout(
  client: FlowClient,
  course: FlowCourse,
  headers: Record<string, string> = FROM_JAPAN,
) {
  const response = await checkout(client, course, headers);
  assert.equal(response.status, 200, JSON.stringify(response.body));
  assert.ok(response.body.data?.gateway, "a paid order opens a gateway");
  const { order, gateway } = response.body.data;
  return { orderId: order.id, gateway: gateway! };
}

async function confirm(client: FlowClient, orderId: string) {
  const response = await client.post<Outcome>(
    `/v1/checkout/orders/${orderId}/confirm`,
  );
  assert.equal(response.status, 200, JSON.stringify(response.body));
  return response.body.data!.outcome;
}

async function webhookPath(): Promise<string> {
  const { body } = await admin.get<Settings>("/v1/payments/gateways");
  const url = body.data!.gateways.find(
    (one) => one.provider === "payglocal",
  )!.webhookUrl!;
  assert.ok(url.startsWith(`${API_BASE}/webhooks/payglocal/`));
  return new URL(url).pathname;
}

async function notice(body: unknown, path?: string) {
  return await flow
    .visitor()
    .request("POST", path ?? (await webhookPath()), JSON.stringify(body));
}

async function orderRow(orderId: string) {
  return await flow.database
    .selectFrom("orders")
    .selectAll()
    .where("id", "=", orderId)
    .executeTakeFirstOrThrow();
}

async function paymentRows(orderId: string) {
  return await flow.database
    .selectFrom("payments")
    .selectAll()
    .where("order_id", "=", orderId)
    .orderBy("created_at")
    .execute();
}

async function expireOrder(orderId: string, agoMs: number) {
  await flow.database
    .updateTable("orders")
    .set({ expires_at: new Date(Date.now() - agoMs) })
    .where("id", "=", orderId)
    .execute();
}

async function recover() {
  return await createPaymentRecoveryWorker({
    database: flow.database,
    paymentGateways: flow.services.paymentGateways,
    staleAfterMinutes: 0,
    // Every payment earlier test files left open is in this database too.
    batchSize: 10_000,
  }).recoverStalePayments();
}

function refundsOf(txnId: string) {
  return payglocal.refunds.filter((one) => one.of === txnId);
}

// ------------------------------------------------------ setting it up

await test("only those who manage payment gateways see or change them", async () => {
  const { client: learner } = await signedUpLearner(flow);
  for (const client of [flow.visitor(), learner]) {
    const expected = client === learner ? 403 : 401;
    for (const [method, url] of [
      ["GET", "/v1/payments/gateways"],
      ["PUT", "/v1/payments/gateways/payglocal"],
      ["POST", "/v1/payments/gateways/payglocal/check"],
      ["DELETE", "/v1/payments/gateways/payglocal"],
      ["PUT", "/v1/payments/gateway-routing"],
    ] as const) {
      const response = await client.request(
        method,
        url,
        url.endsWith("routing")
          ? { domestic: null, international: "payglocal" }
          : url.endsWith("payglocal") && method === "PUT"
            ? { mode: "test", ...payglocal.credentials, apiBaseUrl: API_BASE }
            : undefined,
      );
      assert.equal(response.status, expected, `${method} ${url}`);
    }
  }
});

await test("an academy that sets nothing up pays through Razorpay everywhere, as before", async () => {
  const { body } = await admin.get<Settings>("/v1/payments/gateways");
  assert.deepEqual(body.data!.routing, { domestic: null, international: null });
  assert.equal(body.data!.defaults.domestic, "razorpay");
  const payGlocal = body.data!.gateways.find(
    (one) => one.provider === "payglocal",
  )!;
  assert.equal(payGlocal.connected, false);

  const course = await dualPricedCourse();
  for (const [from, currency] of [
    [FROM_INDIA, "INR"],
    [FROM_JAPAN, "USD"],
  ] as const) {
    const { client } = await signedUpLearner(flow);
    const { gateway } = await startCheckout(client, course, from);
    assert.equal(gateway.provider, "razorpay");
    assert.equal(gateway.currency, currency);
  }
});

await test("PayGlocal cannot be chosen before it is connected", async () => {
  const refused = await admin.put("/v1/payments/gateway-routing", {
    domestic: null,
    international: "payglocal",
  });
  assert.equal(refused.status, 409);
  assert.equal(refused.body.error?.code, "PAYMENT_GATEWAY_NOT_CONNECTED");
  for (const provider of ["stripe", "mock", "free", "manual"]) {
    const none = await admin.put("/v1/payments/gateway-routing", {
      domestic: provider,
      international: null,
    });
    assert.equal(none.status, 409, provider);
  }
});

await test("details PayGlocal does not accept are not stored", async () => {
  const wrongKey = await connect(admin, payglocal, {
    privateKey: other.credentials.privateKey,
  });
  assert.equal(wrongKey.status, 400);
  assert.equal(wrongKey.body.error?.code, "PAYMENT_KEYS_REJECTED");
  for (const changes of [
    { publicKey: payglocal.credentials.privateKey },
    { privateKey: payglocal.credentials.publicKey },
    { publicKey: "nonsense" },
  ]) {
    const refused = await connect(admin, payglocal, changes);
    assert.equal(refused.status, 400);
    assert.equal(refused.body.error?.code, "PAYMENT_KEYS_INVALID");
    assert.ok(
      !JSON.stringify(refused.body).includes("PRIVATE KEY-----"),
      "a refusal does not carry the key back",
    );
  }
  // Buyers are only sent back to this API, over HTTPS.
  for (const apiBaseUrl of [
    "https://evil.example/v1",
    "http://api.flow.test/v1",
    "https://api.flow.test/v1?next=evil",
    "https://api.flow.test/elsewhere",
    "https://user@api.flow.test/v1",
  ]) {
    const refused = await connect(admin, payglocal, { apiBaseUrl });
    assert.equal(refused.status, 400, apiBaseUrl);
  }
  payglocal.failNext(/status$/u, 503);
  const unreachable = await connect(admin);
  assert.equal(unreachable.status, 409);
  assert.equal(unreachable.body.error?.code, "PAYMENT_GATEWAY_UNREACHABLE");

  const rows = await flow.database
    .selectFrom("creator_payment_configs")
    .select("id")
    .execute();
  assert.deepEqual(rows, []);
});

await test("connected, its keys are stored encrypted and never shown again", async () => {
  const connected = await connect(admin);
  assert.equal(connected.status, 200, JSON.stringify(connected.body));
  const seen = await admin.get<Settings>("/v1/payments/gateways");
  const shown = JSON.stringify([connected.body, seen.body]);
  const row = await flow.database
    .selectFrom("creator_payment_configs")
    .selectAll()
    .executeTakeFirstOrThrow();
  const stored = JSON.stringify(row);
  for (const secret of [
    payglocal.credentials.merchantId,
    payglocal.credentials.privateKey.split("\n")[1]!,
    payglocal.credentials.publicKey.split("\n")[1]!,
    payglocal.credentials.privateKeyId,
  ]) {
    assert.ok(!shown.includes(secret), "not sent back");
    assert.ok(!stored.includes(secret), "not stored as it is");
  }
  assert.equal(seen.headers["cache-control"], "private, no-store");
  const status = seen.body.data!.gateways.find(
    (one) => one.provider === "payglocal",
  )!;
  assert.equal(status.connected, true);
  assert.equal(status.mode, "test");

  const check = await admin.post<{ result: string }>(
    "/v1/payments/gateways/payglocal/check",
  );
  assert.equal(check.body.data?.result, "ok");

  // Connecting alone gives it no payments.
  const { client } = await signedUpLearner(flow);
  const { gateway } = await startCheckout(client, await dualPricedCourse());
  assert.equal(gateway.provider, "razorpay");
});

// ------------------------------------------------------------- routing

await test("each region's payments go to the gateway chosen for it", async () => {
  const course = await dualPricedCourse();
  for (const [domestic, international] of [
    ["razorpay", "payglocal"],
    ["payglocal", "razorpay"],
    ["payglocal", "payglocal"],
    ["razorpay", "razorpay"],
    [null, "payglocal"],
    [null, null],
  ] as const) {
    const settings = await route(domestic, international);
    assert.deepEqual(settings.routing, { domestic, international });
    for (const [headers, chosen, currency] of [
      [FROM_INDIA, domestic, "INR"],
      [FROM_JAPAN, international, "USD"],
      // An unknown country is priced, and so routed, as India; Tor as abroad.
      [{}, domestic, "INR"],
      [{ "cf-ipcountry": "XX" }, domestic, "INR"],
      [{ "cf-ipcountry": "T1" }, international, "USD"],
    ] as const) {
      const { client } = await signedUpLearner(flow);
      const { gateway } = await startCheckout(client, course, headers);
      assert.equal(gateway.provider, chosen ?? "razorpay");
      assert.equal(gateway.currency, currency);
    }
  }
});

await test("the browser cannot choose its gateway, price or currency", async () => {
  await route("razorpay", "payglocal");
  const course = await dualPricedCourse();
  const { client } = await signedUpLearner(flow);
  for (const body of [
    { provider: "razorpay" },
    { gateway: "razorpay" },
    { country: "IN" },
    { currency: "INR" },
    { region: "domestic" },
    { amount: 1 },
  ]) {
    const response = await checkout(client, course, FROM_JAPAN, body);
    if (response.status === 200) {
      assert.equal(response.body.data!.gateway!.provider, "payglocal");
      assert.equal(response.body.data!.gateway!.amount, 4399);
      assert.equal(response.body.data!.gateway!.currency, "USD");
    } else {
      assert.equal(response.status, 400);
    }
  }
});

// ------------------------------------------------------------- paying

await test("a buyer who pays and comes back is enrolled; reports count it in rupees", async () => {
  await route("razorpay", "payglocal");
  const course = await dualPricedCourse();
  const { client } = await signedUpLearner(flow);
  const { orderId, gateway } = await startCheckout(client, course);
  assert.equal(gateway.amount, 4399);
  assert.match(gateway.checkoutUrl!, /^https:\/\/api\.uat\.pygcl\.com\//u);
  const started = payglocal.transaction(gateway.gatewayOrderId);
  assert.equal(started.amount, "43.99");
  assert.equal(started.currency, "USD");
  assert.equal(
    started.callbackUrl,
    `${API_BASE}/payments/return/payglocal/${orderId}`,
  );

  payglocal.settle(gateway.gatewayOrderId);
  assert.equal(await confirm(client, orderId), "paid");
  assert.ok((await myCourseIds(client)).includes(course.id));
  const order = await orderRow(orderId);
  assert.equal(order.status, "paid");
  assert.equal(order.currency, "USD");
  // $43.99 at the flow tests' ₹95 a dollar.
  assert.equal(order.settlement_currency, "INR");
  assert.equal(Number(order.settlement_amount), 4399 * 95);
  // Asked again (a reload of the page), it is simply paid.
  assert.equal(await confirm(client, orderId), "paid");
});

await test("a rupee payment through PayGlocal", async () => {
  await route("payglocal", null);
  const course = await createCourse(flow, { pricing: "paid", price: 1_299 });
  const { client } = await signedUpLearner(flow);
  const { orderId, gateway } = await startCheckout(client, course, FROM_INDIA);
  assert.equal(payglocal.transaction(gateway.gatewayOrderId).amount, "1299.00");
  payglocal.settle(gateway.gatewayOrderId);
  assert.equal(await confirm(client, orderId), "paid");
  assert.equal((await orderRow(orderId)).settlement_amount, null);
});

await test("coming back proves nothing: the return only redirects to our own page", async () => {
  await route("razorpay", "payglocal");
  const course = await dualPricedCourse();
  const { client } = await signedUpLearner(flow);
  const { orderId } = await startCheckout(client, course);
  const before = payglocal.requests.length;
  const visitor = flow.visitor();
  for (const [method, body, headers] of [
    [
      "POST",
      "x-gl-token=forged&status=SENT_FOR_CAPTURE",
      { "content-type": "application/x-www-form-urlencoded" },
    ],
    ["POST", "{", { "content-type": "application/json" }],
    ["POST", "", { "content-type": "text/plain" }],
    ["GET", undefined, {}],
  ] as const) {
    const back = await visitor.request(
      method,
      `/v1/payments/return/payglocal/${orderId}?x-gl-token=forged&next=https://evil.example`,
      body,
      headers as Record<string, string>,
    );
    assert.equal(back.status, 303, `${method} ${JSON.stringify(back.body)}`);
    assert.equal(
      back.headers["location"],
      new URL(`/payment/${orderId}`, config.WEB_URL).toString(),
    );
  }
  const strange = await visitor.request(
    "GET",
    `/v1/payments/return/payglocal/${encodeURIComponent("//evil.example")}`,
  );
  assert.equal(
    strange.headers["location"],
    new URL("/purchase-history", config.WEB_URL).toString(),
  );
  assert.equal(payglocal.requests.length, before, "nothing was asked");
  assert.equal((await orderRow(orderId)).status, "pending");
  // Unpaid at PayGlocal, so whatever the browser reports, it is not paid.
  assert.equal(await confirm(client, orderId), "pending");
  const verified = await client.post("/v1/payments/verify", {
    orderId,
    gatewayOrderId: (await paymentRows(orderId))[0]!.gateway_order_id,
    gatewayPaymentId: (await paymentRows(orderId))[0]!.gateway_order_id,
    gatewaySignature: "forged",
  });
  assert.notEqual(verified.status, 200);
  assert.ok(!(await myCourseIds(client)).includes(course.id));
});

await test("another buyer's order can be neither confirmed nor seen", async () => {
  const course = await dualPricedCourse();
  const { client } = await signedUpLearner(flow);
  const { orderId, gateway } = await startCheckout(client, course);
  payglocal.settle(gateway.gatewayOrderId);
  const { client: stranger } = await signedUpLearner(flow);
  const refused = await stranger.post(`/v1/checkout/orders/${orderId}/confirm`);
  assert.equal(refused.status, 404);
  const visitor = await flow
    .visitor()
    .post(`/v1/checkout/orders/${orderId}/confirm`);
  assert.equal(visitor.status, 401);
  assert.equal((await orderRow(orderId)).status, "pending");

  // One's own order cannot be paid with another's transaction either.
  const mine = await startCheckout(stranger, course);
  const borrowed = await stranger.post("/v1/payments/verify", {
    orderId: mine.orderId,
    gatewayOrderId: gateway.gatewayOrderId,
  });
  assert.notEqual(borrowed.status, 200);
  const named = await stranger.post("/v1/payments/verify", {
    orderId: mine.orderId,
    gatewayOrderId: mine.gateway.gatewayOrderId,
    gatewayPaymentId: gateway.gatewayOrderId,
  });
  assert.notEqual(named.status, 200);
  assert.ok(!(await myCourseIds(stranger)).includes(course.id));
});

await test("a declined or cancelled payment frees the buyer to try again, in a new transaction", async () => {
  const course = await dualPricedCourse();
  for (const state of ["CUSTOMER_CANCELLED", "ISSUER_DECLINE", "ABANDONED"]) {
    const { client } = await signedUpLearner(flow);
    const first = await startCheckout(client, course);
    payglocal.settle(first.gateway.gatewayOrderId, state);
    assert.equal(await confirm(client, first.orderId), "not_paid", state);
    assert.equal((await orderRow(first.orderId)).status, "cancelled");

    const second = await startCheckout(client, course);
    assert.notEqual(second.orderId, first.orderId);
    assert.notEqual(
      second.gateway.gatewayOrderId,
      first.gateway.gatewayOrderId,
    );
    payglocal.settle(second.gateway.gatewayOrderId);
    assert.equal(await confirm(client, second.orderId), "paid");
  }
});

await test("an order continued after its payment ended gets a new transaction; the old one stays on record", async () => {
  const course = await dualPricedCourse();
  const { client } = await signedUpLearner(flow);
  const first = await startCheckout(client, course);
  // Pressing Pay again with the page still open continues the same payment.
  const again = await startCheckout(client, course);
  assert.equal(again.orderId, first.orderId);
  assert.equal(again.gateway.gatewayOrderId, first.gateway.gatewayOrderId);
  assert.equal(again.gateway.checkoutUrl, first.gateway.checkoutUrl);

  payglocal.settle(first.gateway.gatewayOrderId, "CONDITIONAL_DECLINE");
  const second = await startCheckout(client, course);
  assert.equal(second.orderId, first.orderId);
  assert.notEqual(second.gateway.gatewayOrderId, first.gateway.gatewayOrderId);
  assert.deepEqual(
    (await paymentRows(first.orderId)).map((row) => [
      row.gateway_order_id,
      row.status,
    ]),
    [
      [first.gateway.gatewayOrderId, "failed"],
      [second.gateway.gatewayOrderId, "initiated"],
    ],
  );

  // The second try pays the order; then the first is completed after all.
  payglocal.settle(second.gateway.gatewayOrderId);
  assert.equal(await confirm(client, first.orderId), "paid");
  payglocal.settle(first.gateway.gatewayOrderId);
  await recover();
  assert.deepEqual(
    refundsOf(first.gateway.gatewayOrderId).map((one) => one.amount),
    ["43.99"],
    "the second payment goes back",
  );
  assert.deepEqual(refundsOf(second.gateway.gatewayOrderId), []);
  assert.equal((await orderRow(first.orderId)).status, "paid");
  assert.ok((await myCourseIds(client)).includes(course.id));
});

await test("PayGlocal not answering leaves the order as it is, to be asked about again", async () => {
  const course = await dualPricedCourse();
  const { client } = await signedUpLearner(flow);
  const { orderId, gateway } = await startCheckout(client, course);
  payglocal.settle(gateway.gatewayOrderId);
  payglocal.failNext(/status$/u, 503);
  assert.equal(await confirm(client, orderId), "pending");
  assert.equal((await orderRow(orderId)).status, "pending");
  assert.equal(await confirm(client, orderId), "paid");
});

await test("not knowing is never shown as not paid, even for an order already closed", async () => {
  const course = await dualPricedCourse();
  const { client } = await signedUpLearner(flow);
  const { orderId, gateway } = await startCheckout(client, course);
  payglocal.settle(gateway.gatewayOrderId);
  await flow.database
    .updateTable("orders")
    .set({ status: "cancelled" })
    .where("id", "=", orderId)
    .execute();
  payglocal.failNext(/status$/u, 503);
  assert.equal(await confirm(client, orderId), "pending");
  // Recorded by a notice first, it is still told as money taken.
  await notice(payglocal.webhookBody(gateway.gatewayOrderId));
  assert.equal(await confirm(client, orderId), "not_accepted");
  assert.equal(refundsOf(gateway.gatewayOrderId).length, 1);
});

await test("past the time a payment window has, the next try gets a new page", async () => {
  const course = await dualPricedCourse();
  const { client } = await signedUpLearner(flow);
  const first = await startCheckout(client, course);
  await flow.database
    .updateTable("payments")
    .set({ created_at: new Date(Date.now() - 13 * 60 * 1000) })
    .where("gateway_order_id", "=", first.gateway.gatewayOrderId)
    .execute();
  const second = await startCheckout(client, course);
  assert.equal(second.orderId, first.orderId);
  assert.notEqual(second.gateway.gatewayOrderId, first.gateway.gatewayOrderId);
  // Paid on the old page after all: delivered, and the new one, paid as
  // well, goes back.
  payglocal.settle(first.gateway.gatewayOrderId);
  assert.equal(await confirm(client, first.orderId), "paid");
  payglocal.settle(second.gateway.gatewayOrderId);
  await notice(payglocal.webhookBody(second.gateway.gatewayOrderId));
  assert.deepEqual(refundsOf(first.gateway.gatewayOrderId), []);
  assert.equal(refundsOf(second.gateway.gatewayOrderId).length, 1);
});

await test("a change of the settings does not take the gateway from a payment under way", async () => {
  const gateways = flow.services.paymentGateways;
  await gateways.ready!();
  academyGatewaysChanged();
  assert.equal(gateways.get("payglocal")?.providerName, "payglocal");
  assert.equal(gateways.forCountry("JP").providerName, "payglocal");
});

await test("a checkout PayGlocal cannot start is refused, never sent to another gateway", async () => {
  const course = await dualPricedCourse();
  const { client } = await signedUpLearner(flow);
  const razorpayOrders = flow.gateway.orders.length;
  payglocal.failNext(/paycollect$/u, 503);
  const refused = await checkout(client, course);
  assert.ok(refused.status >= 500, String(refused.status));
  assert.equal(flow.gateway.orders.length, razorpayOrders);
  // Nothing is left standing in the way of the next try.
  const { gateway } = await startCheckout(client, course);
  assert.equal(gateway.provider, "payglocal");
});

// ------------------------------------------------------------- notices

await test("a notice has the payment asked about; repeated, it changes nothing more", async () => {
  const course = await dualPricedCourse();
  const { client } = await signedUpLearner(flow);
  const { orderId, gateway } = await startCheckout(client, course);
  payglocal.settle(gateway.gatewayOrderId);
  const body = payglocal.webhookBody(gateway.gatewayOrderId);
  const answers = await Promise.all([notice(body), notice(body), notice(body)]);
  assert.deepEqual(
    answers.map((one) => one.status),
    [200, 200, 200],
  );
  assert.equal((await notice(body)).status, 200);
  assert.equal((await orderRow(orderId)).status, "paid");
  assert.ok((await myCourseIds(client)).includes(course.id));
  assert.deepEqual(refundsOf(gateway.gatewayOrderId), []);
  assert.equal((await paymentRows(orderId)).length, 1);
});

await test("a forged notice pays nothing", async () => {
  const course = await dualPricedCourse();
  const { client } = await signedUpLearner(flow);
  const { orderId, gateway } = await startCheckout(client, course);
  const forged = {
    ...payglocal.webhookBody(gateway.gatewayOrderId),
    status: "SENT_FOR_CAPTURE",
  };
  // With the right address: PayGlocal is asked, and says it is not paid.
  assert.equal((await notice(forged)).status, 200);
  // With a wrong one: nothing is asked.
  const before = payglocal.requests.length;
  assert.equal(
    (await notice(forged, "/v1/webhooks/payglocal/guessed")).status,
    404,
  );
  // The shared webhook address takes nothing of PayGlocal's.
  assert.equal((await notice(forged, "/v1/webhooks/payglocal")).status, 400);
  for (const body of [
    null,
    [],
    "text",
    {},
    { merchantTxnId: 1 },
    { merchantTxnId: "x".repeat(32) },
    { merchantTxnId: "0".repeat(32) },
    { merchantTxnId: { $ne: null } },
  ]) {
    assert.equal((await notice(body)).status, 200, JSON.stringify(body));
  }
  assert.equal(payglocal.requests.length, before);
  assert.equal((await orderRow(orderId)).status, "pending");
  assert.ok(!(await myCourseIds(client)).includes(course.id));
});

await test("a notice that cannot be checked is answered with an error, so it is sent again", async () => {
  const course = await dualPricedCourse();
  const { client } = await signedUpLearner(flow);
  const { orderId, gateway } = await startCheckout(client, course);
  payglocal.settle(gateway.gatewayOrderId);
  const body = payglocal.webhookBody(gateway.gatewayOrderId);
  payglocal.failNext(/status$/u, 503);
  assert.ok((await notice(body)).status >= 500);
  assert.equal((await notice(body)).status, 200);
  assert.equal((await orderRow(orderId)).status, "paid");
});

// ------------------------------------------- amounts, lateness, recovery

await test("another sum or currency than the order's buys nothing, and is listed for staff", async () => {
  const course = await dualPricedCourse();
  for (const changes of [
    { amount: "0.50" },
    { amount: "43.98" },
    { amount: "4399.00" },
    { currency: "INR" },
  ]) {
    for (const by of ["confirm", "notice", "recovery", "resume"] as const) {
      const { client } = await signedUpLearner(flow);
      const { orderId, gateway } = await startCheckout(client, course);
      payglocal.settle(gateway.gatewayOrderId, "SENT_FOR_CAPTURE", changes);
      if (by === "confirm") {
        assert.equal(await confirm(client, orderId), "not_accepted");
      } else if (by === "notice") {
        await notice(payglocal.webhookBody(gateway.gatewayOrderId));
      } else if (by === "recovery") {
        await recover();
      } else {
        assert.notEqual((await checkout(client, course)).status, 200);
      }
      const label = `${JSON.stringify(changes)} by ${by}`;
      const [payment] = await paymentRows(orderId);
      assert.equal(payment!.status, "captured", label);
      assert.equal(payment!.error_code, "CAPTURED_AFTER_ORDER_PAID", label);
      assert.notEqual((await orderRow(orderId)).status, "paid", label);
      assert.ok(!(await myCourseIds(client)).includes(course.id), label);
      // The sum to return is in doubt, so a person returns it.
      assert.deepEqual(refundsOf(gateway.gatewayOrderId), [], label);
    }
  }
  const listed = await admin.get<unknown>("/v1/orders/needs-refund");
  assert.equal(listed.status, 200);
  assert.match(JSON.stringify(listed.body), /payglocal/u);
});

await test("a payment the buyer never came back from is found by the recovery cycle", async () => {
  const course = await dualPricedCourse();
  const { client } = await signedUpLearner(flow);
  const { orderId, gateway } = await startCheckout(client, course);
  payglocal.settle(gateway.gatewayOrderId);
  await recover();
  assert.equal((await orderRow(orderId)).status, "paid");
  assert.ok((await myCourseIds(client)).includes(course.id));
});

await test("money that arrives long after the order expired goes back in full", async () => {
  const course = await dualPricedCourse();
  const { client } = await signedUpLearner(flow);
  const { orderId, gateway } = await startCheckout(client, course);
  await expireOrder(orderId, 3 * 60 * 60 * 1000);
  payglocal.settle(gateway.gatewayOrderId);
  assert.equal(await confirm(client, orderId), "not_accepted");
  assert.deepEqual(
    refundsOf(gateway.gatewayOrderId).map((one) => [one.type, one.amount]),
    [["F", "43.99"]],
  );
  assert.ok(!(await myCourseIds(client)).includes(course.id));

  // Within the grace it is still a purchase.
  const { client: prompt } = await signedUpLearner(flow);
  const late = await startCheckout(prompt, course);
  await expireOrder(late.orderId, 5 * 60 * 1000);
  payglocal.settle(late.gateway.gatewayOrderId);
  assert.equal(await confirm(prompt, late.orderId), "paid");
});

// ------------------------------------------------------------- refunds

async function buy(course: FlowCourse) {
  const { client } = await signedUpLearner(flow);
  const started = await startCheckout(client, course);
  payglocal.settle(started.gateway.gatewayOrderId);
  assert.equal(await confirm(client, started.orderId), "paid");
  return { client, ...started };
}

await test("staff refund part of a dollar payment, then the rest, in dollars", async () => {
  const course = await dualPricedCourse();
  const { client, orderId, gateway } = await buy(course);
  const part = await admin.post("/v1/refunds", {
    orderId,
    amount: 1000,
    idempotencyKey: crypto.randomUUID(),
  });
  assert.equal(part.status, 200, JSON.stringify(part.body));
  assert.equal((await orderRow(orderId)).status, "partially_refunded");
  const rest = await admin.post("/v1/refunds", {
    orderId,
    idempotencyKey: crypto.randomUUID(),
  });
  assert.equal(rest.status, 200, JSON.stringify(rest.body));
  assert.deepEqual(
    refundsOf(gateway.gatewayOrderId).map((one) => [
      one.type,
      one.amount,
      one.currency,
    ]),
    [
      ["P", "10.00", "USD"],
      ["P", "33.99", "USD"],
    ],
  );
  assert.equal((await orderRow(orderId)).status, "refunded");
  assert.ok(!(await myCourseIds(client)).includes(course.id));
});

await test("a refund whose answer was lost is not made twice", async () => {
  const { orderId, gateway } = await buy(await dualPricedCourse());
  const request = { orderId, idempotencyKey: crypto.randomUUID() };
  payglocal.loseNextAnswer(/refund$/u);
  const lost = await admin.post("/v1/refunds", request);
  assert.ok(lost.status >= 500, String(lost.status));
  assert.equal(refundsOf(gateway.gatewayOrderId).length, 1, "it was made");
  assert.equal((await orderRow(orderId)).status, "paid", "not known yet");
  const again = await admin.post("/v1/refunds", request);
  assert.equal(again.status, 200, JSON.stringify(again.body));
  assert.equal((await orderRow(orderId)).status, "refunded");
  const replay = await admin.post("/v1/refunds", request);
  assert.equal(replay.status, 200);
  assert.equal(refundsOf(gateway.gatewayOrderId).length, 1);
});

await test("a refund whose answer was lost, asked for without a key, is found by the reconciliation cycle", async () => {
  const reconcile = () =>
    createRefundReconciliationWorker({
      database: flow.database,
      paymentGateways: flow.services.paymentGateways,
      staleAfterMinutes: 0,
      batchSize: 10_000,
    }).reconcileStaleRefunds();
  const { client, orderId, gateway } = await buy(await dualPricedCourse());
  payglocal.loseNextAnswer(/refund$/u);
  const lost = await admin.post("/v1/refunds", { orderId });
  assert.ok(lost.status >= 500, String(lost.status));
  // It still counts against what may be refunded.
  const again = await admin.post("/v1/refunds", { orderId });
  assert.notEqual(again.status, 200);

  // Not released, however old, while PayGlocal cannot be asked.
  await flow.database
    .updateTable("refunds")
    .set({ created_at: new Date(Date.now() - 30 * 60 * 60 * 1000) })
    .where("order_id", "=", orderId)
    .execute();
  payglocal.failNext(/status$/u, 503);
  await reconcile();
  const { status } = await flow.database
    .selectFrom("refunds")
    .select("status")
    .where("order_id", "=", orderId)
    .executeTakeFirstOrThrow();
  assert.equal(status, "pending");

  await reconcile();
  assert.equal((await orderRow(orderId)).status, "refunded");
  assert.equal(refundsOf(gateway.gatewayOrderId).length, 1);
  assert.equal((await myCourseIds(client)).length, 0);
});

await test("no more than was paid is refunded", async () => {
  const { orderId, gateway } = await buy(await dualPricedCourse());
  const tooMuch = await admin.post("/v1/refunds", { orderId, amount: 4400 });
  assert.notEqual(tooMuch.status, 200);
  assert.deepEqual(refundsOf(gateway.gatewayOrderId), []);
});

// ---------------------------------------- switching, replacing, removing

await test("switching gateways leaves payments under way with theirs", async () => {
  await route("razorpay", "payglocal");
  const course = await dualPricedCourse();
  const open = await signedUpLearner(flow);
  const started = await startCheckout(open.client, course);
  const bought = await buy(course);
  const { client: inRazorpay } = await signedUpLearner(flow);

  await route("payglocal", "razorpay");
  // A new order abroad goes to Razorpay now…
  const switched = await startCheckout(inRazorpay, course);
  assert.equal(switched.gateway.provider, "razorpay");
  // …while the one under way continues, and is settled, at PayGlocal.
  const continued = await startCheckout(open.client, course);
  assert.equal(
    continued.gateway.gatewayOrderId,
    started.gateway.gatewayOrderId,
  );
  payglocal.settle(started.gateway.gatewayOrderId);
  await notice(payglocal.webhookBody(started.gateway.gatewayOrderId));
  assert.equal((await orderRow(started.orderId)).status, "paid");
  // And what was bought through it is refunded through it.
  const refund = await admin.post("/v1/refunds", {
    orderId: bought.orderId,
    idempotencyKey: crypto.randomUUID(),
  });
  assert.equal(refund.status, 200, JSON.stringify(refund.body));
  assert.equal(refundsOf(bought.gateway.gatewayOrderId).length, 1);

  // A payment begun at Razorpay stays there when its region is given away.
  await route(null, "payglocal");
  const atRazorpay = await startCheckout(inRazorpay, course);
  assert.equal(atRazorpay.gateway.provider, "razorpay");
  assert.equal(
    atRazorpay.gateway.gatewayOrderId,
    switched.gateway.gatewayOrderId,
  );
});

await test("PayGlocal cannot be disconnected while payments are given to it", async () => {
  await route(null, "payglocal");
  const refused = await admin.delete("/v1/payments/gateways/payglocal");
  assert.equal(refused.status, 409);
  assert.equal(refused.body.error?.code, "PAYMENT_GATEWAY_IN_USE");
});

await test("with new keys, older payments are still settled and refunded with theirs", async () => {
  await route(null, "payglocal");
  const course = await dualPricedCourse();
  const { client } = await signedUpLearner(flow);
  const started = await startCheckout(client, course);
  const bought = await buy(course);
  const address = await webhookPath();

  // The second account is live, at another address, with keys of its own.
  const replaced = await connect(admin, other, { mode: "live" });
  assert.equal(replaced.status, 200, JSON.stringify(replaced.body));
  assert.equal(await webhookPath(), address, "PayGlocal keeps its address");
  const { client: newBuyer } = await signedUpLearner(flow);
  const atNew = await startCheckout(newBuyer, course);
  assert.equal(other.transaction(atNew.gateway.gatewayOrderId).amount, "43.99");

  payglocal.settle(started.gateway.gatewayOrderId);
  assert.equal(await confirm(client, started.orderId), "paid");
  const refund = await admin.post("/v1/refunds", {
    orderId: bought.orderId,
    idempotencyKey: crypto.randomUUID(),
  });
  assert.equal(refund.status, 200, JSON.stringify(refund.body));
  assert.equal(refundsOf(bought.gateway.gatewayOrderId).length, 1);
  assert.equal(other.refunds.length, 0);
});

await test("disconnected, it takes no new payments and still settles the old ones", async () => {
  await connect(admin);
  await route(null, "payglocal");
  const course = await dualPricedCourse();
  const { client } = await signedUpLearner(flow);
  const started = await startCheckout(client, course);

  await route(null, null);
  const removed = await admin.delete<Settings>(
    "/v1/payments/gateways/payglocal",
  );
  assert.equal(removed.status, 200, JSON.stringify(removed.body));
  assert.equal(
    (await admin.delete("/v1/payments/gateways/payglocal")).status,
    404,
  );
  const refused = await admin.put("/v1/payments/gateway-routing", {
    domestic: "payglocal",
    international: null,
  });
  assert.equal(refused.status, 409);
  const { client: next } = await signedUpLearner(flow);
  assert.equal(
    (await startCheckout(next, course)).gateway.provider,
    "razorpay",
  );
  payglocal.settle(started.gateway.gatewayOrderId);
  await recover();
  assert.equal((await orderRow(started.orderId)).status, "paid");
});

await test("stored keys that cannot be read stop PayGlocal's payments, and no others", async () => {
  assert.equal((await connect(admin)).status, 200);
  await route("razorpay", "payglocal");
  const course = await dualPricedCourse();
  const { encrypted_key_secret: kept } = await flow.database
    .selectFrom("creator_payment_configs")
    .select("encrypted_key_secret")
    .where("is_active", "=", true)
    .executeTakeFirstOrThrow();
  const put = async (value: string) => {
    await flow.database
      .updateTable("creator_payment_configs")
      .set({ encrypted_key_secret: value })
      .where("is_active", "=", true)
      .execute();
    academyGatewaysChanged();
  };
  await put("00:00:00");
  const abroad = await checkout(
    (await signedUpLearner(flow)).client,
    course,
    FROM_JAPAN,
  );
  assert.ok(abroad.status >= 500, String(abroad.status));
  const home = await startCheckout(
    (await signedUpLearner(flow)).client,
    course,
    FROM_INDIA,
  );
  assert.equal(home.gateway.provider, "razorpay");
  const check = await admin.post<{ result: string }>(
    "/v1/payments/gateways/payglocal/check",
  );
  assert.equal(check.body.data?.result, "rejected");
  await put(kept);
  const back = await startCheckout(
    (await signedUpLearner(flow)).client,
    course,
  );
  assert.equal(back.gateway.provider, "payglocal");
});

await test("on a live site, learners' payments are never given to test keys", async () => {
  await route(null, null);
  assert.equal((await connect(admin)).status, 200);
  const live = config as { PRODUCTION_DEPLOYMENT: boolean };
  const keys = config as { RAZORPAY_KEY_ID?: string };
  const testKey = keys.RAZORPAY_KEY_ID!;
  for (const [make, undo] of [
    [
      () => (live.PRODUCTION_DEPLOYMENT = true),
      () => (live.PRODUCTION_DEPLOYMENT = false),
    ],
    [
      () => (keys.RAZORPAY_KEY_ID = "rzp_live_flow"),
      () => (keys.RAZORPAY_KEY_ID = testKey),
    ],
  ] as const) {
    make();
    try {
      const refused = await admin.put("/v1/payments/gateway-routing", {
        domestic: null,
        international: "payglocal",
      });
      assert.equal(refused.status, 409);
      assert.equal(refused.body.error?.code, "TEST_GATEWAY_NOT_ALLOWED");

      // Live keys may be chosen, and test ones cannot take their place.
      assert.equal((await connect(admin, other, { mode: "live" })).status, 200);
      await route(null, "payglocal");
      const back = await connect(admin);
      assert.equal(back.status, 409);
      assert.equal(back.body.error?.code, "TEST_GATEWAY_NOT_ALLOWED");
      await route(null, null);

      // Chosen while this was a test site, and the site went live.
      undo();
      assert.equal((await connect(admin)).status, 200);
      await route(null, "payglocal");
      make();
      academyGatewaysChanged();
      const { client } = await signedUpLearner(flow);
      const started = await checkout(client, await dualPricedCourse());
      assert.ok(started.status >= 500, String(started.status));
      await route(null, null);
    } finally {
      undo();
    }
    assert.equal((await connect(admin)).status, 200);
  }
});

await test("with the key of a portfolio account, payments and refunds work from what is stored", async () => {
  assert.equal((await connect(admin)).status, 200);
  payglocal.keyMerchantId = "parentmerchant";
  try {
    const refused = await connect(admin);
    assert.equal(refused.status, 400);
    assert.equal(refused.body.error?.code, "PAYMENT_KEYS_REJECTED");

    const connected = await connect(admin, payglocal, {
      privateKeyMerchantId: "parentmerchant",
    });
    assert.equal(connected.status, 200, JSON.stringify(connected.body));
    await route(null, "payglocal");
    const { client } = await signedUpLearner(flow);
    const started = await startCheckout(client, await dualPricedCourse());
    payglocal.settle(started.gateway.gatewayOrderId);
    assert.equal(await confirm(client, started.orderId), "paid");
    const refunded = await admin.post("/v1/refunds", {
      orderId: started.orderId,
    });
    assert.ok(refunded.status < 300, JSON.stringify(refunded.body));
    assert.equal(refundsOf(started.gateway.gatewayOrderId).length, 1);
    await route(null, null);
  } finally {
    payglocal.keyMerchantId = undefined;
  }
});

await flow.close();
await payglocal.stop();
await other.stop();
