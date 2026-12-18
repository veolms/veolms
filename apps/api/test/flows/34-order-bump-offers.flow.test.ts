/**
 * Order bump (an optional add-on line at checkout): schema rules.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";

import { sql } from "kysely";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import { createCourse } from "./setup/flow-courses.ts";
import {
  enableOrderBumps,
  makeBundle,
  publishBump,
} from "./setup/flow-order-bumps.ts";

const flow = await startFlowApp();
after(() => flow.close());

// The switch is left on by the flows that ran before (or by an earlier run).
await sql`update features set enabled = false where feature_key = 'order_bump'`.execute(
  flow.database,
);

test("order bump schema: one bump per order, the bump link is enforced, permissions reach admin", async () => {
  const db = flow.database;
  const buyer = await signedUpLearner(flow, "obsbuyer");
  const parent = await createCourse(flow, { pricing: "paid" });
  const addOn = await createCourse(flow, { pricing: "paid" });

  const orderId = randomUUID();
  await sql`
    insert into orders (id, order_number, user_id, status, subtotal_amount, total_amount, expires_at)
    values (${orderId}::uuid, ${`OBS-${orderId}`}, ${buyer.userId}::uuid, 'paid', 1000, 1000, now() + interval '1 day')
  `.execute(db);
  const primaryId = randomUUID();
  await sql`
    insert into order_items (id, order_id, item_type, course_id, title_snapshot, unit_price, final_amount)
    values (${primaryId}::uuid, ${orderId}::uuid, 'course', ${parent.id}::uuid, 'Parent', 1000, 1000)
  `.execute(db);

  const insertBump = (parentItemId: string | null, versionId: string | null) =>
    sql`
      insert into order_items (id, order_id, item_type, course_id, title_snapshot, unit_price, final_amount, line_role, parent_item_id, bump_offer_version_id)
      values (gen_random_uuid(), ${orderId}::uuid, 'course', ${addOn.id}::uuid, 'Add-on', 200, 200, 'bump', ${parentItemId}::uuid, ${versionId}::uuid)
    `.execute(db);

  // A bump line must point at its primary line and its offer version.
  await assert.rejects(insertBump(null, null), { code: "23514" });

  const offerId = randomUUID();
  const versionId = randomUUID();
  await sql`
    insert into order_bump_offers (id, parent_type, parent_course_id, status)
    values (${offerId}::uuid, 'course', ${parent.id}::uuid, 'published')
  `.execute(db);
  await sql`
    insert into order_bump_offer_versions (id, offer_id, version, bump_type, bump_course_id, headline, price_amount, currency)
    values (${versionId}::uuid, ${offerId}::uuid, 1, 'course', ${addOn.id}::uuid, 'Add this', 20000, 'INR')
  `.execute(db);

  await insertBump(primaryId, versionId);
  await assert.rejects(insertBump(primaryId, versionId), { code: "23505" });

  const grant = await sql`
    select 1
    from role_permissions
    join roles on roles.id = role_permissions.role_id
    join permissions on permissions.id = role_permissions.permission_id
    where roles.name = 'admin'
      and permissions.permission_key = 'order_bump.manage'
      and role_permissions.effect = 'allow'
  `.execute(db);
  assert.equal(grant.rows.length, 1);

  const feature = await sql<{ enabled: boolean }>`
    select enabled from features where feature_key = 'order_bump'
  `.execute(db);
  assert.equal(feature.rows[0]?.enabled, false);
});

interface OfferView {
  id: string;
  status: string;
  published: { id: string; version: number; price: number } | null;
  draft: { id: string; version: number; price: number } | null;
  warnings: string[];
  stats: { offered: number; accepted: number; takeRatePercent: number | null };
}

const draftBody = (bumpId: string, over: Record<string, unknown> = {}) => ({
  bumpType: "course",
  bumpId,
  headline: "Add this",
  description: "",
  imageMediaId: null,
  price: 49_900,
  currency: "INR",
  intlPrice: null,
  intlCurrency: null,
  startsAt: null,
  endsAt: null,
  ...over,
});

const auditOf = async (offerId: string) =>
  (
    await flow.database
      .selectFrom("order_bump_audit")
      .select("action")
      .where("offer_id", "=", offerId)
      .orderBy("created_at", "asc")
      .execute()
  ).map((row) => row.action);

const byParent = (type: string, id: string) =>
  `/v1/order-bumps/by-parent/${type}/${id}`;

test("owner drafts, publishes and edits an offer; each publish is a new version", async () => {
  await enableOrderBumps(flow);
  const admin = await signedInAdmin(flow);
  const parent = await createCourse(flow, { pricing: "paid", price: 2_000 });
  const addOn = await createCourse(flow, { pricing: "paid", price: 999 });

  const saved = await admin.put<OfferView>(
    `${byParent("course", parent.id)}/draft`,
    draftBody(addOn.id),
  );
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const offerId = saved.body.data!.id;
  assert.equal(saved.body.data!.published, null);

  const first = await admin.post<OfferView>(
    `/v1/order-bumps/${offerId}/publish`,
  );
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(first.body.data!.status, "published");
  assert.equal(first.body.data!.published?.version, 1);
  assert.equal(first.body.data!.published?.price, 49_900);

  const edited = await admin.put<OfferView>(
    `${byParent("course", parent.id)}/draft`,
    draftBody(addOn.id, { price: 39_900 }),
  );
  assert.equal(edited.status, 200, JSON.stringify(edited.body));
  const view = await admin.get<OfferView | null>(byParent("course", parent.id));
  assert.equal(view.body.data?.published?.price, 49_900);
  assert.equal(view.body.data?.draft?.price, 39_900);

  const second = await admin.post<OfferView>(
    `/v1/order-bumps/${offerId}/publish`,
  );
  assert.equal(second.body.data?.published?.version, 2);
  assert.equal(second.body.data?.published?.price, 39_900);
  assert.equal(second.body.data?.draft, null);

  assert.deepEqual(await auditOf(offerId), [
    "create",
    "edit",
    "publish",
    "edit",
    "publish",
  ]);

  const paused = await admin.post<OfferView>(
    `/v1/order-bumps/${offerId}/pause`,
  );
  assert.equal(paused.body.data?.status, "paused");
  const resumed = await admin.post<OfferView>(
    `/v1/order-bumps/${offerId}/resume`,
  );
  assert.equal(resumed.body.data?.status, "published");
  const archived = await admin.post<OfferView>(
    `/v1/order-bumps/${offerId}/archive`,
  );
  assert.equal(archived.body.data?.status, "archived");
  assert.deepEqual(await auditOf(offerId), [
    "create",
    "edit",
    "publish",
    "edit",
    "publish",
    "pause",
    "resume",
    "archive",
  ]);
  const gone = await admin.get<OfferView | null>(byParent("course", parent.id));
  assert.equal(gone.body.data, null);
});

interface Issue {
  path: string;
  message: string;
}

/** Saves a draft and expects ORDER_BUMP_INVALID naming exactly these fields. */
async function refusedWith(
  admin: Awaited<ReturnType<typeof signedInAdmin>>,
  parentType: string,
  parentId: string,
  body: Record<string, unknown>,
  paths: string[],
) {
  const response = await admin.put(
    `${byParent(parentType, parentId)}/draft`,
    body,
  );
  assert.equal(response.status, 400, JSON.stringify(response.body));
  assert.equal(response.body.error?.code, "ORDER_BUMP_INVALID");
  const issues = (response.body.error as { issues?: Issue[] }).issues ?? [];
  assert.deepEqual(issues.map((issue) => issue.path).sort(), paths.sort());
}

