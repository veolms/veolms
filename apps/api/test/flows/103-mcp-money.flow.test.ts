/**
 * An AI app reads orders without who bought, and asks for refunds, coupons
 * and bundles that wait for the person's click and a fresh code.
 */
import "./setup/mcp-env.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

import { clearAllCaches } from "@veolms/api-core";
import { sql } from "kysely";

import { SURPLUS_CAPTURE_ERROR_CODE } from "../../src/modules/commerce/payments/surplus-payment.ts";

import {
  signedUpLearner,
  startFlowApp,
  type FlowClient,
} from "./setup/flow-app.ts";
import {
  createCourse,
  myCourseIds,
  type FlowCourse,
} from "./setup/flow-courses.ts";
import { startMcp } from "./setup/flow-mcp.ts";
import { takeABreak } from "./setup/flow-tool-calls.ts";

const flow = await startFlowApp();
const { admin, connected, close } = await startMcp(flow);
const boss = await connected("moneyboss", "admin");
const seller = await connected("moneyseller", "admin");
const teacher = await connected("moneyteacher", "instructor");
type Who = typeof boss;
type Input = Record<string, unknown>;

const course = await createCourse(flow, { title: "Paid course", price: 499 });
const other = await createCourse(flow, { title: "Other course", price: 299 });
clearAllCaches();

const made = await signedUpLearner(flow, "meerastandsout");
await flow.database
  .updateTable("users")
  .set({ display_name: "Meera Xylophone", phone_no: "+919812345672" })
  .where("id", "=", made.userId)
  .execute();
const { username, email } = await flow.database
  .selectFrom("users")
  .select(["username", "email"])
  .where("id", "=", made.userId)
  .executeTakeFirstOrThrow();
const UTR = "UTR99887766";
const REASON = "Meera here, my cousin paid";
const secrets = [
  "Meera",
  "Xylophone",
  "9812345672",
  UTR,
  REASON,
  username,
  email!,
  made.userId,
];

async function buy(client: FlowClient, of: FlowCourse) {
  const started = await client.post<{
    order: { id: string };
    gateway: { gatewayOrderId: string };
  }>("/v1/checkout/orders", {
    items: [{ itemType: "course", courseId: of.id }],
  });
  assert.equal(started.status, 200, JSON.stringify(started.body));
  const { order, gateway } = started.body.data!;
  const paid = flow.gateway.pay(gateway.gatewayOrderId);
  const done = await client.post("/v1/payments/verify", {
    orderId: order.id,
    gatewayOrderId: gateway.gatewayOrderId,
    ...paid,
  });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  secrets.push(paid.gatewayPaymentId);
  return order.id;
}
/** What the academy earned today; other tests sell on the same day. */
const earnedToday = async () => {
  const today = new Date().toISOString().slice(0, 10);
  clearAllCaches();
  const { data } = (await boss.act("insights_read", "overview", {
    from: today,
    to: today,
  })) as { data: { overview: { netRevenue: { value: number } } } };
  return data.overview.netRevenue.value;
};
const earnedBefore = await earnedToday();
const orderId = await buy(made.client, course);

function noPerson(text: string, where: string) {
  for (const secret of secrets)
    assert.ok(
      !text.toLowerCase().includes(secret.toLowerCase()),
      `${where} gives "${secret}" away: ${text}`,
    );
}
const read = async (who: Who, action: string, input: Input = {}) => {
  const answer = await who.act("money_read", action, input);
  noPerson(JSON.stringify(answer), action);
  return answer.data as Input;
};
const refused = async (
  who: Who,
  action: string,
  input: Input,
  door = "money_change",
) => {
  await takeABreak(flow, who.userId);
  const answer = await who.call(door, { action, input });
  assert.equal(answer.isError, true, `${action}: ${answer.text}`);
  noPerson(answer.text, action);
  return answer.text;
};
interface Page {
  summary: string;
  proofNeeded: boolean;
  warning: string | null;
  changes: { field: string; before: unknown; after: unknown }[];
}
const asks = async (who: Who, action: string, input: Input) => {
  const answer = await who.act("money_change", action, input);
  assert.equal(answer.status, "waiting_for_confirm", JSON.stringify(answer));
  noPerson(JSON.stringify(answer), action);
  const id = answer.confirmId as string;
  const page = (await who.browser.get<Page>(`/v1/ai-actions/${id}`)).body.data!;
  assert.equal(page.proofNeeded, true, action);
  // The chat and the page both say in words what becomes of the course.
  if ("keepAccess" in input)
    for (const text of [answer.summary as string, page.summary])
      assert.match(
        text,
        input.keepAccess ? /learner keeps access/u : /learner loses access/u,
      );
  return { id, page };
};
const click = (who: Who, id: string) =>
  who.browser.post<{ state: string; error: string | null }>(
    `/v1/ai-actions/${id}/confirm`,
    { proof: { kind: "code", code: who.backupCodes.shift()! } },
  );
