import type { WebhookEventType } from "@veolms/contracts";
import type {
  Database,
  DatabaseExecutor,
  OutgoingWebhookEndpointTable,
} from "@veolms/database";
import { sql, type Kysely, type Transaction, type Updateable } from "kysely";

import { createOutboxService } from "../../events/outbox.service.ts";
import {
  lockEndpoint,
  NOT_FAILING,
  type WebhookEndpointRow,
} from "./webhook-endpoints.repository.ts";
import type { WebhookAnswer } from "./webhook-request.ts";
import {
  hasFailedTooLong,
  nextRest,
  REST_AFTER_FAILURES,
  secondsUntilRetry,
} from "./webhook-schedule.ts";

/**
 * The queue of messages. Every transaction here is short, and none is open
 * while a message is on its way: a message is claimed for a minute, sent,
 * and its result saved only by the one whose claim still stands.
 *
 * Rows are always locked in the order webhook, then message.
 */

/** "Gone": the receiver says nobody listens there any more. */
const GONE = 410;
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

const hasExpired = sql`exists (
  select 1 from outgoing_webhook_deliveries d
  where d.endpoint_id = e.id and d.status = 'sending'
    and d.lease_until <= now()
)`;
const hasDue = sql`exists (
  select 1 from outgoing_webhook_deliveries d
  where d.endpoint_id = e.id and d.status = 'waiting'
    and d.next_try_at <= now()
)`;
/** A resting webhook tries any of them, due or not. */
const hasWaiting = sql`exists (
  select 1 from outgoing_webhook_deliveries d
  where d.endpoint_id = e.id and d.status = 'waiting'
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
        and case when e.rest_step = 0
          then (${hasDue} or ${hasExpired})
            and ${runningCount(sql.ref("e.id"))} < ${RUNNING_PER_WEBHOOK}
          else e.resting_until <= now()
            and (${hasWaiting} or ${hasExpired})
            and ${runningCount(sql.ref("e.id"))} = 0
          end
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
    const isTrial = endpoint.rest_step > 0;
    const places = Math.min(
      free,
      (isTrial ? 1 : RUNNING_PER_WEBHOOK) - running,
      RATE_LIMIT - inWindow,
    );
    const deliveries =
      places > 0 ? await take(trx, endpoint.id, places, isTrial) : [];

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

/**
 * The messages due longest. For a trial, whichever waits and was tried
 * longest ago: one bad message must not keep a healthy receiver resting.
 */
async function take(
  transaction: DatabaseExecutor,
  endpointId: string,
  limit: number,
  isTrial: boolean,
): Promise<ClaimedDelivery[]> {
  const { rows } = await sql<ClaimedDelivery>`
    with chosen as materialized (
      select id from outgoing_webhook_deliveries
      where endpoint_id = ${endpointId} and status = 'waiting'
        ${isTrial ? sql`` : sql`and next_try_at <= now()`}
      order by ${isTrial ? sql`last_tried_at nulls first,` : sql``} next_try_at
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
 * Saves what came of a try to `sentTo`, the webhook as it was claimed. An
 * answer from an address changed since says nothing about the new one: the
 * message goes there at once and the webhook's health stays. False, changing
 * nothing, when the claim ran out and the message is another's by now.
 */
export async function saveAnswer(
  database: Kysely<Database>,
  sentTo: Pick<WebhookEndpointRow, "id" | "address_encrypted">,
  delivery: Pick<ClaimedDelivery, "id" | "lease_token">,
  answer: WebhookAnswer,
  sentContactDetails: boolean,
): Promise<boolean> {
  return await database.transaction().execute(async (trx) => {
    const endpoint = await trx
      .selectFrom("outgoing_webhook_endpoints")
      .selectAll()
      .where("id", "=", sentTo.id)
      .forUpdate()
      .executeTakeFirstOrThrow();
    const isOldAddress =
      endpoint.address_encrypted !== sentTo.address_encrypted;
    const row = await trx
      .selectFrom("outgoing_webhook_deliveries")
      .select(["tries", "event_type", "reason"])
      .where("id", "=", delivery.id)
      .where("lease_token", "=", delivery.lease_token)
      .where("status", "=", "sending")
      .forUpdate()
      .executeTakeFirst();
    if (!row) return false;

    await insertAttempt(trx, delivery.id, answer, sentContactDetails);
    const isDelivered = answer.failure === null;
    // The receiver was unwell, not the message: that uses up no try.
    const usesTry =
      !isDelivered &&
      !isOldAddress &&
      answer.status !== GONE &&
      endpoint.rest_step === 0 &&
      endpoint.state !== "held";
    const tries = row.tries + (usesTry ? 1 : 0);
    const wait = usesTry
      ? secondsUntilRetry(tries, answer.retryAfterSeconds)
      : 0;
    // Deleted, or this event no longer chosen, while it was on its way.
    const isUnwanted =
      endpoint.deleted_at !== null ||
      (row.reason === "event" &&
        !endpoint.event_types.includes(row.event_type));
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
    if (!isOldAddress) await saveHealth(trx, endpoint, answer);
    return true;
  });
}

/** What the answer says about the webhook as a whole. */
async function saveHealth(
  transaction: Transaction<Database>,
  endpoint: WebhookEndpointRow,
  answer: WebhookAnswer,
): Promise<void> {
  const now = new Date();
  const save = (changes: Updateable<OutgoingWebhookEndpointTable>) =>
    transaction
      .updateTable("outgoing_webhook_endpoints")
      .set(changes)
      .where("id", "=", endpoint.id)
      .execute();
  if (answer.failure === null) {
    await save({ ...NOT_FAILING, last_success_at: now });
    return;
  }
  const failures = endpoint.failures_in_a_row + 1;
  const failingSince = endpoint.failing_since ?? now;
  // Sent before the rest began, its failure is no news.
  const isStillResting =
    endpoint.resting_until !== null && endpoint.resting_until > now;
  const rest =
    !isStillResting && failures >= REST_AFTER_FAILURES
      ? nextRest(endpoint.rest_step, answer.retryAfterSeconds)
      : null;
  await save({
    failing_since: failingSince,
    failures_in_a_row: failures,
    ...(rest
      ? {
          rest_step: rest.step,
          resting_until: new Date(now.getTime() + rest.seconds * 1000),
        }
      : {}),
  });
  if (answer.status === GONE) {
    await hold(transaction, endpoint, "gone");
  } else if (hasFailedTooLong(failingSince, failures, now)) {
    await hold(transaction, endpoint, "failing");
  }
}

/**
 * Stops sending until someone turns it on again, and tells those who look
 * after webhooks, once. It goes on collecting events meanwhile.
 */
async function hold(
  transaction: Transaction<Database>,
  endpoint: WebhookEndpointRow,
  reason: NonNullable<WebhookEndpointRow["hold_reason"]>,
): Promise<void> {
  if (endpoint.state !== "on" || endpoint.deleted_at !== null) return;
  const heldAt = new Date();
  await transaction
    .updateTable("outgoing_webhook_endpoints")
    .set({ state: "held", hold_reason: reason, held_at: heldAt })
    .where("id", "=", endpoint.id)
    .execute();
  await createOutboxService().publish(transaction, {
    type: "webhook.held",
    version: 1,
    dedupeKey: `webhook.held:${endpoint.id}:${heldAt.toISOString()}`,
    occurredAt: heldAt,
    payload: {
      webhookId: endpoint.id,
      name: endpoint.name,
      host: endpoint.host,
      reason,
    },
  });
}

/** Holds a webhook whose address or secret this server cannot decrypt. */
export async function holdUnreadable(
  database: Kysely<Database>,
  seen: WebhookEndpointRow,
): Promise<void> {
  await database.transaction().execute(async (trx) => {
    const endpoint = await lockEndpoint(trx, seen.id);
    // Replaced a moment ago: then it can be read again.
    if (
      endpoint?.address_encrypted === seen.address_encrypted &&
      endpoint.secret_encrypted === seen.secret_encrypted
    ) {
      await hold(trx, endpoint, "secret_unreadable");
    }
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
