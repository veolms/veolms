import type { WebhookEventType } from "@veolms/contracts";
import type { DatabaseExecutor, Json } from "@veolms/database";
import { sql } from "kysely";

import { config } from "../../config.ts";

/**
 * Noting what happened, for the webhooks that want to know. Runs inside the
 * transaction of a sign-up, a payment or a change of access, so it does the
 * least it can: one insert, which writes nothing when no webhook wants this
 * type. Names, titles and the text to send are read later (webhook-prepare).
 */

/** What must not change later and is at hand at the time. */
export type WebhookFacts = {
  "user.registered": {
    source: "self_signup" | "google" | "github" | "added_by_staff";
  };
  "enrollment.created": {
    enrollmentId: string;
    kind: "new" | "reactivated" | "upgraded";
    source: string;
    startsAt: string;
    endsAt: string | null;
    orderId: string | null;
    /** The sections it is limited to; null for the whole course. */
    sectionIds: string[] | null;
  };
  "payment.completed": {
    order: { id: string; number: string };
    payment: {
      id: string;
      /** In the currency's smallest unit. */
      amount: number;
      currency: string;
      provider: string;
      items: { type: string; title: string }[];
    };
  };
  "course.completed": Record<string, never>;
  "certificate.issued": {
    certificate: {
      id: string;
      code: string;
      verifyUrl: string;
      issuedOn: string;
      nameOnCertificate: string;
    };
  };
};

export interface NewWebhookEvent<Type extends keyof WebhookFacts> {
  /** One message per key, as long as the event is kept. */
  dedupeKey: string;
  userId: string;
  courseId?: string | null;
  facts: WebhookFacts[Type];
}

let recordingErrors = 0;

/** Events this process could not save since it started (ops heartbeat). */
export function webhookRecordingErrors(): number {
  return recordingErrors;
}

/**
 * Never a reason for a sale or a sign-up to fail: what goes wrong here is
 * undone back to the savepoint, logged and counted. `transaction` must be
 * one: the event is kept or undone together with the change itself.
 */
export async function recordWebhookEvents<Type extends keyof WebhookFacts>(
  transaction: DatabaseExecutor,
  type: Type & WebhookEventType,
  events: readonly NewWebhookEvent<Type>[],
): Promise<void> {
  if (!config.OUTGOING_WEBHOOKS_ENABLED || events.length === 0) return;
  const rows = JSON.stringify(
    events.map((event) => ({
      dedupe_key: event.dedupeKey,
      user_id: event.userId,
      course_id: event.courseId ?? null,
      facts: event.facts as Json,
    })),
  );
  await sql`savepoint webhook_event`.execute(transaction);
  try {
    await sql`
      insert into outgoing_webhook_events
        (event_type, dedupe_key, endpoint_ids, user_id, course_id, facts)
      select ${type}, event.dedupe_key, wanting.ids, event.user_id,
        event.course_id, event.facts
      from (
        select array_agg(id) as ids
        from outgoing_webhook_endpoints
        where state <> 'off'
          and deleted_at is null
          and ${type} = any(event_types)
      ) wanting
      cross join jsonb_to_recordset(${rows}::jsonb)
        as event(dedupe_key text, user_id uuid, course_id uuid, facts jsonb)
      where wanting.ids is not null
      on conflict (dedupe_key) do nothing
    `.execute(transaction);
    await sql`release savepoint webhook_event`.execute(transaction);
  } catch (error) {
    await sql`rollback to savepoint webhook_event`.execute(transaction);
    await sql`release savepoint webhook_event`.execute(transaction);
    recordingErrors += events.length;
    // Not the error itself: a database error quotes the row.
    // eslint-disable-next-line no-console -- no request logger reaches here
    console.error("Webhook events were not recorded", {
      type,
      keys: events.slice(0, 20).map((event) => event.dedupeKey),
      count: events.length,
      code: (error as { code?: string }).code,
      message: (error as Error).message,
    });
  }
}

/** A paid order; not money that is sent back because nothing was sold. */
export async function recordPaymentCompleted(
  transaction: DatabaseExecutor,
  payment: {
    id: string;
    amount: number;
    currency: string;
    gateway_provider: string;
  },
  order: { id: string; order_number: string; user_id: string },
  items: readonly { item_type: string; title_snapshot: string }[],
): Promise<void> {
  await recordWebhookEvents(transaction, "payment.completed", [
    {
      dedupeKey: `payment.completed:${payment.id}`,
      userId: order.user_id,
      facts: {
        order: { id: order.id, number: order.order_number },
        payment: {
          id: payment.id,
          amount: payment.amount,
          currency: payment.currency,
          provider: payment.gateway_provider,
          items: items.map((item) => ({
            type: item.item_type,
            title: item.title_snapshot,
          })),
        },
      },
    },
  ]);
}
