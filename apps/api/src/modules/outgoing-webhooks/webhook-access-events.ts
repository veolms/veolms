import type { DatabaseExecutor } from "@veolms/database";
import { sql, type RawBuilder } from "kysely";
import crypto from "node:crypto";

import { recordWebhookEvents, type WebhookFacts } from "./webhook-events.ts";

/**
 * A course a learner got just now, or got the rest of: what `startedAccess`
 * and `upgradedAccess` return.
 */
export interface StartedAccess {
  userId: string;
  courseId: string;
  facts: WebhookFacts["enrollment.created"];
}

/**
 * For the `returning` of any statement that writes `enrollments`: what
 * started, or null when the learner had the course already. It compares the
 * row before and after that very write, so of two purchases at the same
 * moment only one starts anything.
 *
 * A row changed earlier in the same transaction does not count (its `xmin`
 * is this transaction): there, access moves from one source to another,
 * such as a refunded order to a course that links it, and never ended.
 */
export const startedAccess: RawBuilder<StartedAccess | null> = sql`case
  when new.status = 'active'
    and (new.access_expires_at is null or new.access_expires_at > now())
    and (
      old.id is null
      or (
        old.xmin <> pg_current_xact_id()::xid
        and (
          old.status in ('revoked', 'expired')
          or (old.status = 'active' and old.access_expires_at <= now())
        )
      )
    )
  then jsonb_build_object(
    'userId', new.user_id,
    'courseId', new.course_id,
    'facts', jsonb_build_object(
      'enrollmentId', new.id,
      'kind', case when old.id is null then 'new' else 'reactivated' end,
      'source', new.source,
      'startsAt', new.access_starts_at,
      'endsAt', new.access_expires_at,
      'orderId', new.order_id,
      'sectionIds', (
        select to_jsonb(access.section_ids)
        from access_grants access
        where (new.source = 'linked_course' or access.source = 'emi')
          and access.user_id = new.user_id
          and access.course_id = new.course_id
      )
    )
  )
end`;

/**
 * For the `returning` of any statement that can open a whole course on
 * `access_grants`: the upgrade, or null unless the learner had only some
 * sections of it until this very write. Which sections are open is kept
 * there and not on the enrollment, whose write follows. Access that had
 * ended is left to that write (`startedAccess`), so one change never sends
 * two.
 */
export const upgradedAccess: RawBuilder<StartedAccess | null> = sql`case
  when old.status = 'active'
    and (old.valid_until is null or old.valid_until > now())
    and old.source in ('linked_course', 'emi')
    and old.section_ids is not null
    and new.status = 'active'
    and (new.valid_until is null or new.valid_until > now())
    -- Another source opens all of it, whatever the row still names.
    and (new.source not in ('linked_course', 'emi') or new.section_ids is null)
  then (
    select jsonb_build_object(
      'userId', new.user_id,
      'courseId', new.course_id,
      'facts', jsonb_build_object(
        'enrollmentId', enrollment.id,
        'kind', 'upgraded',
        'source', case new.source
          when 'purchase' then 'direct_purchase' else new.source end,
        'startsAt', new.valid_from,
        'endsAt', new.valid_until,
        'orderId', new.order_id,
        'sectionIds', null
      )
    )
    from enrollments enrollment
    where enrollment.user_id = new.user_id
      and enrollment.course_id = new.course_id
      and enrollment.status = 'active'
      and (enrollment.access_expires_at is null
           or enrollment.access_expires_at > now())
  )
end`;

/** Records `enrollment.created` for the rows of one write, all at once. */
export async function recordStartedAccess(
  transaction: DatabaseExecutor,
  rows: readonly { started_access: StartedAccess | null }[],
): Promise<void> {
  await recordWebhookEvents(
    transaction,
    "enrollment.created",
    rows
      .flatMap((row) => row.started_access ?? [])
      .map((started) => ({
        // Each start is its own: access can end and start again.
        dedupeKey: `enrollment.created:${crypto.randomUUID()}`,
        ...started,
      })),
  );
}
