import type {
  WebhookDeliveryListQuery,
  WebhookEventType,
} from "@veolms/contracts";
import type { Database, DatabaseExecutor } from "@veolms/database";
import { sql, type Kysely } from "kysely";

import { exactCursorTimestamp } from "../../lib/keyset.ts";
import { stillFailed } from "./webhook-endpoints.repository.ts";
import { insertAttempt } from "./webhook-queue.repository.ts";
import type { WebhookAnswer } from "./webhook-request.ts";

/** The log of messages: reading it, and sending from it again. */

function selectDeliveries(database: DatabaseExecutor) {
  return database
    .selectFrom("outgoing_webhook_deliveries as d")
    .leftJoinLateral(
      (eb) =>
        eb
          .selectFrom("outgoing_webhook_attempts")
          .select(["response_status", "failure", "sent_contact_details"])
          .whereRef("delivery_id", "=", "d.id")
          .orderBy("started_at", "desc")
          .limit(1)
          .as("last"),
      (join) => join.onTrue(),
    )
    .select([
      "d.id",
      "d.event_id",
      "d.endpoint_id",
      "d.event_type",
      "d.reason",
      "d.status",
      "d.next_try_at",
      "d.created_at",
      "last.response_status",
      "last.failure",
      "last.sent_contact_details",
    ])
    .select((eb) =>
      eb
        .selectFrom("outgoing_webhook_attempts")
        .select((count) => count.fn.countAll<number>().as("count"))
        .whereRef("delivery_id", "=", "d.id")
        .as("attempt_count"),
    );
}

export type DeliveryRow = Awaited<ReturnType<typeof listDeliveries>>[number];

/** Newest first. */
export async function listDeliveries(
  database: DatabaseExecutor,
  endpointId: string,
  filter: Pick<WebhookDeliveryListQuery, "status" | "type">,
  after: { at: Date; id: string } | null,
  limit: number,
) {
  let query = selectDeliveries(database)
    .where("d.endpoint_id", "=", endpointId)
    .orderBy("d.created_at", "desc")
    .orderBy("d.id", "desc")
    .limit(limit);
  if (filter.status) query = query.where("d.status", "=", filter.status);
  if (filter.type) query = query.where("d.event_type", "=", filter.type);
  if (after) {
    const at = exactCursorTimestamp(
      ["outgoing_webhook_deliveries"],
      "created_at",
      after.id,
      after.at,
    );
    query = query.where(
      sql<boolean>`(d.created_at, d.id) < (${at}, ${after.id}::uuid)`,
    );
  }
  return await query.execute();
}

/** One message of a webhook that still exists, with its texts. */
export async function findDelivery(database: DatabaseExecutor, id: string) {
  return await selectDeliveries(database)
    .innerJoin("outgoing_webhook_events as event", "event.id", "d.event_id")
    .innerJoin("outgoing_webhook_endpoints as e", "e.id", "d.endpoint_id")
    .select([
      "event.body",
      "event.body_without_contacts",
      "e.send_contact_details",
    ])
    .where("d.id", "=", id)
    .where("e.deleted_at", "is", null)
    .executeTakeFirst();
}

export async function listAttempts(
  database: DatabaseExecutor,
  deliveryId: string,
) {
  return await database
    .selectFrom("outgoing_webhook_attempts")
    .selectAll()
    .where("delivery_id", "=", deliveryId)
    .orderBy("started_at")
    .execute();
}

/** Queues the event of a message again, unless it is queued already. */
export async function insertResend(
  database: DatabaseExecutor,
  delivery: Pick<DeliveryRow, "event_id" | "endpoint_id" | "event_type">,
): Promise<string> {
  await sql`
    insert into outgoing_webhook_deliveries
      (event_id, endpoint_id, event_type, reason)
    select ${delivery.event_id}, ${delivery.endpoint_id},
      ${delivery.event_type}, 'resend'
    where not exists (
      select 1 from outgoing_webhook_deliveries queued
      where queued.event_id = ${delivery.event_id}
        and queued.endpoint_id = ${delivery.endpoint_id}
        and queued.status in ('waiting', 'sending')
    )
    on conflict do nothing
  `.execute(database);
  const { id } = await database
    .selectFrom("outgoing_webhook_deliveries")
    .select("id")
    .where("event_id", "=", delivery.event_id)
    .where("endpoint_id", "=", delivery.endpoint_id)
    .orderBy(sql`status in ('waiting', 'sending')`, "desc")
    .orderBy("created_at", "desc")
    .limit(1)
    .executeTakeFirstOrThrow();
  return id;
}

/**
 * Queues again what failed in a period and was not sent since, oldest
 * first. The caller holds the webhook's row, so two presses do not double.
 */
export async function insertResends(
  transaction: DatabaseExecutor,
  endpointId: string,
  period: { from: Date; to: Date },
  limit: number,
): Promise<number> {
  const { numAffectedRows } = await sql`
    insert into outgoing_webhook_deliveries
      (event_id, endpoint_id, event_type, reason)
    select d.event_id, d.endpoint_id, d.event_type, 'resend'
    from outgoing_webhook_deliveries d
    where d.endpoint_id = ${endpointId} and d.status = 'failed'
      and d.reason <> 'test'
      and d.created_at between ${period.from} and ${period.to}
      and ${stillFailed}
    group by d.event_id, d.endpoint_id, d.event_type
    order by min(d.created_at)
    limit ${limit}
    on conflict do nothing
  `.execute(transaction);
  return Number(numAffectedRows ?? 0);
}

/** Keeps a test message and what came of it, for the log. */
export async function insertTest(
  database: Kysely<Database>,
  input: {
    eventId: string;
    endpointId: string;
    type: WebhookEventType;
    body: string;
    bodyWithoutContacts: string;
    answer: WebhookAnswer;
    sentContactDetails: boolean;
  },
): Promise<string> {
  return await database.transaction().execute(async (trx) => {
    const now = new Date();
    await trx
      .insertInto("outgoing_webhook_events")
      .values({
        id: input.eventId,
        event_type: input.type,
        dedupe_key: `test:${input.eventId}`,
        endpoint_ids: [input.endpointId],
        facts: {},
        body: input.body,
        body_without_contacts: input.bodyWithoutContacts,
        prepared_at: now,
      })
      .execute();
    const isDelivered = input.answer.failure === null;
    const { id } = await trx
      .insertInto("outgoing_webhook_deliveries")
      .values({
        event_id: input.eventId,
        endpoint_id: input.endpointId,
        event_type: input.type,
        reason: "test",
        status: isDelivered ? "delivered" : "failed",
        tries: isDelivered ? 0 : 1,
        last_tried_at: now,
        finished_at: now,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    await insertAttempt(trx, id, input.answer, input.sentContactDetails);
    return id;
  });
}
