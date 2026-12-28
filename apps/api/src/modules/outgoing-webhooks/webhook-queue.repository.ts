import type { WebhookEventType } from "@veolms/contracts";
import type { Database, DatabaseExecutor } from "@veolms/database";
import { sql, type Kysely } from "kysely";

import type { WebhookEndpointRow } from "./webhook-endpoints.repository.ts";
import type { WebhookAnswer } from "./webhook-request.ts";
import { secondsUntilRetry } from "./webhook-schedule.ts";

/**
 * The queue of messages. Every transaction here is short, and none is open
 * while a message is on its way: a message is claimed for a minute, sent,
 * and its result saved only by the one whose claim still stands.
 *
 * Rows are always locked in the order webhook, then message.
 */

const LEASE_SECONDS = 60;
/** At once for one webhook, over all processes. */
const RUNNING_PER_WEBHOOK = 5;
/** For one webhook, over all processes: 50 in 10 seconds is 300 a minute. */
const RATE_LIMIT = 50;
const RATE_SECONDS = 10;

export interface ClaimedDelivery {
  id: string;
  event_id: string;
  event_type: WebhookEventType;
  lease_token: string;
  body: string;
  body_without_contacts: string;
}

export interface ClaimedBatch {
  endpoint: WebhookEndpointRow;
  deliveries: ClaimedDelivery[];
}

const due = sql`(
  exists (
    select 1 from outgoing_webhook_deliveries d
    where d.endpoint_id = e.id and d.status = 'waiting'
      and d.next_try_at <= now()
  ) or exists (
    select 1 from outgoing_webhook_deliveries d
    where d.endpoint_id = e.id and d.status = 'sending'
      and d.lease_until <= now()
  )
)`;

/** Messages on their way whose claim still stands. */
const runningCount = (endpointId: ReturnType<typeof sql.ref>) => sql<number>`(
  select count(*)::int from outgoing_webhook_deliveries running
  where running.endpoint_id = ${endpointId}
    and running.status = 'sending' and running.lease_until > now()
)`;

/**
 * Takes up to `free` messages of the webhook whose turn it is, or null when
 * no webhook has anything to send now. The webhook's row is locked
 * meanwhile, so its limits hold whichever process asks.
 */
export async function claimDeliveries(
  database: Kysely<Database>,
  free: number,
): Promise<ClaimedBatch | null> {
  return await database.transaction().execute(async (trx) => {
    const { rows } = await sql<WebhookEndpointRow>`
      select e.* from outgoing_webhook_endpoints e
      where e.state = 'on'
        and e.deleted_at is null
        and (
          e.rate_window_started_at is null
          or e.rate_window_started_at
            <= now() - make_interval(secs => ${RATE_SECONDS})
          or e.rate_window_count < ${RATE_LIMIT}
        )
        and ${due}
        and ${runningCount(sql.ref("e.id"))} < ${RUNNING_PER_WEBHOOK}
      order by e.claimed_at nulls first, e.id
      limit 1
      for update of e skip locked
    `.execute(trx);
    const endpoint = rows[0];
    if (!endpoint) return null;

    // A process that died left these: nothing is known of them, so they
    // are sent (again), and the try does not count.
    await trx
      .updateTable("outgoing_webhook_deliveries")
      .set({ status: "waiting", lease_until: null, lease_token: null })
      .where("endpoint_id", "=", endpoint.id)
      .where("status", "=", "sending")
      .where("lease_until", "<=", sql<Date>`now()`)
      .execute();

    // Asked again now that the row is locked: another process may have
    // claimed since the query above began.
    const {
      rows: [limits],
    } = await sql<{ running: number; in_window: number }>`
      select ${runningCount(sql.ref("e.id"))} as running,
        case
          when e.rate_window_started_at
            > now() - make_interval(secs => ${RATE_SECONDS})
          then e.rate_window_count else 0
        end as in_window
      from outgoing_webhook_endpoints e where e.id = ${endpoint.id}
    `.execute(trx);
    const { running, in_window: inWindow } = limits!;
    const places = Math.min(
      free,
      RUNNING_PER_WEBHOOK - running,
      RATE_LIMIT - inWindow,
    );
    const deliveries =
      places > 0 ? await takeDue(trx, endpoint.id, places) : [];

    await trx
      .updateTable("outgoing_webhook_endpoints")
      .set({
        claimed_at: sql<Date>`clock_timestamp()`,
        rate_window_count: inWindow + deliveries.length,
        ...(inWindow === 0 ? { rate_window_started_at: sql<Date>`now()` } : {}),
      })
      .where("id", "=", endpoint.id)
      .execute();
    return { endpoint, deliveries };
  });
}

