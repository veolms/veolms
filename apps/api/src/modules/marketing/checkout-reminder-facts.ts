import { scopeRowCondition } from "@veolms/api-core";
import type { DatabaseExecutor } from "@veolms/database";
import { sql } from "kysely";

import type { CheckoutReminderFacts } from "./checkout-reminder-decision.ts";
import type { checkoutReminderPlan } from "./checkout-reminder-schedule.ts";
import { activeEnrollment } from "./marketing-audience.ts";
import { markerOf } from "./marketing-optout-markers.ts";
import type {
  ClaimedRecipient,
  MarketingEmailRow,
} from "./marketing.repository.ts";

/** A payment window handed out this recently may still be paid (D7). */
const HANDED_OUT_WINDOW_MINUTES = 15;

interface FactsRow {
  audience: "ok" | "opted_out" | "suppressed";
  order_found: boolean;
  order_status: string | null;
  order_total: string | number | null;
  order_created_at: Date | null;
  enrolled: boolean;
  newer_order_for_course: boolean;
  manual_payment_pending: boolean;
  payment_in_flight: boolean;
  course_available: boolean;
  step1_status: string | null;
  step1_skip_reason: string | null;
  sent_to_user_last_24h: number;
  sent_for_course_other_order_last_7d: boolean;
}

/**
 * Everything the send decision needs about one claimed checkout reminder,
 * read in a single query (one scalar subquery per fact, each on an index:
 * spec §7).
 */
export async function loadCheckoutReminderFacts(
  database: DatabaseExecutor,
  row: ClaimedRecipient,
  plan: ReturnType<typeof checkoutReminderPlan>,
  step1Email: MarketingEmailRow,
  now: Date,
): Promise<CheckoutReminderFacts> {
  const orderId = row.order_id;
  const courseId = row.course_id;
  const userId = row.user_id;
  /** Orders by this person for the course, newer than the reminded one. */
  const newerSameCourse = (alias: string) => sql`
    ${sql.ref(`${alias}.user_id`)} = ${userId}::uuid
    and exists (
      select 1 from order_items ni
      where ni.order_id = ${sql.ref(`${alias}.id`)} and ni.course_id = ${courseId}::uuid
    )
    and (${sql.ref(`${alias}.created_at`)}, ${sql.ref(`${alias}.id`)}) > (o.created_at, o.id)
  `;

  const result = await sql<FactsRow>`
    select
      case
        when exists (
          select 1 from email_suppressions s where s.email = lower(u.email)
        ) then 'suppressed'
        when u.id is null
          or u.is_deleted
          or u.email is null
          or u.email_verified_at is null
          or not coalesce(
            (select p.enabled from notification_preferences p
              where p.user_id = u.id and p.notification_type = 'marketing.email'
                and p.channel = 'email'),
            not exists (
              select 1 from marketing_email_optouts out
              where out.email = lower(u.email)
            ) and not exists (
              select 1 from marketing_optout_markers m
              where m.email_hash = ${markerOf(sql`u.email`)}
            )
          ) then 'opted_out'
        else 'ok'
      end as audience,
      o.id is not null as order_found,
      o.status as order_status,
      o.total_amount as order_total,
      o.created_at as order_created_at,
      exists (
        select 1
        from order_items own
        join enrollments e on e.course_id = own.course_id and e.user_id = ${userId}::uuid
        where own.order_id = ${orderId}::uuid and ${activeEnrollment("e")}
      ) as enrolled,
      exists (
        select 1 from orders newer where ${newerSameCourse("newer")}
      ) as newer_order_for_course,
      exists (
        select 1
        from manual_payment_requests m
        join orders mo on mo.id = m.order_id
        where m.status = 'pending'
          and (mo.id = o.id or (${newerSameCourse("mo")}))
      ) as manual_payment_pending,
      (
        (
          o.status not in ('paid', 'partially_refunded', 'refunded')
          and exists (
            select 1 from payments p
            where p.order_id = o.id and p.status in ('processing', 'captured')
          )
        )
        or exists (
          select 1
          from payment_attempts a
          join payments p on p.id = a.payment_id
          where p.order_id = ${orderId}::uuid
            and p.gateway_provider not in ('free', 'manual')
            and a.status = 'initiated'
            and a.created_at > ${now}::timestamptz - make_interval(mins => ${HANDED_OUT_WINDOW_MINUTES})
        )
      ) is true as payment_in_flight,
      exists (
        select 1
        from courses c
        join course_pricing cp on cp.course_id = c.id
        where c.id = ${courseId}::uuid
          and c.status = 'published' and c.deleted_at is null
          and cp.pricing_type = 'paid' and cp.sale_price > 0
          and cp.linked_only = false
      ) as course_available,
      s1.status as step1_status,
      s1.skip_reason as step1_skip_reason,
      (
        select count(*)::int
        from marketing_email_recipients x
        where x.user_id = ${userId}::uuid and x.order_id is not null
          and x.status = 'sent'
          and x.sent_at > ${now}::timestamptz - interval '24 hours'
          and x.id <> ${row.id}::uuid
      ) as sent_to_user_last_24h,
      exists (
        select 1
        from marketing_email_recipients x
        where x.user_id = ${userId}::uuid and x.course_id = ${courseId}::uuid
          and x.order_id is not null and x.order_id <> ${orderId}::uuid
          and x.status = 'sent'
          and x.sent_at > ${now}::timestamptz - interval '7 days'
          and x.id <> ${row.id}::uuid
      ) as sent_for_course_other_order_last_7d
    from (select 1) one
    left join users u on u.id = ${userId}::uuid and ${scopeRowCondition("u")}
    left join orders o on o.id = ${orderId}::uuid
    left join lateral (
      select r1.status, r1.skip_reason
      from marketing_email_recipients r1
      where r1.order_id = ${orderId}::uuid and r1.step = 1
      limit 1
    ) s1 on true
  `.execute(database);
  const facts = result.rows[0]!;

  const step: 1 | 2 = row.step === 2 ? 2 : 1;
  const hours = step === 1 ? plan.step1Hours : plan.step2Hours;
  const stepDueAt =
    facts.order_created_at && hours !== null
      ? new Date(facts.order_created_at.getTime() + hours * 3_600_000)
      : row.created_at;
  return {
    step,
    queuedAt: row.created_at,
    enabledAt: step1Email.enabled_at,
    automationActive: step1Email.status === "active",
    stepEnabled: step === 1 || plan.step2Hours !== null,
    stepDueAt,
    audience: facts.audience,
    order: facts.order_found
      ? {
          status: facts.order_status!,
          totalAmount: Number(facts.order_total ?? 0),
        }
      : null,
    enrolled: facts.enrolled,
    newerOrderForCourse: facts.newer_order_for_course,
    manualPaymentPending: facts.manual_payment_pending,
    paymentInFlight: facts.payment_in_flight,
    courseAvailable: facts.course_available,
    step1:
      step === 2 && facts.step1_status !== null
        ? { status: facts.step1_status, skipReason: facts.step1_skip_reason }
        : null,
    sentToUserLast24h: facts.sent_to_user_last_24h,
    sentForCourseOtherOrderLast7d: facts.sent_for_course_other_order_last_7d,
  };
}
