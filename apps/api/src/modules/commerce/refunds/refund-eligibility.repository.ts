import type { DatabaseExecutor as Executor } from "@veolms/database";
import { sql } from "kysely";
import { LATE_PAYMENT_GRACE_MS } from "../payments/extra-payment.ts";

export interface OrderWatchTotals {
  orderId: string;
  /**
   * The paid order line these totals are for; null for the order's paid
   * lines together (a lesson two of them open counted once).
   */
  orderItemId: string | null;
  /** The length of every video the order opens. */
  courseSeconds: number;
  /** What the learner's progress covers of those videos. */
  watchedSeconds: number;
  /**
   * Each video's reported progress, or the time the server saw it played
   * since the purchase, whichever is more.
   */
  playedSeconds: number;
  /** The videos the server handed out since the purchase: their length... */
  openedSeconds: number;
  /** ...and how many. */
  openedLessons: number;
}

/**
 * How much of what each order opens its buyer has watched, in seconds: for
 * each paid line of the order, and for its paid lines together.
 *
 * Only lines that cost something count. A free course added to an order
 * used to dilute the share watched of the paid one, so a course watched to
 * the end could be refunded next to a long free one; each paid line is now
 * judged on its own as well.
 *
 * What a line opens: the courses it granted (`order_item_courses`, with
 * the course items themselves for orders paid before that table), and what
 * those courses open of other courses through `course_links`, limited to
 * the sections a link names. That covers a course, a bundle, and part of a
 * course bought on its own. Only published lessons of live sections count;
 * a lesson reached twice counts once.
 *
 * Watched is each video's length times the furthest the learner got into
 * it, the same estimate the analytics use. Played and opened add what the
 * server saw itself (`lesson_playback_records`), which no page reports.
 */
export async function getOrderWatchTotals(
  database: Executor,
  userId: string,
  orderIds: readonly string[],
): Promise<OrderWatchTotals[]> {
  if (orderIds.length === 0) return [];
  const result = await sql<{
    order_id: string;
    order_item_id: string | null;
    course_seconds: string | number;
    watched_seconds: string | number;
    played_seconds: string | number;
    opened_seconds: string | number;
    opened_lessons: string | number;
  }>`
    with granted as (
      select oic.order_id, oic.order_item_id, oic.course_id
      from order_item_courses oic
      join order_items paid on paid.id = oic.order_item_id
      where oic.order_id = any(${[...orderIds]}::uuid[])
        and paid.final_amount > 0
      union
      select oi.order_id, oi.id as order_item_id, oi.course_id
      from order_items oi
      where oi.order_id = any(${[...orderIds]}::uuid[])
        and oi.course_id is not null
        and oi.final_amount > 0
    ),
    item_scope as (
      select g.order_id, g.order_item_id, l.id as lesson_id,
        l.content_media_id
      from granted g
      join course_lessons l on l.course_id = g.course_id
      join course_sections s on s.id = l.section_id and s.deleted_at is null
      where l.deleted_at is null and l.is_published
      union
      select g.order_id, g.order_item_id, l.id as lesson_id,
        l.content_media_id
      from granted g
      join course_links cl on cl.course_id = g.course_id
      join courses lc on lc.id = cl.linked_course_id and lc.deleted_at is null
      join course_lessons l on l.course_id = cl.linked_course_id
      join course_sections s on s.id = l.section_id and s.deleted_at is null
      where l.deleted_at is null and l.is_published
        and (cl.section_ids is null or l.section_id = any(cl.section_ids))
    ),
    scope as (
      select order_id, order_item_id, lesson_id, content_media_id
      from item_scope
      union
      select order_id, null::uuid, lesson_id, content_media_id
      from item_scope
    ),
    progress as (
      select lp.lesson_id, max(lp.progress_percent) as percent
      from learning_progress lp
      where lp.user_id = ${userId}
        and lp.lesson_id in (select lesson_id from scope)
      group by lp.lesson_id
    ),
    playback as (
      -- Opened since the purchase; a row carried over from progress (no
      -- opens) says nothing here.
      select distinct sc.order_id, r.lesson_id, r.seconds
      from item_scope sc
      join orders o on o.id = sc.order_id
      join lesson_playback_records r
        on r.user_id = ${userId} and r.lesson_id = sc.lesson_id
      where r.opens > 0 and r.last_at >= coalesce(o.paid_at, o.created_at)
    )
    select
      sc.order_id,
      sc.order_item_id,
      coalesce(sum(coalesce(ma.duration_seconds, 0)), 0) as course_seconds,
      coalesce(
        sum(coalesce(ma.duration_seconds, 0) * coalesce(p.percent, 0) / 100.0),
        0
      ) as watched_seconds,
      coalesce(
        sum(greatest(
          coalesce(ma.duration_seconds, 0) * coalesce(p.percent, 0) / 100.0,
          least(coalesce(ma.duration_seconds, 0), coalesce(pb.seconds, 0))
        )),
        0
      ) as played_seconds,
      coalesce(
        sum(ma.duration_seconds) filter (where pb.lesson_id is not null),
        0
      ) as opened_seconds,
      count(*) filter (where pb.lesson_id is not null) as opened_lessons
    from scope sc
    left join media_assets ma on ma.id = sc.content_media_id
    left join progress p on p.lesson_id = sc.lesson_id
    left join playback pb
      on pb.order_id = sc.order_id and pb.lesson_id = sc.lesson_id
    group by sc.order_id, sc.order_item_id
  `.execute(database);

  return result.rows.map((row) => ({
    orderId: row.order_id,
    orderItemId: row.order_item_id,
    courseSeconds: Number(row.course_seconds) || 0,
    watchedSeconds: Number(row.watched_seconds) || 0,
    playedSeconds: Number(row.played_seconds) || 0,
    openedSeconds: Number(row.opened_seconds) || 0,
    openedLessons: Number(row.opened_lessons) || 0,
  }));
}

