import {
  webhookAmountDecimal,
  webhookEventTypeSchema,
  type WebhookData,
  type WebhookEventType,
} from "@veolms/contracts";
import type {
  Database,
  DatabaseExecutor,
  OutgoingWebhookEventTable,
} from "@veolms/database";
import type { FastifyBaseLogger } from "fastify";
import { sql, type Kysely, type Selectable } from "kysely";

import type { WebhookFacts } from "./webhook-events.ts";
import {
  buildMessage,
  readAcademy,
  type WebhookAcademy,
} from "./webhook-messages.ts";

/**
 * Turns noted events into the text that is sent and one delivery per
 * webhook, seconds after they happened. From then on the text never changes:
 * a retry next week says what the first try said.
 */

type EventRow = Selectable<OutgoingWebhookEventTable>;

const PREPARE_BATCH = 100;
const PREPARE_TRIES = 5;
const MESSAGE_MAX_BYTES = 256 * 1024;

/** Prepares the oldest events; returns how many it took. */
export async function prepareWebhookEvents(
  database: Kysely<Database>,
  logger: FastifyBaseLogger,
  limit = PREPARE_BATCH,
): Promise<number> {
  return await database.transaction().execute(async (trx) => {
    // The webhooks first, then the events: the order every change to a
    // webhook takes them in. Held until the deliveries are in, so a type
    // removed or a webhook deleted meanwhile finds them and cancels them.
    const endpoints = await trx
      .selectFrom("outgoing_webhook_endpoints")
      .select(["id", "event_types"])
      .where("deleted_at", "is", null)
      .orderBy("id")
      .forShare()
      .execute();
    const events = await trx
      .selectFrom("outgoing_webhook_events")
      .selectAll()
      .where("prepared_at", "is", null)
      .where("prepare_failed_at", "is", null)
      .orderBy("occurred_at")
      .limit(limit)
      .forUpdate()
      .skipLocked()
      .execute();
    if (events.length === 0) return 0;

    const names = await readNames(trx, events);
    const prepared: { id: string; body: string; without: string }[] = [];
    const failed: string[] = [];
    for (const event of events) {
      try {
        prepared.push({ id: event.id, ...writeTexts(event, names) });
      } catch (error) {
        failed.push(event.id);
        logger.error(
          {
            webhookEventId: event.id,
            type: event.event_type,
            tries: event.prepare_tries + 1,
            reason: (error as Error).message.slice(0, 500),
          },
          "A webhook message could not be prepared",
        );
      }
    }
    await savePrepared(trx, prepared);
    await saveFailed(trx, failed);
    await insertDeliveries(trx, prepared, events, endpoints);
    return events.length;
  });
}

interface Names {
  academy: WebhookAcademy;
  users: Map<
    string,
    { name: string; email: string | null; phone: string | null }
  >;
  courses: Map<string, { title: string; slug: string }>;
  orderNumbers: Map<string, string>;
  sectionTitles: Map<string, string>;
}

const accessFacts = (event: EventRow) =>
  event.event_type === "enrollment.created"
    ? (event.facts as WebhookFacts["enrollment.created"])
    : null;

/** Everything the batch needs, in one query per table. */
async function readNames(
  database: DatabaseExecutor,
  events: readonly EventRow[],
): Promise<Names> {
  const ids = (pick: (event: EventRow) => readonly (string | null)[]) => [
    ...new Set(events.flatMap(pick).filter((id) => id !== null)),
  ];
  const anyOf = (values: string[]) => sql<boolean>`id = any(${values}::uuid[])`;
  const users = await database
    .selectFrom("users")
    .select(["id", "display_name", "email", "phone_no", "is_deleted"])
    .where(anyOf(ids((event) => [event.user_id])))
    .execute();
  const courses = await database
    .selectFrom("courses")
    .select(["id", "title", "slug"])
    .where(anyOf(ids((event) => [event.course_id])))
    .execute();
  const orderIds = ids((event) => [accessFacts(event)?.orderId ?? null]);
  const orders = orderIds.length
    ? await database
        .selectFrom("orders")
        .select(["id", "order_number"])
        .where(anyOf(orderIds))
        .execute()
    : [];
  const sectionIds = ids((event) => accessFacts(event)?.sectionIds ?? []);
  const sections = sectionIds.length
    ? await database
        .selectFrom("course_sections")
        .select(["id", "title"])
        .where(anyOf(sectionIds))
        .execute()
    : [];
  return {
    academy: await readAcademy(database),
    users: new Map(
      users.map((user) => [
        user.id,
        {
          name: user.display_name,
          email: user.is_deleted ? null : user.email,
          phone: user.is_deleted ? null : user.phone_no,
        },
      ]),
    ),
    courses: new Map(courses.map((course) => [course.id, course])),
    orderNumbers: new Map(orders.map((row) => [row.id, row.order_number])),
    sectionTitles: new Map(sections.map((row) => [row.id, row.title])),
  };
}

