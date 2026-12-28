/** What the 96-webhooks-* files share. */
import crypto from "node:crypto";
import type { WebhookEventType } from "@veolms/contracts";
import { WEBHOOK_EVENT_TYPES } from "@veolms/contracts";
import { sql } from "kysely";

import type { FlowApp } from "./flow-app.ts";

type FlowDatabase = FlowApp["database"];

/** Starts a file with no webhooks and no messages, whatever ran before it. */
export async function clearWebhooks(database: FlowDatabase): Promise<void> {
  await database.deleteFrom("outgoing_webhook_endpoints").execute();
  await database.deleteFrom("outgoing_webhook_events").execute();
}

export async function addEndpoint(
  database: FlowDatabase,
  values: {
    eventTypes?: readonly WebhookEventType[];
    state?: "on" | "off" | "held";
    address?: string;
    sendContactDetails?: boolean;
    secret?: string;
  } = {},
): Promise<string> {
  const { encryptSecret } = await import("../../../src/lib/secret-crypto.ts");
  const { createWebhookSecret } =
    await import("../../../src/modules/outgoing-webhooks/webhook-signature.ts");
  const address = values.address ?? "http://127.0.0.1:9/hook";
  const { id } = await database
    .insertInto("outgoing_webhook_endpoints")
    .values({
      id: crypto.randomUUID(),
      name: "Flow receiver",
      address_encrypted: encryptSecret(address),
      host: new URL(address).hostname,
      event_types: [...(values.eventTypes ?? WEBHOOK_EVENT_TYPES)],
      state: values.state ?? "on",
      send_contact_details: values.sendContactDetails ?? true,
      secret_encrypted: encryptSecret(values.secret ?? createWebhookSecret()),
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  return id;
}

/** The recorded events of one type about one person, oldest first. */
export async function recordedEvents<Facts = Record<string, unknown>>(
  database: FlowDatabase,
  type: WebhookEventType,
  userId: string,
) {
  const rows = await database
    .selectFrom("outgoing_webhook_events")
    .selectAll()
    .where("event_type", "=", type)
    .where("user_id", "=", userId)
    .orderBy("occurred_at")
    .execute();
  return rows.map((row) => ({ ...row, facts: row.facts as Facts }));
}

/** Makes saving an event fail while `work` runs. */
export async function whileRecordingFails(
  database: FlowDatabase,
  work: () => Promise<void>,
): Promise<void> {
  await sql`
    create or replace function flow_refuse_webhook_event() returns trigger
    language plpgsql as $$ begin raise exception 'flow: not today'; end $$
  `.execute(database);
  await sql`
    create or replace trigger flow_refuse before insert
      on outgoing_webhook_events
      for each statement execute function flow_refuse_webhook_event()
  `.execute(database);
  try {
    await work();
  } finally {
    await sql`drop trigger flow_refuse on outgoing_webhook_events`.execute(
      database,
    );
  }
}
