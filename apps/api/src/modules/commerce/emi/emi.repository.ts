import type { OrderEmi } from "@veolms/contracts";
import { sql } from "kysely";

import type { Executor } from "../shared/repository.types.ts";
import type { EmiSectionSize } from "./emi.split.ts";

export interface EmiPartRow {
  number: number;
  amount: number;
  due_on: string;
  section_ids: string[];
  paid_order_id: string | null;
}

export interface EmiPlanRow {
  id: string;
  user_id: string;
  course_id: string;
  total_amount: number;
  access_until: Date | null;
  started_at: Date | null;
}

/** What decides whether a course is sold by EMI, and at what price. */
export async function findCourseTerms(database: Executor, courseId: string) {
  return await database
    .selectFrom("courses as c")
    .innerJoin("course_pricing as p", "p.course_id", "c.id")
    .leftJoin("course_access_rules as r", "r.course_id", "c.id")
    .select([
      "c.status",
      "c.unlisted",
      "c.title",
      "p.pricing_type",
      "p.currency",
      "p.sale_price",
      "p.emi_parts",
      "r.access_type",
      "r.duration_type",
      "r.duration_days",
    ])
    .where("c.id", "=", courseId)
    .where("c.deleted_at", "is", null)
    .executeTakeFirst();
}

/** The course's sections that hold a published lesson, in order. */
export async function listSectionSizes(
  database: Executor,
  courseId: string,
): Promise<EmiSectionSize[]> {
  const rows = await sql<{ id: string; seconds: string; lessons: string }>`
    select s.id,
      coalesce(sum(m.duration_seconds), 0) as seconds,
      count(l.id) as lessons
    from course_sections s
    join course_lessons l
      on l.section_id = s.id and l.is_published and l.deleted_at is null
    left join media_assets m on m.id = l.content_media_id and m.type = 'video'
    where s.course_id = ${courseId} and s.deleted_at is null
    group by s.id, s.position
    order by s.position, s.id
  `.execute(database);
  return rows.rows.map((row) => ({
    id: row.id,
    seconds: Number(row.seconds),
    lessons: Number(row.lessons),
  }));
}

export async function findPlan(database: Executor, planId: string) {
  return await database
    .selectFrom("emi_plans")
    .selectAll()
    .where("id", "=", planId)
    .executeTakeFirst();
}

/** The learner's last plan of the course that was begun, if any. */
export async function findStartedPlan(
  database: Executor,
  userId: string,
  courseId: string,
) {
  return await database
    .selectFrom("emi_plans")
    .selectAll()
    .where("user_id", "=", userId)
    .where("course_id", "=", courseId)
    .where("started_at", "is not", null)
    .orderBy("started_at", "desc")
    .limit(1)
    .executeTakeFirst();
}

export async function listParts(
  database: Executor,
  planId: string,
): Promise<EmiPartRow[]> {
  return await database
    .selectFrom("emi_plan_parts")
    .select([
      "number",
      "amount",
      sql<string>`due_on::text`.as("due_on"),
      "section_ids",
      "paid_order_id",
    ])
    .where("plan_id", "=", planId)
    .orderBy("number")
    .execute();
}

export async function insertPlan(
  database: Executor,
  plan: {
    id: string;
    userId: string;
    courseId: string;
    totalAmount: number;
    currency: string;
    parts: ReadonlyArray<{
      number: number;
      amount: number;
      dueOn: string;
      sectionIds: string[];
    }>;
  },
) {
  await database
    .insertInto("emi_plans")
    .values({
      id: plan.id,
      user_id: plan.userId,
      course_id: plan.courseId,
      total_amount: plan.totalAmount,
      currency: plan.currency,
      access_until: null,
      started_at: null,
    })
    .execute();
  await database
    .insertInto("emi_plan_parts")
    .values(
      plan.parts.map((part) => ({
        plan_id: plan.id,
        number: part.number,
        amount: part.amount,
        due_on: part.dueOn,
        section_ids: part.sectionIds,
        paid_order_id: null,
        reminded_on: null,
      })),
    )
    .execute();
}

