import type { DatabaseExecutor } from "@veolms/database";
import { sql } from "kysely";

import { webhookRecordingErrors } from "./webhook-events.ts";

/** Messages hold learners' details: they are kept this long, and no longer. */
const KEEP_DAYS = 30;
const DELETE_BATCH = 200;

/**
 * Deletes a batch of old events, with their messages and tries, or once
 * there are none, webhooks deleted long ago. True when more may be left.
 * Who finished which course (`course_completions`) is kept for good.
 */
export async function deleteOldEvents(
  database: DatabaseExecutor,
): Promise<boolean> {
  const { numAffectedRows } = await sql`
    -- Materialized: chosen once. Chosen again for each row, it would skip
    -- those it locked before and take more than a batch.
    with old as materialized (
      select id from outgoing_webhook_events
      where occurred_at < now() - make_interval(days => ${KEEP_DAYS})
      order by occurred_at
      limit ${DELETE_BATCH}
      for update skip locked
    )
    delete from outgoing_webhook_events event
    using old where event.id = old.id
  `.execute(database);
  if (Number(numAffectedRows ?? 0) > 0) return true;
  await sql`
    delete from outgoing_webhook_endpoints e
    where e.deleted_at < now() - make_interval(days => ${KEEP_DAYS})
      and not exists (
        select 1 from outgoing_webhook_deliveries where endpoint_id = e.id
      )
  `.execute(database);
  return false;
}

/** For the ops heartbeat. The age tells more than the count. */
export async function getOutgoingWebhookGauge(database: DatabaseExecutor) {
  const {
    rows: [gauge],
  } = await sql<{
    waiting: number;
    oldestDueSeconds: number;
    failed: number;
    failingWebhooks: number;
    heldWebhooks: number;
  }>`
    select
      (select count(*)::int from outgoing_webhook_deliveries
        where status = 'waiting') as waiting,
      -- Not those of a webhook that is off or held: nobody expects them yet.
      extract(epoch from now() - least(
        now(),
        (select min(occurred_at) from outgoing_webhook_events
          where prepared_at is null and prepare_failed_at is null),
        (select min(next.next_try_at)
          from outgoing_webhook_endpoints e
          cross join lateral (
            select next_try_at from outgoing_webhook_deliveries
            where endpoint_id = e.id and status = 'waiting'
            order by next_try_at limit 1
          ) next
          where e.state = 'on' and e.deleted_at is null)
      ))::int as "oldestDueSeconds",
      (select count(*)::int from outgoing_webhook_deliveries
        where status = 'failed') as failed,
      count(*) filter (where state = 'on' and failures_in_a_row > 0)::int
        as "failingWebhooks",
      count(*) filter (where state = 'held')::int as "heldWebhooks"
    from outgoing_webhook_endpoints where deleted_at is null
  `.execute(database);
  return { ...gauge!, recordingErrors: webhookRecordingErrors() };
}