const paid = (price: number) => createCourse(flow, { pricing: "paid", price });

test("invalid offers are refused, each naming its field", async () => {
  await enableOrderBumps(flow);
  const admin = await signedInAdmin(flow);
  const parent = await paid(2_000);
  const inside = await paid(999);
  const other = await paid(999);
  const bundle = await makeBundle(admin, {
    title: "Parent bundle",
    price: 1_500,
    courseIds: [inside.id, other.id],
  });
  assert.equal(bundle.status, 200, JSON.stringify(bundle.body));
  const addOn = await paid(999);

  await refusedWith(admin, "course", parent.id, draftBody(parent.id), [
    "/bumpId",
  ]);
  await refusedWith(
    admin,
    "bundle",
    bundle.body.data!.id,
    draftBody(inside.id),
    ["/bumpId"],
  );
  // Rupees have no minimum card payment, so 50 paise fails the whole-rupee rule only.
  await refusedWith(
    admin,
    "course",
    parent.id,
    draftBody(addOn.id, { price: 50 }),
    ["/price"],
  );
  await refusedWith(
    admin,
    "course",
    parent.id,
    draftBody(addOn.id, { price: 49_950 }),
    ["/price"],
  );
  await refusedWith(
    admin,
    "course",
    parent.id,
    draftBody(addOn.id, { currency: "USD" }),
    ["/currency"],
  );
  await refusedWith(
    admin,
    "course",
    parent.id,
    draftBody(addOn.id, {
      startsAt: "2027-01-02T00:00:00.000Z",
      endsAt: "2027-01-02T00:00:00.000Z",
    }),
    ["/endsAt"],
  );
});