export async function startPlan(
  database: Executor,
  planId: string,
  values: { startedAt: Date; accessUntil: Date | null },
) {
  await database
    .updateTable("emi_plans")
    .set({ started_at: values.startedAt, access_until: values.accessUntil })
    .where("id", "=", planId)
    .execute();
}

/**
 * Notes the order that paid EMIs `from`..`to`. Returns how many it took:
 * an EMI another order paid is never taken again.
 */
export async function markPartsPaid(
  database: Executor,
  input: { planId: string; from: number; to: number; orderId: string },
): Promise<number> {
  const rows = await database
    .updateTable("emi_plan_parts")
    .set({ paid_order_id: input.orderId })
    .where("plan_id", "=", input.planId)
    .where("number", ">=", input.from)
    .where("number", "<=", input.to)
    .where("paid_order_id", "is", null)
    .returning("number")
    .execute();
  return rows.length;
}

/**
 * Whether the plan's money is going back: an order that paid an EMI of it
 * was refunded, or a refund of the whole of one is waiting on the gateway.
 */
export async function isPlanRefunded(
  database: Executor,
  planId: string,
): Promise<boolean> {
  const found = await sql<{ found: number }>`
    select 1 as found
    from emi_plan_parts part
    join orders o on o.id = part.paid_order_id
    where part.plan_id = ${planId}
      and (
        o.status = 'refunded'
        or exists (
          select 1
          from refunds r
          join payments p on p.id = r.payment_id
          where r.order_id = o.id
            and r.status in ('pending', 'processed')
            and r.amount >= o.total_amount
            -- Not the automatic refund of an extra payment.
            and r.idempotency_key is distinct from 'auto-refund:' || p.id::text
        )
      )
    limit 1
  `.execute(database);
  return found.rows.length > 0;
}

/**
 * The plan an order paid an EMI of, and every order that did; null for any
 * other order, an extra payment for an EMI among them.
 */
export async function findPaidPlan(database: Executor, orderId: string) {
  const rows = await database
    .selectFrom("emi_plan_parts as own")
    .innerJoin("emi_plan_parts as part", "part.plan_id", "own.plan_id")
    .select(["part.plan_id", "part.paid_order_id"])
    .where("own.paid_order_id", "=", orderId)
    .where("part.paid_order_id", "is not", null)
    .execute();
  return rows[0]
    ? {
        planId: rows[0].plan_id,
        orderIds: [...new Set(rows.map((row) => row.paid_order_id!))],
      }
    : null;
}

/** For each of these orders that paid an EMI: the order that paid EMI 1. */
export async function listPlanFirstOrders(
  database: Executor,
  orderIds: readonly string[],
) {
  return await database
    .selectFrom("emi_plan_parts as own")
    .innerJoin("emi_plan_parts as first", (join) =>
      join
        .onRef("first.plan_id", "=", "own.plan_id")
        .on("first.number", "=", 1),
    )
    .innerJoin("orders as o", "o.id", "first.paid_order_id")
    .select(["own.paid_order_id as order_id", "o.id as first_id", "o.paid_at"])
    .where("own.paid_order_id", "in", [...orderIds])
    .execute();
}

/** The EMIs each of these orders pays, for the orders pages. */
export async function listOrderEmis(
  database: Executor,
  orderIds: readonly string[],
) {
  if (orderIds.length === 0) return new Map<string, OrderEmi>();
  const rows = await database
    .selectFrom("orders as o")
    .innerJoin("emi_plan_parts as part", "part.plan_id", "o.emi_plan_id")
    .select((eb) => [
      "o.id",
      "o.emi_from",
      "o.emi_to",
      eb.fn.countAll<string>().as("parts"),
    ])
    .where("o.id", "in", [...orderIds])
    .groupBy("o.id")
    .execute();
  return new Map<string, OrderEmi>(
    rows.map((row) => [
      row.id,
      { from: row.emi_from!, to: row.emi_to!, of: Number(row.parts) },
    ]),
  );
}

export async function findOrderEmi(database: Executor, orderId: string) {
  const row = await database
    .selectFrom("orders")
    .select(["emi_plan_id", "emi_from", "emi_to"])
    .where("id", "=", orderId)
    .executeTakeFirst();
  return row?.emi_plan_id
    ? { planId: row.emi_plan_id, from: row.emi_from!, to: row.emi_to! }
    : null;
}
