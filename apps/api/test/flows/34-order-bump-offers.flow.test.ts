/**
 * Order bump (an optional add-on line at checkout): schema rules.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";

import { sql } from "kysely";

import { signedUpLearner, startFlowApp } from "./setup/flow-app.ts";
import { createCourse } from "./setup/flow-courses.ts";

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