test("a parent course inside the bump bundle, and two bundles sharing a course, are refused", async () => {
  await enableOrderBumps(flow);
  const admin = await signedInAdmin(flow);
  const [a, b, c] = [await paid(900), await paid(900), await paid(900)];
  const first = await makeBundle(admin, {
    title: "First",
    price: 1_500,
    courseIds: [a.id, b.id],
  });
  const second = await makeBundle(admin, {
    title: "Second",
    price: 1_500,
    courseIds: [b.id, c.id],
  });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(second.status, 200, JSON.stringify(second.body));

  await refusedWith(
    admin,
    "course",
    a.id,
    draftBody(first.body.data!.id, { bumpType: "bundle" }),
    ["/bumpId"],
  );
  await refusedWith(
    admin,
    "bundle",
    first.body.data!.id,
    draftBody(second.body.data!.id, { bumpType: "bundle" }),
    ["/bumpId"],
  );
});

test("the international price follows the parent: same currency, and only when it has one", async () => {
  await enableOrderBumps(flow);
  const admin = await signedInAdmin(flow);
  const withIntl = await paid(2_000);
  const withoutIntl = await paid(2_000);
  const addOn = await paid(999);
  await flow.database
    .updateTable("course_pricing")
    .set({
      international_currency: "USD",
      international_price_minor: 2_500,
      international_sale_price_minor: 2_500,
    })
    .where("course_id", "=", withIntl.id)
    .execute();

  await refusedWith(
    admin,
    "course",
    withIntl.id,
    draftBody(addOn.id, { intlPrice: 500, intlCurrency: "EUR" }),
    ["/intlCurrency"],
  );
  await refusedWith(
    admin,
    "course",
    withIntl.id,
    draftBody(addOn.id, { intlPrice: 500, intlCurrency: null }),
    ["/intlPrice"],
  );
  await refusedWith(
    admin,
    "course",
    withoutIntl.id,
    draftBody(addOn.id, { intlPrice: 500, intlCurrency: "USD" }),
    ["/intlPrice"],
  );
  const ok = await admin.put(
    `${byParent("course", withIntl.id)}/draft`,
    draftBody(addOn.id, { intlPrice: 500, intlCurrency: "USD" }),
  );
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
});

test("a missing parent or offer answers ORDER_BUMP_NOT_FOUND", async () => {
  await enableOrderBumps(flow);
  const admin = await signedInAdmin(flow);
  const addOn = await paid(999);
  const missing = randomUUID();

  const get = await admin.get(byParent("course", missing));
  assert.equal(get.status, 404);
  assert.equal(get.body.error?.code, "ORDER_BUMP_NOT_FOUND");
  const put = await admin.put(
    `${byParent("course", missing)}/draft`,
    draftBody(addOn.id),
  );
  assert.equal(put.status, 404);
  assert.equal(put.body.error?.code, "ORDER_BUMP_NOT_FOUND");
  for (const action of ["publish", "pause", "resume", "archive"]) {
    const response = await admin.post(`/v1/order-bumps/${missing}/${action}`);
    assert.equal(response.status, 404, action);
    assert.equal(response.body.error?.code, "ORDER_BUMP_NOT_FOUND");
  }
});

