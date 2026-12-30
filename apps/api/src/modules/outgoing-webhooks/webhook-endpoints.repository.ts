import type {
  Database,
  DatabaseExecutor,
  OutgoingWebhookEndpointTable,
} from "@veolms/database";
import { sql, type Kysely, type Selectable, type Updateable } from "kysely";

export type WebhookEndpointRow = Selectable<OutgoingWebhookEndpointTable>;

/** What an endpoint's row says once it is trusted again. */
export const NOT_FAILING = {
  failing_since: null,
  failures_in_a_row: 0,
  rest_step: 0,
  resting_until: null,
} as const;

/** Counting stops here: the page then says "10,000+". */
const COUNT_LIMIT = 10_000;

/** A failed message that was not sent in another way since. */
export const stillFailed = sql<boolean>`not exists (
  select 1 from outgoing_webhook_deliveries later
  where later.event_id = d.event_id
    and later.endpoint_id = d.endpoint_id
    and later.status in ('waiting', 'sending', 'delivered')
)`;

function selectEndpoints(database: DatabaseExecutor) {
  return database
    .selectFrom("outgoing_webhook_endpoints as e")
    .selectAll("e")
    .select([
      sql<number>`(
        select count(*) from (
          select 1 from outgoing_webhook_deliveries d
          where d.endpoint_id = e.id and d.status = 'waiting'
          limit ${COUNT_LIMIT}
        ) counted
      )`.as("waiting_count"),
      sql<number>`(
        select count(*) from (
          select distinct d.event_id from outgoing_webhook_deliveries d
          where d.endpoint_id = e.id and d.status = 'failed'
            and d.reason <> 'test' and ${stillFailed}
          limit ${COUNT_LIMIT}
        ) counted
      )`.as("failed_count"),
    ])
    .where("e.deleted_at", "is", null);
}

export type CountedWebhookEndpoint = WebhookEndpointRow & {
  waiting_count: number;
  failed_count: number;
};

export async function listEndpoints(
  database: DatabaseExecutor,
): Promise<CountedWebhookEndpoint[]> {
  return await selectEndpoints(database)
    .orderBy("e.created_at", "desc")
    .orderBy("e.id")
    .execute();
}

export async function findEndpoint(
  database: DatabaseExecutor,
  id: string,
): Promise<CountedWebhookEndpoint | undefined> {
  return await selectEndpoints(database)
    .where("e.id", "=", id)
    .executeTakeFirst();
}

export async function lockEndpoint(
  transaction: DatabaseExecutor,
  id: string,
): Promise<WebhookEndpointRow | undefined> {
  return await transaction
    .selectFrom("outgoing_webhook_endpoints")
    .selectAll()
    .where("id", "=", id)
    .where("deleted_at", "is", null)
    .forUpdate()
    .executeTakeFirst();
}

/** Adds one, unless there are `limit` already. */
export async function insertEndpoint(
  database: Kysely<Database>,
  values: {
    name: string;
    address_encrypted: string;
    host: string;
    event_types: string[];
    send_contact_details: boolean;
    secret_encrypted: string;
    created_by: string;
  },
  limit: number,
): Promise<string | null> {
  return await database.transaction().execute(async (trx) => {
    // Two at once would both count one below the limit.
    await sql`select pg_advisory_xact_lock(hashtext('outgoing-webhook-limit'))`.execute(
      trx,
    );
    const { count } = await trx
      .selectFrom("outgoing_webhook_endpoints")
      .select((eb) => eb.fn.countAll<number>().as("count"))
      .where("deleted_at", "is", null)
      .executeTakeFirstOrThrow();
    if (Number(count) >= limit) return null;
    const row = await trx
      .insertInto("outgoing_webhook_endpoints")
      .values({ ...values, updated_by: values.created_by })
      .returning("id")
      .executeTakeFirstOrThrow();
    return row.id;
  });
}

export async function updateEndpoint(
  transaction: DatabaseExecutor,
  id: string,
  changes: Updateable<OutgoingWebhookEndpointTable>,
): Promise<void> {
  await transaction
    .updateTable("outgoing_webhook_endpoints")
    .set({ ...changes, updated_at: sql<Date>`now()` })
    .where("id", "=", id)
    .execute();
}

/** Waiting messages that will not be sent; all types when none are named. */
export async function cancelWaiting(
  transaction: DatabaseExecutor,
  endpointId: string,
  keepTypes?: readonly string[],
): Promise<void> {
  let query = transaction
    .updateTable("outgoing_webhook_deliveries")
    .set({ status: "cancelled", finished_at: sql<Date>`now()` })
    .where("endpoint_id", "=", endpointId)
    .where("status", "=", "waiting");
  if (keepTypes) query = query.where("event_type", "not in", [...keepTypes]);
  await query.execute();
}

/** Events that happened a moment ago and have no message yet. */
export async function forgetUnpreparedEvents(
  transaction: DatabaseExecutor,
  endpointId: string,
): Promise<void> {
  await transaction
    .updateTable("outgoing_webhook_events")
    .set({
      endpoint_ids: sql<
        string[]
      >`array_remove(endpoint_ids, ${endpointId}::uuid)`,
    })
    .where("prepared_at", "is", null)
    .where("prepare_failed_at", "is", null)
    .where(sql<boolean>`${endpointId}::uuid = any(endpoint_ids)`)
    .execute();
}

/** Brings waiting messages forward: nothing is known against sending now. */
export async function sendWaitingNow(
  transaction: DatabaseExecutor,
  endpointId: string,
): Promise<void> {
  await transaction
    .updateTable("outgoing_webhook_deliveries")
    .set({ next_try_at: sql<Date>`now()` })
    .where("endpoint_id", "=", endpointId)
    .where("status", "=", "waiting")
    .where("next_try_at", ">", sql<Date>`now()`)
    .execute();
}
