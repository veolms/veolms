/**
 * Helpers shared by the checkout reminder flows (files 30 and 31): abandon a
 * checkout, pay it, switch Finish your checkout on, and run the sender.
 */
import assert from "node:assert/strict";

import type { FastifyBaseLogger } from "fastify";
import { sql } from "kysely";

import type { FlowApp, FlowClient, FlowResponse } from "./flow-app.ts";
import type { FlowCourse } from "./flow-courses.ts";

const { config } = await import("../../../src/config.ts");
const { createMarketingSender } =
  await import("../../../src/modules/marketing/marketing-sender.ts");

export const HOUR = 3_600_000;

export function ok<T>(response: FlowResponse<T>, status = 200): T {
  assert.equal(
    response.status,
    status,
    `answered ${response.status}: ${JSON.stringify(response.body.error)}`,
  );
  return response.body.data as T;
}

export const silentLogger = {
  level: "silent",
  fatal() {},
  error() {},
  warn() {},
  info() {},
  debug() {},
  trace() {},
  silent() {},
  child() {
    return silentLogger;
  },
} as unknown as FastifyBaseLogger;

export interface QueuedRow {
  step: number;
  email_id: string;
  due_at: Date;
  course_id: string | null;
}

/** The helpers, bound to one flow app and its signed-in admin. */
export function checkoutReminderHelpers(flow: FlowApp, admin: FlowClient) {
  /** A fresh sender: its five-minute automation throttle starts open. */
  function sender() {
    return createMarketingSender({
      database: flow.database,
      email: flow.email,
      logger: silentLogger,
      config,
    });
  }

  /** One send cycle after another until nothing is due. */
  async function sendAll(): Promise<void> {
    const run = sender();
    await run.prepare();
    for (let cycle = 0; cycle < 20; cycle += 1) {
      const result = await run.send({
        budget: 50,
        isPaused: () => false,
        pause: () => {},
      });
      if (result.sent + result.retried + result.failed + result.skipped === 0)
        return;
    }
  }

  /**
   * "Buy now" and walk away: the order is backdated and lapses (checkout
   * reuses an open order, so it would not make a second one); `open` keeps
   * it pending. Its id is returned.
   */
  async function abandonCheckout(
    client: FlowClient,
    course: FlowCourse | FlowCourse[],
    {
      createdHoursAgo,
      createdAt,
      open,
    }: { createdHoursAgo?: number; createdAt?: Date; open?: boolean },
  ): Promise<string> {
    const courses = Array.isArray(course) ? course : [course];
    const response = await client.post<{ order: { id: string } }>(
      "/v1/checkout/orders",
      {
        items: courses.map((one) => ({
          itemType: "course",
          courseId: one.id,
        })),
      },
    );
    const id = ok(response).order.id;
    const at =
      createdAt ?? new Date(Date.now() - (createdHoursAgo ?? 0) * HOUR);
    await sql`
      update orders set created_at = ${at}, status = ${open ? "pending" : "expired"}
      where id = ${id}::uuid
    `.execute(flow.database);
    // The gateway window opened then too, not just now (a window opened a
    // moment ago would hold back the next checkout of the same course).
    await sql`
      update payment_attempts set created_at = ${at}
      where payment_id in (select id from payments where order_id = ${id}::uuid)
    `.execute(flow.database);
    return id;
  }

  /** Pays an order through the fake gateway, as the buying flow does. */
  async function payOrder(client: FlowClient, orderId: string): Promise<void> {
    const row = await sql<{ gateway_order_id: string }>`
      select gateway_order_id from payments where order_id = ${orderId}::uuid
      order by created_at desc limit 1
    `.execute(flow.database);
    const gatewayOrderId = row.rows[0]!.gateway_order_id;
    const paid = flow.gateway.pay(gatewayOrderId);
    ok(
      await client.post("/v1/payments/verify", {
        orderId,
        gatewayOrderId,
        ...paid,
      }),
    );
  }

  /** Opens, sets and switches on Finish your checkout, as if on for ten days. */
  async function activateCheckoutReminders(
    settings: Record<string, unknown> = {},
  ): Promise<string> {
    const email = ok<{ id: string }>(
      await admin.post("/v1/marketing/automations/checkout_reminder/email"),
    );
    ok(
      await admin.patch(`/v1/marketing/emails/${email.id}`, {
        settings: { wait: 1, courseId: null, ...settings },
      }),
    );
    ok(
      await admin.post("/v1/marketing/automations/checkout_reminder/active", {
        active: true,
      }),
    );
    await sql`
      update marketing_emails
      set enabled_at = now() - interval '10 days'
      where automation_key = 'checkout_reminder' and deleted_at is null
    `.execute(flow.database);
    return email.id;
  }

  async function queuedFor(orderId: string): Promise<QueuedRow[]> {
    return (
      await sql<QueuedRow>`
        select step, email_id, due_at, course_id from marketing_email_recipients
        where order_id = ${orderId}::uuid order by step
      `.execute(flow.database)
    ).rows;
  }

  return {
    sender,
    sendAll,
    abandonCheckout,
    payOrder,
    activateCheckoutReminders,
    queuedFor,
  };
}