const confirmed = async (who: Who, action: string, input: Input) => {
  const { id, page } = await asks(who, action, input);
  const done = await click(who, id);
  assert.equal(
    done.body.data?.state,
    "done",
    `${action}: ${JSON.stringify(done.body)}`,
  );
  return page;
};
const refundsOf = async (id: string) =>
  await flow.database
    .selectFrom("refunds")
    .select(["amount", "status"])
    .where("order_id", "=", id)
    .execute();

let buyer: string;

await test("orders are read with codes, and found only by a whole number or a code", async () => {
  const { orders } = (await read(boss, "orders")) as {
    orders: { learnerCode: string; orderNumber: string; orderId: string }[];
  };
  const mine = orders.find((one) => one.orderId === orderId)!;
  buyer = mine.learnerCode;
  assert.match(buyer, /^L-/u);
  const by = async (input: Input) =>
    ((await read(boss, "orders", input)).orders as Input[]).length;
  assert.equal(await by({ orderNumber: mine.orderNumber }), 1);
  assert.equal(await by({ orderNumber: mine.orderNumber.slice(0, -2) }), 0);
  assert.equal(await by({ orderNumber: "Meera" }), 0);
  assert.equal(await by({ learner: buyer }), 1);
  const opened = await read(boss, "open_order", { orderId });
  assert.equal(opened.totalAmount, 49_900);
  assert.equal(opened.leftToRefund, 49_900);
  const today = new Date().toISOString().slice(0, 10);
  assert.ok((await by({ from: today, to: today })) > 0, "the last day counts");
  assert.equal((await earnedToday()) - earnedBefore, 49_900);
});

await test("a teacher reads coupons, and no orders", async () => {
  await read(teacher, "coupons");
  await refused(teacher, "orders", {}, "money_read");
});

await test("a refund pays once, what the page said, and not after the order changed", async () => {
  const part = { orderId, amount: 10_000, keepAccess: true };
  const { id, page } = await asks(boss, "refund", part);
  assert.match(page.summary, /₹100.*Meera Xylophone/u);
  const noCode = await boss.browser.post(`/v1/ai-actions/${id}/confirm`, {});
  assert.ok(noCode.status >= 400);
  assert.deepEqual(await refundsOf(orderId), []);

  const twin = await asks(boss, "refund", part);
  assert.equal((await click(boss, id)).body.data!.state, "done");
  // The second click, and a second request made before the first refund.
  await click(boss, id);
  assert.notEqual((await click(boss, twin.id)).body.data?.state, "done");
  assert.deepEqual(
    (await refundsOf(orderId)).map((one) => one.amount),
    [10_000],
  );
  assert.ok((await myCourseIds(made.client)).includes(course.id));

  // Only the whole money back takes the course away.
  assert.match(
    await refused(boss, "refund", {
      orderId,
      amount: 10_000,
      keepAccess: false,
    }),
    /ACCESS_STAYS/u,
  );
  // A second payment for the same order that went back is not this money.
  const extra = crypto.randomUUID();
  const { payment_id: paid } = await flow.database
    .selectFrom("refunds")
    .select("payment_id")
    .where("order_id", "=", orderId)
    .executeTakeFirstOrThrow();
  await sql`
    insert into payments
    select (jsonb_populate_record(p, jsonb_build_object(
      'id', ${extra}::text, 'gateway_payment_id', 'pay_extra',
      'gateway_order_id', 'order_extra',
      'status', 'refunded',
      'error_code', ${SURPLUS_CAPTURE_ERROR_CODE}::text))).*
    from payments p where id = ${paid}::uuid
  `.execute(flow.database);
  await sql`
    insert into refunds
    select (jsonb_populate_record(r, jsonb_build_object(
      'id', gen_random_uuid(), 'payment_id', ${extra}::text, 'amount', 49900,
      'gateway_refund_id', 'rfnd_extra', 'idempotency_key', 'extra'))).*
    from refunds r where order_id = ${orderId}::uuid
  `.execute(flow.database);
  assert.equal(
    (await read(boss, "open_order", { orderId })).leftToRefund,
    39_900,
  );
  assert.match(
    await refused(boss, "refund", {
      orderId,
      amount: 40_000,
      keepAccess: true,
    }),
    /TOO_MUCH/u,
  );
  const rest = await confirmed(boss, "refund", { orderId, keepAccess: false });
  assert.match(rest.summary, /₹399.*paid ₹499.*₹100 went back before/u);
  assert.ok(!(await myCourseIds(made.client)).includes(course.id));
  assert.match(
    await refused(boss, "refund", { orderId, keepAccess: false }),
    /NOT_REFUNDABLE/u,
  );
});