async function takeDue(
  transaction: DatabaseExecutor,
  endpointId: string,
  limit: number,
): Promise<ClaimedDelivery[]> {
  const { rows } = await sql<ClaimedDelivery>`
    with chosen as materialized (
      select id from outgoing_webhook_deliveries
      where endpoint_id = ${endpointId} and status = 'waiting'
        and next_try_at <= now()
      order by next_try_at
      limit ${limit}
      for update skip locked
    )
    update outgoing_webhook_deliveries d
    set status = 'sending', lease_token = gen_random_uuid(),
      lease_until = now() + make_interval(secs => ${LEASE_SECONDS})
    from chosen, outgoing_webhook_events event
    where d.id = chosen.id and event.id = d.event_id
    returning d.id, d.event_id, d.event_type, d.lease_token,
      event.body, event.body_without_contacts
  `.execute(transaction);
  return rows;
}

/** Puts messages back that were claimed but not sent, or cut off. */
export async function giveBack(
  database: DatabaseExecutor,
  delivery: Pick<ClaimedDelivery, "id" | "lease_token">,
): Promise<void> {
  await database
    .updateTable("outgoing_webhook_deliveries")
    .set({ status: "waiting", lease_until: null, lease_token: null })
    .where("id", "=", delivery.id)
    .where("lease_token", "=", delivery.lease_token)
    .where("status", "=", "sending")
    .execute();
}

/**
 * Saves what came of a try. False, changing nothing, when the claim ran out
 * and the message is another's by now.
 */
export async function saveAnswer(
  database: Kysely<Database>,
  endpointId: string,
  delivery: Pick<ClaimedDelivery, "id" | "lease_token">,
  answer: WebhookAnswer,
  sentContactDetails: boolean,
): Promise<boolean> {
  return await database.transaction().execute(async (trx) => {
    const endpoint = await trx
      .selectFrom("outgoing_webhook_endpoints")
      .selectAll()
      .where("id", "=", endpointId)
      .forUpdate()
      .executeTakeFirstOrThrow();
    const row = await trx
      .selectFrom("outgoing_webhook_deliveries")
      .select(["tries", "event_type"])
      .where("id", "=", delivery.id)
      .where("lease_token", "=", delivery.lease_token)
      .where("status", "=", "sending")
      .forUpdate()
      .executeTakeFirst();
    if (!row) return false;

    await insertAttempt(trx, delivery.id, answer, sentContactDetails);
    const isDelivered = answer.failure === null;
    const tries = isDelivered ? row.tries : row.tries + 1;
    const wait = secondsUntilRetry(tries, answer.retryAfterSeconds);
    // Deleted, or this event no longer chosen, while it was on its way.
    const isUnwanted =
      endpoint.deleted_at !== null ||
      !endpoint.event_types.includes(row.event_type);
    const status = isDelivered
      ? "delivered"
      : isUnwanted
        ? "cancelled"
        : wait === null
          ? "failed"
          : "waiting";
    await trx
      .updateTable("outgoing_webhook_deliveries")
      .set({
        status,
        tries,
        last_tried_at: sql<Date>`now()`,
        lease_until: null,
        lease_token: null,
        ...(status === "waiting"
          ? { next_try_at: sql<Date>`now() + make_interval(secs => ${wait})` }
          : { finished_at: sql<Date>`now()` }),
      })
      .where("id", "=", delivery.id)
      .execute();
    await trx
      .updateTable("outgoing_webhook_endpoints")
      .set(
        isDelivered
          ? {
              last_success_at: sql<Date>`now()`,
              failing_since: null,
              failures_in_a_row: 0,
            }
          : {
              failing_since: sql<Date>`coalesce(failing_since, now())`,
              failures_in_a_row: sql<number>`failures_in_a_row + 1`,
            },
      )
      .where("id", "=", endpointId)
      .execute();
    return true;
  });
}

export async function insertAttempt(
  database: DatabaseExecutor,
  deliveryId: string,
  answer: WebhookAnswer,
  sentContactDetails: boolean,
): Promise<void> {
  await database
    .insertInto("outgoing_webhook_attempts")
    .values({
      delivery_id: deliveryId,
      started_at: answer.startedAt,
      duration_ms: answer.durationMs,
      response_status: answer.status,
      failure: answer.failure,
      response_text: answer.text,
      sent_contact_details: sentContactDetails,
    })
    .execute();
}
