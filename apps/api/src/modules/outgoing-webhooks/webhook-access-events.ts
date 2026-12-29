import type { DatabaseExecutor } from "@veolms/database";
import { sql, type RawBuilder } from "kysely";
import crypto from "node:crypto";

import { recordWebhookEvents, type WebhookFacts } from "./webhook-events.ts";

/** A course a learner got just now: what `startedAccess` returns. */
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
        where new.source = 'linked_course'
          and access.user_id = new.user_id
          and access.course_id = new.course_id
      )
    )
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
