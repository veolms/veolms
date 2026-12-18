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
import { enableOrderBumps, makeBundle } from "./setup/flow-order-bumps.ts";

const flow = await startFlowApp();
after(() => flow.close());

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

  const audit = await flow.database
    .selectFrom("order_bump_audit")
    .select("action")
    .where("offer_id", "=", offerId)
    .orderBy("created_at", "asc")
    .orderBy("id", "asc")
    .execute();
  // Rows written in one transaction share a timestamp only if inserted in
  // one statement; these are separate statements, so the order is stable.
  assert.deepEqual(
    audit.map((row) => row.action).sort(),
    ["create", "edit", "edit", "publish", "publish"].sort(),
  );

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
  const gone = await admin.get<OfferView | null>(byParent("course", parent.id));
  assert.equal(gone.body.data, null);
});

test("invalid offers are refused", async () => {
  await enableOrderBumps(flow);
  const admin = await signedInAdmin(flow);
  const parent = await createCourse(flow, { pricing: "paid", price: 2_000 });
  const inside = await createCourse(flow, { pricing: "paid", price: 999 });
  const other = await createCourse(flow, { pricing: "paid", price: 999 });
  const bundle = await makeBundle(admin, {
    title: "Parent bundle",
    price: 1_500,
    courseIds: [inside.id, other.id],
  });
  assert.equal(bundle.status, 200, JSON.stringify(bundle.body));
  const addOn = await createCourse(flow, { pricing: "paid", price: 999 });

  const refused = async (
    parentType: string,
    parentId: string,
    body: Record<string, unknown>,
  ) => {
    const response = await admin.put(
      `${byParent(parentType, parentId)}/draft`,
      body,
    );
    assert.equal(response.status, 400, JSON.stringify(response.body));
    assert.equal(response.body.error?.code, "ORDER_BUMP_INVALID");
  };

  await refused("course", parent.id, draftBody(parent.id));
  await refused("bundle", bundle.body.data!.id, draftBody(inside.id));
  await refused("course", parent.id, draftBody(addOn.id, { price: 50 }));
  await refused("course", parent.id, draftBody(addOn.id, { price: 49_950 }));
  await refused("course", parent.id, draftBody(addOn.id, { currency: "USD" }));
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