await test("a learner's wish for a refund is answered as the page says", async () => {
  const bought = await buy(made.client, other);
  const wish = async () => {
    const id = crypto.randomUUID();
    await flow.database
      .insertInto("refund_requests")
      .values({
        id,
        order_id: bought,
        user_id: made.userId,
        reason: REASON,
        status: "pending",
      })
      .execute();
    return id;
  };
  const first = await wish();
  const { requests } = (await read(boss, "refund_requests")) as {
    requests: { requestId: string; learnerCode: string }[];
  };
  assert.equal(
    requests.find((one) => one.requestId === first)!.learnerCode,
    buyer,
  );
  await read(boss, "needs_refund");
  const no = await confirmed(boss, "review_refund_request", {
    requestId: first,
    decision: "reject",
  });
  assert.match(no.warning!, /my cousin paid/u, "the person reads why");
  assert.deepEqual(await refundsOf(bought), []);

  const second = await wish();
  const yes = await confirmed(boss, "review_refund_request", {
    requestId: second,
    decision: "approve",
    keepAccess: false,
  });
  assert.match(JSON.stringify(yes.changes), /₹299/u);
  assert.equal((await refundsOf(bought))[0]!.amount, 29_900);
  assert.match(
    await refused(boss, "review_refund_request", {
      requestId: second,
      decision: "approve",
      keepAccess: false,
    }),
    /NOT_FOUND/u,
  );
});

await test("money sent by hand opens the course only when the person says it came", async () => {
  const pay = async () => {
    const { client } = await signedUpLearner(flow);
    const started = await client.post<{ order: { id: string } }>(
      "/v1/checkout/orders",
      { items: [{ itemType: "course", courseId: course.id }] },
    );
    const order = started.body.data!.order.id;
    const sent = await client.post<{ id: string }>(
      `/v1/orders/${order}/manual-payment`,
      { transactionReference: `${UTR}${crypto.randomUUID().slice(0, 4)}` },
    );
    assert.ok(sent.status < 300, JSON.stringify(sent.body));
    return { client, order, requestId: sent.body.data!.id };
  };
  const good = await pay();
  const bad = await pay();
  await read(seller, "offline_payments");
  const page = await confirmed(seller, "verify_offline_payment", {
    requestId: good.requestId,
    decision: "verify",
  });
  assert.match(JSON.stringify(page.changes), new RegExp(UTR, "u"));
  assert.ok((await myCourseIds(good.client)).includes(course.id));
  await confirmed(seller, "verify_offline_payment", {
    requestId: bad.requestId,
    decision: "reject",
  });
  assert.ok(!(await myCourseIds(bad.client)).includes(course.id));
  assert.match(
    await refused(seller, "refund", { orderId: good.order, keepAccess: true }),
    /PAID_BY_TRANSFER/u,
  );
});

await test("coupons and bundles are shown as money and by title", async () => {
  const code = `AI${process.pid}`;
  const added = await confirmed(seller, "coupon_add", {
    code,
    discountType: "fixed",
    discountValue: 200,
    startsAt: "2026-01-01T00:00:00.000Z",
    expiresAt: "2030-01-01T00:00:00.000Z",
    restrictedCourseIds: [course.id],
  });
  assert.match(JSON.stringify(added.changes), /₹200/u);
  assert.match(JSON.stringify(added.changes), /Paid course/u);
  assert.match(JSON.stringify(added.changes), /no bundle/u);
  assert.match(
    JSON.stringify(added.changes.find((one) => one.field === "usesInAll")),
    /no limit/u,
  );
  const { coupons } = (await read(seller, "coupons")) as {
    coupons: { couponId: string; code: string }[];
  };
  const { couponId } = coupons.find((one) => one.code === code)!;
  await read(seller, "open_coupon", { couponId });
  const { id } = await asks(seller, "coupon_edit", {
    couponId,
    discountValue: 300,
  });
  await admin.patch(`/v1/coupons/${couponId}`, { discountValue: 250 });
  assert.notEqual((await click(seller, id)).body.data?.state, "done");
  const wider = await confirmed(seller, "coupon_edit", {
    couponId,
    restrictedCourseIds: null,
  });
  assert.match(JSON.stringify(wider.changes), /every course/u);
  assert.match(JSON.stringify(wider.changes), /every bundle/u);
  await confirmed(seller, "coupon_delete", { couponId });

  const bundle = await confirmed(seller, "bundle_add", {
    slug: `ai-bundle-${process.pid}`,
    title: "Both",
    price: 599,
    courseIds: [course.id, other.id],
    status: "published",
  });
  assert.match(JSON.stringify(bundle.changes), /₹599/u);
  assert.match(JSON.stringify(bundle.changes), /Other course/u);
  const { bundles } = (await read(seller, "bundles")) as {
    bundles: { id: string; title: string }[];
  };
  const bundleId = bundles.find((one) => one.title === "Both")!.id;
  await read(seller, "open_bundle", { bundleId });
  await confirmed(seller, "bundle_edit", { bundleId, price: 499 });
  await confirmed(seller, "bundle_delete", { bundleId });
});

await test("no other read of money says who anyone is", async () => {
  await read(boss, "order_stats");
  await read(boss, "course_offers");
  await read(boss, "gateway");
  await read(boss, "orders", { status: "refunded", courseId: course.id });
});

await close();
await flow.close();
