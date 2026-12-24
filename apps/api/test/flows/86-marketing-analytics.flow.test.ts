/**
 * Email and WhatsApp side by side: the same numbers as each channel's own
 * page, split by the viewer's days, and the campaigns people tapped most
 * with what they bought.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

import type { MarketingAnalytics, MarketingOverview } from "@veolms/contracts";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
  type FlowResponse,
} from "./setup/flow-app.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);
const buyer = await signedUpLearner(flow, "analytics_buyer");
const other = await signedUpLearner(flow, "analytics_other");
const run = randomUUID().slice(0, 8);

function ok<T>(response: FlowResponse<T>): T {
  assert.equal(response.status, 200, JSON.stringify(response.body.error));
  return response.body.data as T;
}

const DAY = 24 * 60 * 60 * 1000;
const ago = (days: number) => new Date(Date.now() - days * DAY);
const dayIn = (at: Date, timeZone: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone }).format(at);
const read = async (query: string) =>
  ok<MarketingAnalytics>(await admin.get(`/v1/marketing/analytics?${query}`));

const emailId = randomUUID();
const automationId = randomUUID();
const campaignId = randomUUID();
const templateId = randomUUID();
await flow.database
  .insertInto("marketing_emails")
  .values(
    [
      { id: emailId, name: `Email ${run}`, kind: "broadcast" },
      { id: automationId, name: `Old ${run}`, kind: "broadcast" },
    ].map(
      (row) =>
        ({ ...row, status: "sent", subject: "Hi", blocks: "[]" }) as never,
    ),
  )
  .execute();
await flow.database
  .insertInto("whatsapp_templates")
  .values({
    id: templateId,
    name: `analytics_${run}`,
    language: "en",
    category: "marketing",
    kind: "standard",
    status: "approved",
    draft: "{}",
  } as never)
  .execute();
await flow.database
  .insertInto("whatsapp_campaigns")
  .values({
    id: campaignId,
    name: `WhatsApp ${run}`,
    template_id: templateId,
    status: "sent",
    variables: "{}",
    audience: "{}",
  } as never)
  .execute();

const yesterday = ago(1);
await flow.database
  .insertInto("marketing_email_recipients")
  .values(
    [
      // Tapped an hour after, bought the day it was sent.
      { user: buyer, email_id: emailId, sent_at: yesterday, clicked: true },
      { user: other, email_id: emailId, sent_at: yesterday, opened: true },
      // Out of a 30-day look.
      { user: buyer, email_id: automationId, sent_at: ago(40), clicked: true },
    ].map(({ user, clicked, opened, ...row }) => ({
      ...row,
      id: randomUUID(),
      user_id: user.userId,
      email: user.learner.email.toLowerCase(),
      status: "sent" as const,
      opened_at: opened ? row.sent_at : null,
      clicked_at: clicked ? new Date(row.sent_at.getTime() + 60_000) : null,
    })),
  )
  .execute();
await flow.database
  .insertInto("whatsapp_campaign_recipients")
  .values(
    [
      { user: buyer, status: "read", clicked_at: yesterday },
      { user: other, status: "failed", clicked_at: null },
    ].map(({ user, ...row }, index) => ({
      ...row,
      id: randomUUID(),
      campaign_id: campaignId,
      user_id: user.userId,
      phone_no: `+9190000${String(process.pid % 10_000).padStart(4, "0")}${index}`,
      sent_at: row.status === "read" ? yesterday : null,
      due_at: yesterday,
    })) as never,
  )
  .execute();
const orderId = randomUUID();
await flow.database
  .insertInto("orders")
  .values({
    id: orderId,
    order_number: `AN-${orderId.slice(0, 8)}`,
    user_id: buyer.userId,
    status: "paid",
    currency: "INR",
    subtotal_amount: 70000,
    total_amount: 70000,
    expires_at: new Date(),
    paid_at: new Date(),
  } as never)
  .execute();

await test("both channels say what their own pages say", async () => {
  const found = await read("days=30");
  assert.deepEqual(
    found.email,
    ok<MarketingOverview>(await admin.get("/v1/marketing/overview?days=30")),
  );
  assert.deepEqual(
    found.whatsapp,
    ok<MarketingOverview>(
      await admin.get("/v1/marketing/whatsapp/overview?days=30"),
    ),
  );
  for (const channel of ["email", "whatsapp"] as const) {
    for (const key of ["sent", "opened", "clicked"] as const) {
      assert.equal(
        found.days.reduce((sum, day) => sum + day[channel][key], 0),
        found[channel][key],
        `${channel} ${key}`,
      );
    }
  }
});

await test("days are the viewer's, with none left out", async () => {
  for (const timeZone of ["Asia/Kolkata", "America/Los_Angeles"]) {
    const { days } = await read(`days=7&timeZone=${timeZone}`);
    assert.equal(days.length, 8);
    assert.equal(days.at(-1)!.day, dayIn(new Date(), timeZone));
    assert.equal(days[0]!.day, dayIn(ago(7), timeZone));
    const sent = days.find(({ day }) => day === dayIn(yesterday, timeZone))!;
    assert.deepEqual(sent.email, { sent: 2, opened: 2, clicked: 1 });
    assert.deepEqual(sent.whatsapp, { sent: 1, opened: 1, clicked: 1 });
  }
  // Names browsers use that the database may not know: India's old one, and
  // one it never knows.
  const india = await read("days=7&timeZone=Asia/Calcutta");
  assert.deepEqual(india, await read("days=7&timeZone=Asia/Kolkata"));
  assert.equal((await read("days=7&timeZone=CTT")).days.length, 8);
  for (const timeZone of ["Mars/Base", "%2B05:30", "UTC'"]) {
    const { status } = await admin.get(
      `/v1/marketing/analytics?timeZone=${timeZone}`,
    );
    assert.equal(status, 400, timeZone);
  }
});

await test("the best campaigns come with what people bought", async () => {
  const { best } = await read("days=30");
  const email = best.find(({ id }) => id === emailId)!;
  const whatsapp = best.find(({ id }) => id === campaignId)!;
  const sales = { orders: 1, amount: 70000, currency: "INR" };
  assert.deepEqual(
    [email.channel, email.sent, email.opened, email.clicked, email.sales],
    ["email", 2, 2, 1, sales],
  );
  assert.deepEqual(
    [whatsapp.channel, whatsapp.sent, whatsapp.clicked, whatsapp.sales],
    ["whatsapp", 1, 1, sales],
  );
  assert.ok(!best.some(({ id }) => id === automationId));
  // The tap 40 days ago is too old for the order.
  const old = (await read("days=90")).best.find(
    ({ id }) => id === automationId,
  )!;
  assert.deepEqual([old.clicked, old.sales.orders], [1, 0]);
});

await test("only staff with marketing.manage see it", async () => {
  const { status } = await buyer.client.get("/v1/marketing/analytics");
  assert.equal(status, 403);
});

await flow.close();