export interface OrderQuizTotals {
  orderId: string;
  /** The quiz pass line. */
  orderItemId: string;
  /** The live quizzes the order's quiz passes open. */
  total: number;
  /** Of those, the ones the learner has started an attempt on. */
  attempted: number;
}

/**
 * For each order with a quiz pass in it: how many of the quizzes it opens
 * the buyer has attempted. A quiz pass opens every quiz attached to its
 * course (`course_quiz_pricing`), and each attached quiz is a
 * `quiz_assignments` row; those of deleted or unpublished lessons are not
 * offered and do not count. A removed link (quiz deleted or taken off its
 * lesson) counts only for a buyer who attempted it, so removing a quiz
 * never makes that buyer more refundable. An attempt still in progress
 * counts: its questions have been seen.
 */
export async function getOrderQuizTotals(
  database: Executor,
  userId: string,
  orderIds: readonly string[],
): Promise<OrderQuizTotals[]> {
  if (orderIds.length === 0) return [];
  const result = await sql<{
    order_id: string;
    order_item_id: string;
    total: string | number;
    attempted: string | number;
  }>`
    with passes as (
      select oi.order_id, oi.id as order_item_id, qp.course_id
      from order_items oi
      join course_quiz_pricing qp on qp.id = oi.quiz_pricing_id
      where oi.order_id = any(${[...orderIds]}::uuid[])
        and oi.item_type = 'quiz'
    ),
    offered as (
      select distinct p.order_id, p.order_item_id, qa.id as assignment_id
      from passes p
      join quiz_assignments qa on qa.course_id = p.course_id
      join quizzes q on q.id = qa.quiz_id
      join course_lessons l on l.id = qa.lesson_id
        and l.deleted_at is null and l.is_published
      where (qa.deleted_at is null and q.deleted_at is null)
        or exists (
          select 1 from quiz_attempts a
          where a.assignment_id = qa.id and a.user_id = ${userId}
        )
    )
    select
      o.order_id,
      o.order_item_id,
      count(*) as total,
      count(*) filter (
        where exists (
          select 1 from quiz_attempts a
          where a.assignment_id = o.assignment_id and a.user_id = ${userId}
        )
      ) as attempted
    from offered o
    group by o.order_id, o.order_item_id
  `.execute(database);

  return result.rows.map((row) => ({
    orderId: row.order_id,
    orderItemId: row.order_item_id,
    total: Number(row.total) || 0,
    attempted: Number(row.attempted) || 0,
  }));
}

export interface RefundableOrderRow {
  id: string;
  user_id: string;
  status: string;
  total_amount: number;
  paid_at: Date | null;
}

/** The orders, if they are this user's, with what decides a refund. */
export function listOrdersForRefund(
  database: Executor,
  userId: string,
  orderIds: readonly string[],
): Promise<RefundableOrderRow[]> {
  if (orderIds.length === 0) return Promise.resolve([]);
  return database
    .selectFrom("orders")
    .select(["id", "user_id", "status", "total_amount", "paid_at"])
    .where("user_id", "=", userId)
    .where("id", "in", [...orderIds])
    .execute();
}