/** The part of `data` that is not about the person. */
function describe(
  event: EventRow,
  names: Names,
): { [Type in WebhookEventType]: Omit<WebhookData[Type], "user"> } {
  const course = () => {
    const known = names.courses.get(event.course_id!);
    return {
      id: event.course_id!,
      title: known?.title ?? null,
      slug: known?.slug ?? null,
      url: known ? `${names.academy.url}/courses/${known.slug}/overview` : null,
    };
  };
  const facts = event.facts as unknown;
  return {
    get "user.registered"() {
      return facts as WebhookFacts["user.registered"];
    },
    get "enrollment.created"() {
      const access = facts as WebhookFacts["enrollment.created"];
      const orderNumber = names.orderNumbers.get(access.orderId ?? "");
      return {
        course: course(),
        enrollment: {
          id: access.enrollmentId,
          kind: access.kind,
          source: access.source,
          startsAt: new Date(access.startsAt).toISOString(),
          endsAt: access.endsAt && new Date(access.endsAt).toISOString(),
          wholeCourse: access.sectionIds === null,
          sections: (access.sectionIds ?? []).flatMap(
            (id) => names.sectionTitles.get(id) ?? [],
          ),
        },
        order:
          access.orderId && orderNumber
            ? { id: access.orderId, number: orderNumber }
            : null,
      };
    },
    get "payment.completed"() {
      const { order, payment } = facts as WebhookFacts["payment.completed"];
      return {
        order,
        payment: {
          ...payment,
          amountDecimal: webhookAmountDecimal(payment.amount, payment.currency),
        },
      };
    },
    get "course.completed"() {
      return {
        course: course(),
        completedAt: event.occurred_at.toISOString(),
      };
    },
    get "certificate.issued"() {
      return {
        course: course(),
        ...(facts as WebhookFacts["certificate.issued"]),
      };
    },
  };
}

function writeTexts(
  event: EventRow,
  names: Names,
): { body: string; without: string } {
  const type = webhookEventTypeSchema.parse(event.event_type);
  const known = names.users.get(event.user_id!);
  const user = {
    id: event.user_id!,
    name: known?.name ?? null,
    email: known?.email ?? null,
    phone: known?.phone ?? null,
  };
  const rest = describe(event, names)[type];
  const write = (person: typeof user) =>
    buildMessage({
      eventId: event.id,
      type,
      version: event.event_version,
      occurredAt: event.occurred_at,
      isTest: false,
      academy: names.academy,
      data: { user: person, ...rest } as WebhookData[typeof type],
    });
  const body = write(user);
  if (Buffer.byteLength(body) > MESSAGE_MAX_BYTES) {
    throw new Error("The message is larger than 256 KB");
  }
  return { body, without: write({ ...user, email: null, phone: null }) };
}

async function savePrepared(
  database: DatabaseExecutor,
  prepared: readonly { id: string; body: string; without: string }[],
): Promise<void> {
  if (prepared.length === 0) return;
  await sql`
    update outgoing_webhook_events event
    set body = text.body, body_without_contacts = text.without,
      prepared_at = now(), prepare_tries = prepare_tries + 1
    from unnest(
      ${prepared.map((item) => item.id)}::uuid[],
      ${prepared.map((item) => item.body)}::text[],
      ${prepared.map((item) => item.without)}::text[]
    ) as text(id, body, without)
    where event.id = text.id
  `.execute(database);
}

/** Tried again on the next round; after the last try it is passed by. */
async function saveFailed(
  database: DatabaseExecutor,
  ids: readonly string[],
): Promise<void> {
  if (ids.length === 0) return;
  await sql`
    update outgoing_webhook_events
    set prepare_tries = prepare_tries + 1,
      prepare_failed_at =
        case when prepare_tries + 1 >= ${PREPARE_TRIES} then now() end
    where id = any(${ids}::uuid[])
  `.execute(database);
}

async function insertDeliveries(
  database: DatabaseExecutor,
  prepared: readonly { id: string }[],
  events: readonly EventRow[],
  endpoints: readonly { id: string; event_types: string[] }[],
): Promise<void> {
  const ready = new Set(prepared.map((item) => item.id));
  const rows = events
    .filter((event) => ready.has(event.id))
    .flatMap((event) =>
      endpoints
        .filter(
          (endpoint) =>
            event.endpoint_ids.includes(endpoint.id) &&
            endpoint.event_types.includes(event.event_type),
        )
        .map((endpoint) => ({
          event_id: event.id,
          endpoint_id: endpoint.id,
          event_type: event.event_type,
        })),
    );
  if (rows.length === 0) return;
  await database
    .insertInto("outgoing_webhook_deliveries")
    .values(rows)
    .onConflict((oc) => oc.doNothing())
    .execute();
}
