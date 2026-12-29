import { sql } from "kysely";

import type { Executor } from "./access.repository.ts";

/**
 * What a purchase gave before a refund that waits at the gateway held it
 * (`refund_held_access`). A learner has one row per course, and while the
 * refund waits a linked course, staff or another order may write over it.
 * All of these run inside the transaction that holds, gives back or takes
 * away the access itself, and the access row is always locked before its
 * copy: staff and a refund acting at once then see what the other did.
 */

/**
 * Keeps the live access an order gives to these courses. A copy already
 * there stays: a second refund of the order must not replace it with what
 * the first one left.
 */
export async function saveHeldAccess(
  database: Executor,
  orderId: string,
  courseIds: readonly string[],
): Promise<void> {
  if (courseIds.length === 0) return;
  await sql`
    insert into refund_held_access
      (order_id, course_id, user_id, source, valid_from, valid_until,
       extended_at, enrollment_source, access_starts_at, access_expires_at)
    select g.order_id, g.course_id, g.user_id, g.source, g.valid_from,
      g.valid_until, g.extended_at, e.source, e.access_starts_at,
      e.access_expires_at
    from access_grants g
    left join enrollments e
      on e.user_id = g.user_id and e.course_id = g.course_id
    where g.order_id = ${orderId}
      and g.course_id = any(${[...courseIds]}::uuid[])
      and g.status = 'active'
    order by g.course_id
    for update of g
    on conflict (order_id, course_id) do nothing
  `.execute(database);
}

/** Forgets the copies of a refund that completed; all of the order's without `courseIds`. */
export async function forgetHeldAccess(
  database: Executor,
  orderId: string,
  courseIds?: readonly string[],
): Promise<void> {
  if (courseIds?.length === 0) return;
  let query = database
    .deleteFrom("refund_held_access")
    .where("order_id", "=", orderId);
  if (courseIds) query = query.where("course_id", "in", [...courseIds]);
  await query.execute();
}

/**
 * Staff took the course from the learner while a refund waits, or restored
 * it: whether the refund failing gives the purchase back. Called after the
 * access row is changed, which locks it.
 */
export async function noteHeldAccessTakenAway(
  database: Executor,
  userId: string,
  courseId: string,
  takenAway: boolean,
): Promise<void> {
  await database
    .updateTable("refund_held_access")
    .set({ taken_away_at: takenAway ? new Date() : null })
    .where("user_id", "=", userId)
    .where("course_id", "=", courseId)
    .execute();
}

/** The later of two ends; null is for life. */
function later(a: Date | null, b: Date | null): Date | null {
  return a && b ? (a > b ? a : b) : null;
}

/**
 * The refund failed: gives back what the order gave, as it was, except the
 * courses in `stillHeld` (another refund of the order waits for them).
 * Deleting the copies is what makes a second answer find nothing.
 *
 * What came meanwhile counts too: access staff gave or extended for longer
 * keeps its later end, and another order's that lasts longer stays as it is.
 */
export async function giveBackHeldAccess(
  database: Executor,
  orderId: string,
  stillHeld: readonly string[],
): Promise<void> {
  await sql`
    select 1 from access_grants g
    join refund_held_access copy
      on copy.user_id = g.user_id and copy.course_id = g.course_id
    where copy.order_id = ${orderId}
    order by g.course_id
    for update of g
  `.execute(database);
  let taking = database
    .deleteFrom("refund_held_access")
    .where("order_id", "=", orderId);
  if (stillHeld.length > 0) {
    taking = taking.where("course_id", "not in", [...stillHeld]);
  }
  const copies = await taking.returningAll().execute();

  const now = new Date();
  for (const copy of copies) {
    if (copy.taken_away_at) continue;
    const grant = await database
      .selectFrom("access_grants")
      .selectAll()
      .where("user_id", "=", copy.user_id)
      .where("course_id", "=", copy.course_id)
      .executeTakeFirst();
    if (!grant) continue;

    if (copy.valid_until && copy.valid_until <= now) {
      // It ended while the refund waited. Whatever else they have stays.
      if (grant.order_id === orderId && grant.status === "suspended") {
        await database
          .updateTable("access_grants")
          .set({ status: "expired", updated_at: now })
          .where("id", "=", grant.id)
          .execute();
        await database
          .updateTable("enrollments")
          .set({ status: "expired", updated_at: now })
          .where("user_id", "=", copy.user_id)
          .where("course_id", "=", copy.course_id)
          .where("order_id", "=", orderId)
          .where("status", "=", "suspended")
          .execute();
      }
      continue;
    }

    let end = copy.valid_until;
    if (
      grant.status === "active" &&
      (!grant.valid_until || grant.valid_until > now) &&
      // A link's end is not theirs to keep: the sync follows the link.
      grant.source !== "linked_course"
    ) {
      end = later(end, grant.valid_until);
      const isAnotherOrders = grant.order_id && grant.order_id !== orderId;
      if (isAnotherOrders && end?.getTime() !== copy.valid_until?.getTime()) {
        continue;
      }
    }
    if (grant.extended_at?.getTime() !== copy.extended_at?.getTime()) {
      end = later(end, grant.extended_lifetime ? null : grant.extended_until);
    }

    await database
      .updateTable("access_grants")
      .set({
        order_id: orderId,
        status: "active",
        source: copy.source,
        section_ids: null,
        valid_from: copy.valid_from,
        valid_until: end,
        updated_at: now,
      })
      .where("id", "=", grant.id)
      .execute();
    if (!copy.enrollment_source) continue;
    await database
      .updateTable("enrollments")
      .set({
        order_id: orderId,
        status: "active",
        source: copy.enrollment_source,
        access_starts_at: copy.access_starts_at!,
        access_expires_at:
          end?.getTime() === copy.valid_until?.getTime()
            ? copy.access_expires_at
            : end,
        updated_at: now,
      })
      .where("user_id", "=", copy.user_id)
      .where("course_id", "=", copy.course_id)
      .execute();
  }
}

/**
 * The order's held courses without a copy, asked before they are given back:
 * their refund waited before copies were kept. Either the row is still held,
 * or something took it over since and it belongs to no order.
 */
export async function listHeldWithoutCopy(
  database: Executor,
  order: { id: string; user_id: string },
): Promise<string[]> {
  const { rows } = await sql<{ course_id: string }>`
    select g.course_id
    from access_grants g
    where g.user_id = ${order.user_id}
      and ((g.order_id = ${order.id} and g.status = 'suspended')
        or (g.order_id is null and exists (
          select 1 from order_item_courses sold
          where sold.order_id = ${order.id} and sold.course_id = g.course_id
            and not exists (
              select 1 from refunds r
              where r.order_item_id = sold.order_item_id
                and r.status = 'processed'))))
      and not exists (
        select 1 from refund_held_access copy
        where copy.order_id = ${order.id} and copy.course_id = g.course_id)
  `.execute(database);
  return rows.map((row) => row.course_id);
}
