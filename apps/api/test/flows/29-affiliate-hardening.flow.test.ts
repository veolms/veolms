/**
 * The affiliate program's edges (Affiliate management system PRD, sections
 * 15 and 16): an account deleted or closed, payout details kept no longer
 * than they are needed, the split between managing affiliates and paying
 * them, purchases that earn nothing, and the health numbers.
 */
// The flow environment is set before anything reads the API's config.
import "./setup/flow-env.ts";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test } from "node:test";

import { sql } from "kysely";

import {
  approveDueCommissions,
  purgeOldPayoutDetails,
  readAffiliateHealth,
  suspendClosedAccounts,
} from "../../src/modules/affiliates/affiliate-commissions.service.ts";
import { createPlatformSettingsService } from "../../src/modules/platform/index.ts";
import {
  FlowClient,
  newLearner,
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import { createCourse, enrollForFree } from "./setup/flow-courses.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);
const settings = createPlatformSettingsService({ database: flow.database });
const DAY = 24 * 60 * 60 * 1000;
const BROWSER =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15";

// Through the admin's route, which also gives the program its default rate.
const programOn = await admin.request("PUT", "/v1/affiliates/settings", {
  enabled: true,
  joinMode: "open_with_approval",
  buyerDiscountPercent: 0,
  minPayoutMinor: 50_000,
  tdsEnabled: false,
});
assert.equal(programOn.status, 200, JSON.stringify(programOn.body));

let counter = 0;
const uniqueCode = () => `h${process.pid % 10000}z${++counter}`;

async function approvedAffiliate(label = "edge") {
  const person = await signedUpLearner(flow, label);
  const code = uniqueCode();
  const applied = await person.client.post("/v1/affiliate/apply", {
    acceptTerms: true,
    code,
  });
  assert.equal(applied.status, 200, JSON.stringify(applied.body));
  const row = await flow.database
    .selectFrom("affiliates")
    .select("id")
    .where("user_id", "=", person.userId)
    .executeTakeFirstOrThrow();
  const approved = await admin.post(`/v1/affiliates/${row.id}/approve`);
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  return { ...person, code, affiliateId: row.id };
}

async function clickAs(client: FlowClient, code: string) {
  await client.request(
    "POST",
    "/v1/affiliate/clicks",
    { code },
    { "user-agent": BROWSER },
  );
}

async function buyThrough(code: string, price = 5_000) {
  const course = await createCourse(flow, { pricing: "paid", price });
  const buyer = await signedUpLearner(flow, "buyer");
  await clickAs(buyer.client, code);
  const order = await buyer.client.post<{
    order: { id: string };
    gateway: { gatewayOrderId: string };
  }>("/v1/checkout/orders", {
    items: [{ itemType: "course", courseId: course.id }],
  });
  const paid = flow.gateway.pay(order.body.data!.gateway.gatewayOrderId);
  const verified = await buyer.client.post("/v1/payments/verify", {
    orderId: order.body.data!.order.id,
    gatewayOrderId: order.body.data!.gateway.gatewayOrderId,
    ...paid,
  });
  assert.equal(verified.status, 200, JSON.stringify(verified.body));
}

async function withUpi(client: FlowClient) {
  const saved = await client.request("PUT", "/v1/affiliate/me/payout-details", {
    method: "upi",
    upiId: "rahul.verma@okhdfc",
    pan: "ABCDE1234F",
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
}

function affiliateRow(id: string) {
  return flow.database
    .selectFrom("affiliates")
    .select([
      "status",
      "status_reason",
      "user_id",
      "coupon_id",
      "payout_details_encrypted",
      "pan_encrypted",
    ])
    .where("id", "=", id)
    .executeTakeFirstOrThrow();
}

// ------------------------------------------------------ accounts

await test("an affiliate's code used from a second account where the affiliate signs in is held; a stranger's use is not", async () => {
  await settings.updateAffiliateProgramSettings(
    { buyerDiscountPercent: 10 },
    null,
  );
  try {
    const person = await approvedAffiliate("coupon");
    const course = await createCourse(flow, { pricing: "paid", price: 5_000 });

    async function buyWithCode(client: FlowClient) {
      const order = await client.post<{
        order: { id: string };
        gateway: { gatewayOrderId: string };
      }>("/v1/checkout/orders", {
        items: [{ itemType: "course", courseId: course.id }],
        couponCode: person.code,
      });
      assert.equal(order.status, 200, JSON.stringify(order.body));
      const { gatewayOrderId } = order.body.data!.gateway;
      const verified = await client.post("/v1/payments/verify", {
        orderId: order.body.data!.order.id,
        gatewayOrderId,
        ...flow.gateway.pay(gatewayOrderId),
      });
      assert.equal(verified.status, 200, JSON.stringify(verified.body));
      const row = await flow.database
        .selectFrom("affiliate_commissions")
        .select(["affiliate_id", "flags"])
        .where("order_id", "=", order.body.data!.order.id)
        .where("kind", "=", "sale")
        .executeTakeFirstOrThrow();
      assert.equal(row.affiliate_id, person.affiliateId);
      return row.flags;
    }

    // Another email and phone, but signed in from the affiliate's address.
    const second = new FlowClient(flow.app, flow.email, person.client.address);
    const signedUp = await second.signUp(newLearner("second"));
    assert.equal(signedUp.status, 201, JSON.stringify(signedUp.body));
    assert.deepEqual(await buyWithCode(second), ["ip_match"]);

    const stranger = await signedUpLearner(flow, "stranger");
    assert.deepEqual(await buyWithCode(stranger.client), []);
  } finally {
    await settings.updateAffiliateProgramSettings(
      { buyerDiscountPercent: 0 },
      null,
    );
  }
});

await test("switching the program off switches the affiliates' codes off; switching it on brings them back", async () => {
  await settings.updateAffiliateProgramSettings(
    { buyerDiscountPercent: 10 },
    null,
  );
  const setEnabled = async (enabled: boolean) => {
    const changed = await admin.request("PUT", "/v1/affiliates/settings", {
      enabled,
    });
    assert.equal(changed.status, 200, JSON.stringify(changed.body));
  };
  try {
    const person = await approvedAffiliate("programoff");
    const { coupon_id: couponId } = await affiliateRow(person.affiliateId);
    assert.ok(couponId, "the coupon exists");
    const course = await createCourse(flow, { pricing: "paid", price: 5_000 });
    const buyer = await signedUpLearner(flow, "buyer");
    const checkout = () =>
      buyer.client.post("/v1/checkout/orders", {
        items: [{ itemType: "course", courseId: course.id }],
        couponCode: person.code,
      });
    const couponActive = async () =>
      (
        await flow.database
          .selectFrom("coupons")
          .select("is_active")
          .where("id", "=", couponId!)
          .executeTakeFirstOrThrow()
      ).is_active;

    await setEnabled(false);
    assert.equal(await couponActive(), false);
    const refused = await checkout();
    assert.equal(refused.status, 400, JSON.stringify(refused.body));
    assert.equal(refused.body.error?.code, "COUPON_INACTIVE");

    // A code left on from before is refused all the same.
    await flow.database
      .updateTable("coupons")
      .set({ is_active: true })
      .where("id", "=", couponId!)
      .execute();
    const stillRefused = await checkout();
    assert.equal(stillRefused.status, 400, JSON.stringify(stillRefused.body));
    assert.equal(stillRefused.body.error?.code, "COUPON_INACTIVE");

    await setEnabled(true);
    assert.equal(await couponActive(), true);
    const accepted = await checkout();
    assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
  } finally {
    await setEnabled(true);
    await settings.updateAffiliateProgramSettings(
      { buyerDiscountPercent: 0 },
      null,
    );
  }
});

await test("deleting an affiliate's account suspends them, switches their coupon off and keeps their ledger", async () => {
  await settings.updateAffiliateProgramSettings(
    { buyerDiscountPercent: 10 },
    null,
  );
  try {
    const person = await approvedAffiliate("deleted");
    await buyThrough(person.code);
    const before = await affiliateRow(person.affiliateId);
    assert.ok(before.coupon_id, "the coupon exists");

    // Its sessions and codes go with it; the affiliate record stays.
    await flow.database
      .deleteFrom("users")
      .where("id", "=", person.userId)
      .execute();

    const after = await affiliateRow(person.affiliateId);
    assert.equal(after.user_id, null);
    assert.equal(after.status, "suspended");
    assert.match(after.status_reason ?? "", /deleted/u);
    const coupon = await flow.database
      .selectFrom("coupons")
      .select("is_active")
      .where("id", "=", before.coupon_id!)
      .executeTakeFirstOrThrow();
    assert.equal(coupon.is_active, false);
    const ledger = await flow.database
      .selectFrom("affiliate_commissions")
      .select("id")
      .where("affiliate_id", "=", person.affiliateId)
      .execute();
    assert.equal(ledger.length, 1, "the commission is kept");
  } finally {
    await settings.updateAffiliateProgramSettings(
      { buyerDiscountPercent: 0 },
      null,
    );
  }
});

await test("an affiliate whose account was closed is suspended by the daily work, their pending commissions held", async () => {
  const person = await approvedAffiliate("closed");
  await buyThrough(person.code);
  await flow.database
    .updateTable("users")
    .set({ is_deleted: true })
    .where("id", "=", person.userId)
    .execute();

  assert.ok((await suspendClosedAccounts(flow.database)) >= 1);
  const row = await affiliateRow(person.affiliateId);
  assert.equal(row.status, "suspended");
  assert.match(row.status_reason ?? "", /closed/u);
  const commissions = await flow.database
    .selectFrom("affiliate_commissions")
    .select(["status", "flags"])
    .where("affiliate_id", "=", person.affiliateId)
    .execute();
  assert.deepEqual(
    commissions.map((c) => [c.status, c.flags]),
    [["pending", ["affiliate_suspended"]]],
  );
  // Nothing more the second time.
  await suspendClosedAccounts(flow.database);
  assert.equal((await affiliateRow(person.affiliateId)).status, "suspended");
});

await test("a commission is never deleted, except while a whole site is being erased", async () => {
  const first = await approvedAffiliate("erased");
  const second = await approvedAffiliate("kept");
  await buyThrough(first.code);
  await buyThrough(second.code);
  const ledger = (affiliateId: string) =>
    flow.database
      .selectFrom("affiliate_commissions")
      .select("id")
      .where("affiliate_id", "=", affiliateId)
      .execute();
  const remove = (affiliateId: string) =>
    flow.database
      .deleteFrom("affiliate_commissions")
      .where("affiliate_id", "=", affiliateId)
      .execute();

  await assert.rejects(remove(first.affiliateId), /never deleted/u);
  // The flag lasts only for its own transaction.
  await flow.database.transaction().execute(async (trx) => {
    await sql`select set_config('veolms.erasing_site', 'on', true)`.execute(
      trx,
    );
    await trx
      .deleteFrom("affiliate_commissions")
      .where("affiliate_id", "=", first.affiliateId)
      .execute();
  });
  assert.equal((await ledger(first.affiliateId)).length, 0);
  await assert.rejects(
    remove(second.affiliateId),
    /never deleted/u,
    "the next transaction is refused again",
  );
  assert.equal((await ledger(second.affiliateId)).length, 1);
});

// ------------------------------------------------------ retention

await test("a rejected applicant's payout details are deleted", async () => {
  const person = await signedUpLearner(flow, "rejectee");
  await person.client.post("/v1/affiliate/apply", {
    acceptTerms: true,
    code: uniqueCode(),
  });
  await withUpi(person.client);
  const row = await flow.database
    .selectFrom("affiliates")
    .select("id")
    .where("user_id", "=", person.userId)
    .executeTakeFirstOrThrow();
  const rejected = await admin.post(`/v1/affiliates/${row.id}/reject`, {
    reason: "Not a fit for the program",
  });
  assert.equal(rejected.status, 200, JSON.stringify(rejected.body));
  const after = await affiliateRow(row.id);
  assert.equal(after.payout_details_encrypted, null);
  assert.equal(after.pan_encrypted, null);
});

await test("payout details are deleted after 24 months with no payout and no commission, never while a payout is open", async () => {
  const idle = await approvedAffiliate("idle");
  await withUpi(idle.client);
  const busy = await approvedAffiliate("busy");
  await withUpi(busy.client);
  const waiting = await approvedAffiliate("waiting");
  await buyThrough(waiting.code);
  await approveDueCommissions(flow.database, {
    now: new Date(Date.now() + 31 * DAY),
  });
  await withUpi(waiting.client);
  const asked = await waiting.client.request(
    "POST",
    "/v1/affiliate/me/payouts",
    undefined,
    { "idempotency-key": crypto.randomUUID() },
  );
  assert.equal(asked.status, 201, JSON.stringify(asked.body));

  // All three joined long ago; busy and waiting earned this month.
  const longAgo = new Date(Date.now() - 800 * DAY);
  await flow.database
    .updateTable("affiliates")
    .set({ created_at: longAgo })
    .where("id", "in", [
      idle.affiliateId,
      busy.affiliateId,
      waiting.affiliateId,
    ])
    .execute();
  await buyThrough(busy.code);

  await purgeOldPayoutDetails(flow.database);
  assert.equal(
    (await affiliateRow(idle.affiliateId)).payout_details_encrypted,
    null,
  );
  assert.ok((await affiliateRow(busy.affiliateId)).payout_details_encrypted);
  assert.ok((await affiliateRow(waiting.affiliateId)).payout_details_encrypted);

  // Two and a half years on, nobody has earned since: busy's go, but
  // waiting's stay while their payout is open.
  await purgeOldPayoutDetails(flow.database, {
    now: new Date(Date.now() + 900 * DAY),
  });
  assert.equal(
    (await affiliateRow(busy.affiliateId)).payout_details_encrypted,
    null,
  );
  assert.ok(
    (await affiliateRow(waiting.affiliateId)).payout_details_encrypted,
    "kept while a payout is open",
  );
});

function payoutCopy(payoutId: string) {
  return flow.database
    .selectFrom("affiliate_payouts")
    .select(["payout_details_encrypted", "payout_details_hint"])
    .where("id", "=", payoutId)
    .executeTakeFirstOrThrow();
}

/** An approved affiliate with UPI details and one payout asked for. */
async function withPayout(label: string) {
  const person = await approvedAffiliate(label);
  await buyThrough(person.code);
  await approveDueCommissions(flow.database, {
    now: new Date(Date.now() + 31 * DAY),
  });
  await withUpi(person.client);
  const asked = await person.client.request<{ id: string }>(
    "POST",
    "/v1/affiliate/me/payouts",
    undefined,
    { "idempotency-key": crypto.randomUUID() },
  );
  assert.equal(asked.status, 201, JSON.stringify(asked.body));
  return { ...person, payoutId: asked.body.data!.id };
}

await test("deleted payout details go from closed payouts too; an open payout keeps its copy to be paid", async () => {
  const paid = await withPayout("paidout");
  const markPaid = await admin.post(
    `/v1/affiliates/payouts/${paid.payoutId}/mark-paid`,
    { reference: "UTR 555000111", paidOn: "2026-12-12" },
  );
  assert.equal(markPaid.status, 200, JSON.stringify(markPaid.body));
  assert.ok((await payoutCopy(paid.payoutId)).payout_details_encrypted);

  const removed = await paid.client.delete("/v1/affiliate/me/payout-details");
  assert.equal(removed.status, 200, JSON.stringify(removed.body));
  const copy = await payoutCopy(paid.payoutId);
  assert.equal(copy.payout_details_encrypted, null, "the paid payout's copy");
  assert.ok(copy.payout_details_hint, "the masked hint stays for history");

  // The payment file of paid payouts lists it with no details, and works.
  const csv = await admin.request(
    "GET",
    "/v1/affiliates/payouts/export?status=paid",
  );
  assert.equal(csv.status, 200, JSON.stringify(csv.body));
  const text =
    typeof csv.body === "string" ? csv.body : JSON.stringify(csv.body);
  assert.match(text, new RegExp(paid.payoutId, "u"));
  assert.doesNotMatch(
    text.split("\n").find((row) => row.includes(paid.payoutId)) ?? "",
    /okhdfc/u,
  );

  // A copy left behind (details deleted some other way) goes in the daily
  // purge; an open payout's never does.
  const open = await withPayout("stillopen");
  const leftBehind = await withPayout("leftbehind");
  await admin.post(`/v1/affiliates/payouts/${leftBehind.payoutId}/mark-paid`, {
    reference: "UTR 555000222",
    paidOn: "2026-12-12",
  });
  await flow.database
    .updateTable("affiliates")
    .set({ payout_details_encrypted: null })
    .where("id", "in", [leftBehind.affiliateId, open.affiliateId])
    .execute();
  await purgeOldPayoutDetails(flow.database);
  assert.equal(
    (await payoutCopy(leftBehind.payoutId)).payout_details_encrypted,
    null,
  );
  assert.ok(
    (await payoutCopy(open.payoutId)).payout_details_encrypted,
    "an open payout is still to be paid",
  );
});

// ------------------------------------------------------ permissions

await test("managing affiliates without affiliate.payout: no full payout details, no payment file, no paying", async () => {
  const manager = await signedUpLearner(flow, "manager");
  const roleId = crypto.randomUUID();
  await flow.database
    .insertInto("roles")
    .values({ id: roleId, name: `affiliate_manager_${Date.now()}` })
    .execute();
  for (const key of ["affiliate.read", "affiliate.manage"]) {
    const permission = await flow.database
      .selectFrom("permissions")
      .select("id")
      .where("permission_key", "=", key)
      .executeTakeFirstOrThrow();
    await flow.database
      .insertInto("role_permissions")
      .values({
        role_id: roleId,
        permission_id: permission.id,
        effect: "allow",
      })
      .execute();
  }
  await flow.database
    .insertInto("user_roles")
    .values({ user_id: manager.userId, role_id: roleId })
    .execute();

  const person = await approvedAffiliate("paid");
  await buyThrough(person.code);
  await approveDueCommissions(flow.database, {
    now: new Date(Date.now() + 31 * DAY),
  });
  await withUpi(person.client);
  const asked = await person.client.request<{ id: string }>(
    "POST",
    "/v1/affiliate/me/payouts",
    undefined,
    { "idempotency-key": crypto.randomUUID() },
  );
  const payoutId = asked.body.data!.id;

  const list = await manager.client.get("/v1/affiliates");
  assert.equal(list.status, 200, "they can see the affiliates");
  for (const [method, url, payload] of [
    ["GET", `/v1/affiliates/${person.affiliateId}/payout-details`, undefined],
    ["GET", "/v1/affiliates/payouts/export?status=requested", undefined],
    [
      "POST",
      `/v1/affiliates/payouts/${payoutId}/mark-paid`,
      { reference: "UTR 1", paidOn: "2026-12-01" },
    ],
    ["POST", "/v1/affiliates/payouts", { allAboveMinimum: true }],
  ] as const) {
    const response = await manager.client.request(method, url, payload);
    assert.equal(response.status, 403, `${method} ${url}`);
  }

  // Whoever pays must give a reference.
  const noReference = await admin.post(
    `/v1/affiliates/payouts/${payoutId}/mark-paid`,
    {
      paidOn: "2026-12-01",
    },
  );
  assert.equal(noReference.status, 400);
});

// ------------------------------------------------------ earning nothing

await test("a free course and a course given by the academy earn nothing, even after a link", async () => {
  const person = await approvedAffiliate("nothing");
  const learner = await signedUpLearner(flow, "freebie");
  await clickAs(learner.client, person.code);

  const free = await createCourse(flow, { pricing: "free" });
  await enrollForFree(learner.client, free);
  const given = await createCourse(flow, { pricing: "paid", price: 3_000 });
  const grant = await admin.post("/v1/access/grants", {
    userId: learner.userId,
    courseId: given.id,
  });
  assert.ok(grant.status < 300, JSON.stringify(grant.body));

  const rows = await flow.database
    .selectFrom("affiliate_commissions")
    .select("id")
    .where("affiliate_id", "=", person.affiliateId)
    .execute();
  assert.equal(rows.length, 0);
});

// ------------------------------------------------------ observability

await test("the health numbers count the last hour's clicks, credit and sales, and how far approvals are behind", async () => {
  const person = await approvedAffiliate("health");
  await buyThrough(person.code);
  const health = await readAffiliateHealth(flow.database);
  assert.ok(health.clicksLastHour >= 1);
  assert.ok((health.attributionsLastHour.link ?? 0) >= 1);
  assert.ok(health.salesLastHour >= 1);

  // A sale due a day ago and still pending is a day behind.
  const later = await readAffiliateHealth(flow.database, {
    now: new Date(Date.now() + 31 * DAY),
  });
  assert.ok(
    later.approvalLagMinutes >= 24 * 60,
    String(later.approvalLagMinutes),
  );
});

await flow.close();
