/** What the 96-webhooks-* files share. */
import crypto from "node:crypto";
import {
  createServer,
  type IncomingHttpHeaders,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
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

export interface ReceivedMessage {
  headers: IncomingHttpHeaders;
  body: string;
  at: number;
}

/** A receiver on this machine that keeps what it is sent. */
export async function startReceiver(
  answer: (message: ReceivedMessage, response: ServerResponse) => void = (
    _,
    response,
  ) => response.end("ok"),
) {
  const received: ReceivedMessage[] = [];
  const receiver = {
    received,
    answer,
    url: "",
    ids: () => received.map((message) => message.headers["webhook-id"]),
    async close() {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
  const server = createServer((request, response) => {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => (body += chunk));
    request.on("end", () => {
      const message = { headers: request.headers, body, at: Date.now() };
      received.push(message);
      receiver.answer(message, response);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  // A failed test that never closes it must not keep the process alive.
  server.unref();
  receiver.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`;
  return receiver;
}

/** Notes `count` made-up sign-ups for a webhook; returns their ids. */
export async function noteSignUps(
  database: FlowDatabase,
  endpointIds: string[],
  count = 1,
): Promise<string[]> {
  const rows = await database
    .insertInto("outgoing_webhook_events")
    .values(
      Array.from({ length: count }, () => ({
        event_type: "user.registered",
        dedupe_key: crypto.randomUUID(),
        endpoint_ids: endpointIds,
        user_id: crypto.randomUUID(),
        facts: { source: "self_signup" },
      })),
    )
    .returning("id")
    .execute();
  return rows.map((row) => row.id);
}

/** Moves everything the queue has planned `seconds` nearer. */
export async function passTime(
  database: FlowDatabase,
  seconds: number,
): Promise<void> {
  const by = sql`make_interval(secs => ${seconds})`;
  await sql`
    update outgoing_webhook_deliveries
    set next_try_at = next_try_at - ${by}, lease_until = lease_until - ${by},
      last_tried_at = last_tried_at - ${by}
  `.execute(database);
  await sql`
    update outgoing_webhook_endpoints
    set resting_until = resting_until - ${by},
      failing_since = failing_since - ${by},
      rate_window_started_at = rate_window_started_at - ${by},
      last_success_at = last_success_at - ${by}
  `.execute(database);
}

export async function until(
  check: () => boolean | Promise<boolean>,
  what: string,
  withinMs = 20_000,
): Promise<void> {
  const deadline = Date.now() + withinMs;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`Waited in vain until ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}