/** The refund request already made for each order, if any. */
export function listRefundRequestStatuses(
  database: Executor,
  orderIds: readonly string[],
): Promise<
  { id: string; order_id: string; status: string; created_at: Date }[]
> {
  if (orderIds.length === 0) return Promise.resolve([]);
  return database
    .selectFrom("refund_requests")
    .select(["id", "order_id", "status", "created_at"])
    .where("order_id", "in", [...orderIds])
    .execute();
}

/**
 * Of these orders, the ones with a refund under way or made: one the
 * gateway has not answered yet, or one it confirmed. A refund that failed
 * is neither, and leaves the order to be refunded again.
 */
export async function listOrdersWithLiveRefund(
  database: Executor,
  orderIds: readonly string[],
): Promise<Set<string>> {
  if (orderIds.length === 0) return new Set();
  const rows = await database
    .selectFrom("refunds")
    .select("order_id")
    .distinct()
    .where("order_id", "in", [...orderIds])
    .where("status", "in", ["pending", "processed"])
    .execute();
  return new Set(rows.map((row) => row.order_id));
}

/** Whether a refund of the order is still waiting on the gateway. */
export async function hasPendingRefund(
  database: Executor,
  orderId: string,
): Promise<boolean> {
  const row = await database
    .selectFrom("refunds")
    .select("id")
    .where("order_id", "=", orderId)
    .where("status", "=", "pending")
    .executeTakeFirst();
  return Boolean(row);
}

/** How many refunds of the order failed: each retry is a new attempt. */
export async function countFailedRefunds(
  database: Executor,
  orderId: string,
): Promise<number> {
  const row = await database
    .selectFrom("refunds")
    .select((eb) => eb.fn.countAll<string>().as("n"))
    .where("order_id", "=", orderId)
    .where("status", "=", "failed")
    .executeTakeFirst();
  return Number(row?.n ?? 0);
}

/**
 * When the learner sent the bank or UPI transfer that paid each order: the
 * request staff verified. The order's `paid_at` is when staff confirmed it,
 * which can be days later.
 */
export async function listTransferSentAt(
  database: Executor,
  orderIds: readonly string[],
): Promise<Map<string, Date>> {
  if (orderIds.length === 0) return new Map();
  const rows = await database
    .selectFrom("manual_payment_requests")
    .select(["order_id", (eb) => eb.fn.min("created_at").as("sent_at")])
    .where("order_id", "in", [...orderIds])
    .where("status", "=", "verified")
    .groupBy("order_id")
    .execute();
  return new Map(
    rows.map((row) => [row.order_id, new Date(row.sent_at as Date)]),
  );
}

/**
 * Of these orders, the ones that bought part of a course (an unlisted
 * course opening some of another's sections) whose price was then credited
 * toward the whole course: a later order of the buyer's for the course the
 * part opens, where the credit was taken. The credit is recorded only as
 * that item's `discount_amount` (pricing's upgrade credit: no coupon is
 * taken on an upgrade), so an upgrade with none (parts paid in another
 * currency, say) credited nothing and leaves the part refundable.
 *
 * An upgrade that can still be paid counts: its price was fixed, credit
 * taken, at checkout. That is one unpaid and open, and one that has
 * expired but whose money can still arrive: within the grace a late
 * payment has (extra-payment.ts's LATE_PAYMENT_GRACE_MS), or while a bank
 * transfer reported for it waits for staff, who may verify it at any time.
 * A part refunded first brings no credit to a later checkout, and a payment
 * for an upgrade whose part was refunded since is sent back
 * (upgrade-credit.ts's findWithdrawnUpgradeCredit).
 *
 * An upgrade names the part lines it credited (`credited_order_item_ids`).
 * One priced before they were kept counts every part of the course paid
 * before it was created.
 */