test("publishing checks the offer again against what the parent is now", async () => {
  await enableOrderBumps(flow);
  const admin = await signedInAdmin(flow);
  const addOn = await paid(999);

  // The parent changes currency after the draft was saved.
  const priced = await paid(2_000);
  const saved = await admin.put<OfferView>(
    `${byParent("course", priced.id)}/draft`,
    draftBody(addOn.id),
  );
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  await flow.database
    .updateTable("course_pricing")
    .set({ currency: "USD" })
    .where("course_id", "=", priced.id)
    .execute();
  const stale = await admin.post(
    `/v1/order-bumps/${saved.body.data!.id}/publish`,
  );
  assert.equal(stale.status, 400, JSON.stringify(stale.body));
  assert.equal(stale.body.error?.code, "ORDER_BUMP_INVALID");
  assert.deepEqual(
    ((stale.body.error as { issues?: Issue[] }).issues ?? []).map(
      (i) => i.path,
    ),
    ["/currency"],
  );

  // The parent loses its international price after the draft was saved.
  const intl = await paid(2_000);
  await flow.database
    .updateTable("course_pricing")
    .set({
      international_currency: "USD",
      international_price_minor: 2_500,
      international_sale_price_minor: 2_500,
    })
    .where("course_id", "=", intl.id)
    .execute();
  const saved2 = await admin.put<OfferView>(
    `${byParent("course", intl.id)}/draft`,
    draftBody(addOn.id, { intlPrice: 500, intlCurrency: "USD" }),
  );
  assert.equal(saved2.status, 200, JSON.stringify(saved2.body));
  await flow.database
    .updateTable("course_pricing")
    .set({
      international_currency: null,
      international_price_minor: null,
      international_sale_price_minor: null,
    })
    .where("course_id", "=", intl.id)
    .execute();
  const stale2 = await admin.post(
    `/v1/order-bumps/${saved2.body.data!.id}/publish`,
  );
  assert.equal(stale2.status, 400, JSON.stringify(stale2.body));
  assert.deepEqual(
    ((stale2.body.error as { issues?: Issue[] }).issues ?? []).map(
      (i) => i.path,
    ),
    ["/intlPrice"],
  );
});

test("publishing a paused offer keeps it paused", async () => {
  await enableOrderBumps(flow);
  const admin = await signedInAdmin(flow);
  const parent = await paid(2_000);
  const addOn = await paid(999);
  const { offerId } = await publishBump(admin, {
    parentType: "course",
    parentId: parent.id,
    bumpType: "course",
    bumpId: addOn.id,
    price: 499,
  });
  await admin.post(`/v1/order-bumps/${offerId}/pause`);
  await admin.put(
    `${byParent("course", parent.id)}/draft`,
    draftBody(addOn.id, { price: 39_900 }),
  );
  const published = await admin.post<OfferView>(
    `/v1/order-bumps/${offerId}/publish`,
  );
  assert.equal(published.status, 200, JSON.stringify(published.body));
  assert.equal(published.body.data?.status, "paused");
  assert.equal(published.body.data?.published?.version, 2);
});

test("concurrent writers cannot double-create, double-publish or rewrite a published version", async () => {
  await enableOrderBumps(flow);
  const admin = await signedInAdmin(flow);
  const parent = await paid(2_000);
  const addOn = await paid(999);
  const url = `${byParent("course", parent.id)}/draft`;

  const saves = await Promise.all([
    admin.put<OfferView>(url, draftBody(addOn.id)),
    admin.put<OfferView>(url, draftBody(addOn.id, { price: 39_900 })),
  ]);
  assert.deepEqual(
    saves.map((r) => r.status),
    [200, 200],
  );
  assert.equal(saves[0]!.body.data!.id, saves[1]!.body.data!.id);
  const offerId = saves[0]!.body.data!.id;

  const publishes = await Promise.all([
    admin.post(`/v1/order-bumps/${offerId}/publish`),
    admin.post(`/v1/order-bumps/${offerId}/publish`),
  ]);
  assert.deepEqual(publishes.map((r) => r.status).sort(), [200, 400]);
  assert.equal(
    publishes.find((r) => r.status === 400)?.body.error?.code,
    "ORDER_BUMP_INVALID",
  );
  const actions = await auditOf(offerId);
  assert.equal(actions.filter((action) => action === "publish").length, 1);
  assert.equal(actions.filter((action) => action === "create").length, 1);

  // Editing after publish starts a new draft; the published row is untouched.
  const before = await admin.get<OfferView>(byParent("course", parent.id));
  const publishedPrice = before.body.data!.published!.price;
  const edit = await admin.put<OfferView>(
    url,
    draftBody(addOn.id, { price: 29_900 }),
  );
  assert.equal(edit.body.data?.published?.price, publishedPrice);
  assert.equal(edit.body.data?.draft?.price, 29_900);
});