export async function listOrdersCreditedToUpgrade(
  database: Executor,
  orderIds: readonly string[],
): Promise<Set<string>> {
  if (orderIds.length === 0) return new Set();
  const graceSeconds = LATE_PAYMENT_GRACE_MS / 1000;
  const result = await sql<{ order_id: string }>`
    select distinct part_o.id as order_id
    from orders part_o
    join order_items part_i on part_i.order_id = part_o.id
    join orders up_o
      on up_o.user_id = part_o.user_id and up_o.id <> part_o.id
    join order_items up_i
      on up_i.order_id = up_o.id and up_i.item_type = 'course'
    where part_o.id = any(${[...orderIds]}::uuid[])
      and (
        up_o.status in
          ('pending', 'payment_processing', 'paid', 'partially_refunded')
        or (
          up_o.status = 'expired'
          and (
            up_o.expires_at
              > now() - make_interval(secs => ${graceSeconds}::double precision)
            or exists (
              select 1 from manual_payment_requests m
              where m.order_id = up_o.id and m.status = 'pending'
            )
          )
        )
      )
      and (
        up_i.credited_order_item_ids @> array[part_i.id]
        or (
          up_i.credited_order_item_ids is null
          and up_i.voluntary_amount is null
          and up_i.discount_amount > 0
          and up_o.created_at > part_o.paid_at
          and exists (
            select 1
            from courses part_c
            join course_links cl
              on cl.course_id = part_c.id and cl.section_ids is not null
            where part_c.id = part_i.course_id
              and part_c.unlisted
              and cl.linked_course_id = up_i.course_id
          )
        )
      )
  `.execute(database);
  return new Set(result.rows.map((row) => row.order_id));
}

/**
 * Serializes one buyer's refund requests for the rest of the transaction.
 * The order's row lock covers two requests for the same order only; two
 * orders holding the same course would each look for the other's request
 * and find none.
 */
export async function lockBuyerRefunds(
  transaction: Executor,
  userId: string,
): Promise<void> {
  await sql`select pg_advisory_xact_lock(hashtext(${`veolms:refund-request:${userId}`}))`.execute(
    transaction,
  );
}

/**
 * Of these orders, the ones holding something their buyer has already asked
 * a refund of, on another order: the same course, or the same course's quiz
 * pass. The first is refunded automatically; from then on staff decide, so
 * a course cannot be bought, used and refunded over and over.
 *
 * Counted: a request still waiting (its refund may be on its way) and one
 * that was approved. A rejected one returned nothing. Refunds nobody asked
 * for here (a late or double payment, one staff made themselves) have no
 * request and do not count.
 *
 * The same course is:
 *  - a course both orders granted, on its own or inside a bundle;
 *  - a course and a part of it (an unlisted course opening some of its
 *    sections, `course_links`), in either order.
 * Two courses that only open a third one between them are not the same
 * course, and neither are two parts of one course.
 *
 * For an order that has a request of its own, only requests made before it
 * count: of two, the first is never the repeat.
 */
export async function listRepeatRefundOrders(
  database: Executor,
  orderIds: readonly string[],
): Promise<Set<string>> {
  if (orderIds.length === 0) return new Set();
  const result = await sql<{ order_id: string }>`
    with asked as (
      select o.id as order_id, o.user_id, own.id as request_id,
        own.created_at as requested_at
      from orders o
      left join refund_requests own on own.order_id = o.id
      where o.id = any(${[...orderIds]}::uuid[])
    ),
    pairs as (
      select a.order_id, prior.order_id as prior_order_id
      from asked a
      join refund_requests prior
        on prior.user_id = a.user_id and prior.order_id <> a.order_id
      where prior.status in ('pending', 'approved')
        and (
          a.request_id is null
          or (prior.created_at, prior.id) < (a.requested_at, a.request_id)
        )
    ),
    involved as (
      select order_id from pairs
      union
      select prior_order_id from pairs
    ),
    granted as (
      select oic.order_id, oic.course_id
      from order_item_courses oic
      where oic.order_id in (select order_id from involved)
      union
      select oi.order_id, oi.course_id
      from order_items oi
      where oi.order_id in (select order_id from involved)
        and oi.course_id is not null
    ),
    reached as (
      select order_id, course_id from granted
      union
      select g.order_id, cl.linked_course_id
      from granted g
      join course_links cl on cl.course_id = g.course_id
    ),
    passes as (
      select oi.order_id, qp.course_id
      from order_items oi
      join course_quiz_pricing qp on qp.id = oi.quiz_pricing_id
      where oi.order_id in (select order_id from involved)
    )
    select distinct p.order_id
    from pairs p
    where exists (
        select 1 from granted g
        join reached r on r.course_id = g.course_id
        where g.order_id = p.order_id and r.order_id = p.prior_order_id
      )
      or exists (
        select 1 from reached r
        join granted g on g.course_id = r.course_id
        where r.order_id = p.order_id and g.order_id = p.prior_order_id
      )
      or exists (
        select 1 from passes mine
        join passes theirs on theirs.course_id = mine.course_id
        where mine.order_id = p.order_id
          and theirs.order_id = p.prior_order_id
      )
  `.execute(database);
  return new Set(result.rows.map((row) => row.order_id));
}