test("offer routes respect the permission and the switch", async () => {
  await flow.database
    .updateTable("features")
    .set({ enabled: false })
    .where("feature_key", "=", "order_bump")
    .execute();
  const { invalidateCache, cacheTags } = await import("@veolms/api-core");
  invalidateCache([cacheTags.rbac]);

  const admin = await signedInAdmin(flow);
  const { client } = await signedUpLearner(flow, "obsoffers");
  const parent = await createCourse(flow, { pricing: "paid", price: 2_000 });
  const url = byParent("course", parent.id);

  const off = await admin.get(url);
  assert.equal(off.body.error?.code, "FEATURE_DISABLED");

  await enableOrderBumps(flow);
  assert.equal((await client.get(url)).status, 403);
  assert.equal((await admin.get(url)).status, 200);
});

test("an offer resolves for a buyer only while the switch is on and the bump is not owned", async () => {
  const { invalidateCache } = await import("@veolms/api-core");
  const { orderBumpTag } =
    await import("../../src/modules/commerce/order-bumps/order-bump.repository.ts");
  const { resolveBumpOffer } =
    await import("../../src/modules/commerce/order-bumps/order-bump-resolver.ts");
  const { FakePaymentGateway } =
    await import("./setup/fake-payment-gateway.ts");
  const db = flow.database;
  await enableOrderBumps(flow);
  const admin = await signedInAdmin(flow);
  const buyer = await signedUpLearner(flow, "obsresolve");
  const parent = await createCourse(flow, { pricing: "paid", price: 2_000 });
  const addOn = await createCourse(flow, { pricing: "paid", price: 999 });
  await publishBump(admin, {
    parentType: "course",
    parentId: parent.id,
    bumpType: "course",
    bumpId: addOn.id,
    price: 499,
  });

  const pricing = {
    currency: "INR",
    amountUnit: "major" as const,
    totalAmount: 2_000,
    items: [
      {
        itemType: "course" as const,
        itemId: parent.id,
        title: "Parent",
        unitPrice: 2_000,
        discountAmount: 0,
        taxAmount: 0,
        finalAmount: 2_000,
      },
    ],
  };
  const resolve = (userId?: string) =>
    resolveBumpOffer(db, {
      parent: { type: "course", id: parent.id },
      userId,
      pricing,
      gateway: new FakePaymentGateway(),
      now: new Date(),
    });

  const bump = await resolve(buyer.userId);
  assert.equal(bump?.bumpId, addOn.id);
  assert.equal(bump?.price, 499);
  assert.equal(bump?.currency, "INR");
  assert.equal(bump?.amountUnit, "major");

  await sql`
    insert into enrollments (id, user_id, course_id, status, source, access_starts_at)
    values (gen_random_uuid(), ${buyer.userId}::uuid, ${addOn.id}::uuid, 'active', 'admin_grant', now())
  `.execute(db);
  assert.equal(await resolve(buyer.userId), null);
  assert.notEqual(await resolve(), null);

  await sql`update features set enabled = false where feature_key = 'order_bump'`.execute(
    db,
  );
  const { cacheTags } = await import("@veolms/api-core");
  invalidateCache([cacheTags.rbac, orderBumpTag("course", parent.id)]);
  assert.equal(await resolve(), null);
  await enableOrderBumps(flow);
});
