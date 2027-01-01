/**
 * WhatsApp offers: a template saved, submitted to Meta and approved by
 * webhook; a campaign to learners, only those who agreed; delivery reports;
 * the daily limit kept for sign-in codes; no message sent twice. Meta is a
 * Graph server of our own on this machine: nothing leaves it.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";

import { sql } from "kysely";

import "./setup/flow-env.ts";

import type {
  MarketingAudiencePreviewResponse,
  MarketingLeadsResponse,
  MarketingOverview,
  WhatsAppAudienceCountResponse,
  WhatsAppCampaign,
  WhatsAppCampaignReportResponse,
  WhatsAppMarketingStatusResponse,
  WhatsAppMediaPresignResponse,
  WhatsAppRecipientListResponse,
  WhatsAppTemplateDetail,
  WhatsAppTemplateDraft,
  WhatsAppTemplateListResponse,
} from "@veolms/contracts";

/** What our Meta was asked, and how it answers the next sends. */
const graph = {
  calls: [] as { method: string; path: string; body: unknown }[],
  sends: [] as {
    to: string;
    id: string;
    reference?: string | undefined;
    template: {
      name: string;
      components?: { type: string; parameters?: { text?: string }[] }[];
    };
  }[],
  /** Meta's error code for every send while set. */
  sendError: null as number | null,
  /** Meta's words for refusing a new template while set. */
  createRefused: null as string | null,
  /** Meta answers a delete with an error while set. */
  deleteRefused: false,
  listed: [] as Record<string, unknown>[],
};
let ids = 1000;

async function readBody(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

const server = createServer((request, response) => {
  void (async () => {
    const url = new URL(request.url ?? "/", "http://graph");
    const path = url.pathname.replace(/^\/v\d+\.\d+\//u, "");
    const method = request.method ?? "GET";
    const raw = await readBody(request);
    const body: unknown = String(request.headers["content-type"]).includes(
      "json",
    )
      ? JSON.parse(raw.toString("utf8"))
      : raw;
    graph.calls.push({ method, path, body });
    const answer = (value: unknown, status = 200) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(value));
    };
    ids += 1;
    if (path === "flow/messages") {
      if (graph.sendError) {
        return answer(
          { error: { code: graph.sendError, message: "Refused" } },
          400,
        );
      }
      const message = body as {
        to: string;
        template: (typeof graph.sends)[number]["template"];
        biz_opaque_callback_data?: string;
      };
      const id = `wamid.wa.${process.pid}.${ids}`;
      graph.sends.push({
        to: `+${message.to}`,
        id,
        template: message.template,
        reference: message.biz_opaque_callback_data,
      });
      return answer({ messages: [{ id }] });
    }
    if (path === "flow") {
      return answer({
        display_phone_number: "+91 90000 00000",
        verified_name: "Flow Academy",
        quality_rating: "GREEN",
        whatsapp_business_manager_messaging_limit: "TIER_250",
      });
    }
    if (path === "app") return answer({ id: "app1" });
    if (path === "app1/uploads") return answer({ id: "upload:abc" });
    if (path === "upload:abc") return answer({ h: "handle-1" });
    if (path === "waba/message_templates") {
      if (method === "POST" && graph.createRefused) {
        const error = { code: 100, error_user_msg: graph.createRefused };
        return answer({ error }, 400);
      }
      if (method === "POST") {
        return answer({ id: String(ids), status: "PENDING" });
      }
      if (method === "DELETE") {
        return graph.deleteRefused
          ? answer({ error: { code: 100, message: "Not found" } }, 400)
          : answer({ success: true });
      }
      // Two pages, so the list is followed to its end.
      const second = url.searchParams.get("after") === "p2";
      return answer(
        second
          ? { data: graph.listed.slice(1) }
          : {
              data: graph.listed.slice(0, 1),
              paging: { cursors: { after: "p2" }, next: "ignored" },
            },
      );
    }
    return answer({ success: true });
  })();
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const graphUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

Object.assign(process.env, {
  WHATSAPP_GRAPH_BASE_URL: graphUrl,
  WHATSAPP_PHONE_NUMBER_ID: "flow",
  WHATSAPP_BUSINESS_ACCOUNT_ID: "waba",
  WHATSAPP_ACCESS_TOKEN: "flow-token",
  WHATSAPP_MARKETING_ENABLED: "true",
  // Of Meta's 250 a day, offers may use 40.
  WHATSAPP_CODES_RESERVE: "210",
});

const { signedInAdmin, signedUpLearner, startFlowApp } =
  await import("./setup/flow-app.ts");
const { createCourse } = await import("./setup/flow-courses.ts");
const { createWhatsAppClient, signWhatsAppBody } =
  await import("@veolms/services");
const { config } = await import("../../src/config.ts");
const { createWhatsAppCampaignSender, createWhatsAppMarketingContext } =
  await import("../../src/modules/whatsapp-marketing/index.ts");

const flow = await startFlowApp();
flow.services.whatsapp = createWhatsAppClient({
  logger: flow.app.log,
  settings: {
    phoneNumberId: "flow",
    accessToken: "flow-token",
    graphVersion: config.WHATSAPP_GRAPH_VERSION,
    graphBaseUrl: graphUrl,
  },
});
const sender = createWhatsAppCampaignSender(
  createWhatsAppMarketingContext({
    database: flow.database,
    services: flow.services,
    logger: flow.app.log,
  }),
);
const admin = await signedInAdmin(flow);
// Codes the tests before this one sent count towards the 40 above.
await flow.database.deleteFrom("whatsapp_messages").execute();

const BASE = "/v1/marketing/whatsapp";

/** An Indian number no other test uses. */
const indianNumber = () =>
  `+918${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`;

async function eventually(check: () => Promise<boolean>) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.fail("the webhook delivery was not processed in time");
}

/** A delivery from Meta, signed; waits until it is processed. */
async function webhook(field: string, value: object, entry = "waba") {
  const body = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [{ id: entry, changes: [{ field, value }] }],
  });
  const answered = await flow
    .visitor()
    .request("POST", "/v1/webhooks/whatsapp", body, {
      "x-hub-signature-256": signWhatsAppBody(
        body,
        "flow_test_whatsapp_app_secret",
      ),
    });
  assert.equal(answered.status, 200, JSON.stringify(answered.body));
  await eventually(async () => {
    const waiting = await flow.database
      .selectFrom("whatsapp_webhook_events")
      .select("id")
      .where("processed_at", "is", null)
      .execute();
    return waiting.length === 0;
  });
}

const metadata = { phone_number_id: "flow" };
const now = () => String(Math.floor(Date.now() / 1000));

const statusOf = (id: string, status: string) =>
  webhook("messages", {
    metadata,
    statuses: [{ id, status, timestamp: now() }],
  });

/** A learner with a verified number, who has agreed unless told otherwise. */
async function learner(options: { agreed?: boolean } = {}) {
  const made = await signedUpLearner(flow, "wa_offer");
  const phoneNo = indianNumber();
  await flow.database
    .updateTable("users")
    .set({ phone_no: phoneNo, phone_verified_at: new Date() })
    .where("id", "=", made.userId)
    .execute();
  if (options.agreed !== false) {
    const agreed = await made.client.put("/v1/notifications/whatsapp-offers", {
      agreed: true,
    });
    assert.equal(agreed.status, 200, JSON.stringify(agreed.body));
  }
  return { ...made, phoneNo };
}

/** Earlier tests' learners stop counting. */
const forgetConsent = () =>
  flow.database.deleteFrom("whatsapp_contacts").execute();

const draft = (
  name: string,
  extra: Partial<WhatsAppTemplateDraft> = {},
): Record<string, unknown> => ({
  name,
  language: "en",
  category: "marketing",
  parameterFormat: "named",
  body: "Hi {{first_name}}, a new course is open for you today.",
  samples: { "body.first_name": "Asha" },
  buttons: [{ type: "quick_reply", text: "Stop promotions", optOut: true }],
  ...extra,
});

/** Saves, submits and has Meta approve a template. */
async function approvedTemplate(
  name: string,
  extra: Partial<WhatsAppTemplateDraft> = {},
): Promise<string> {
  const saved = await admin.post<WhatsAppTemplateDetail>(
    `${BASE}/templates`,
    draft(name, extra),
  );
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const id = saved.body.data!.id;
  const submitted = await admin.post<WhatsAppTemplateDetail>(
    `${BASE}/templates/${id}/submit`,
    draft(name, extra),
  );
  assert.equal(submitted.status, 200, JSON.stringify(submitted.body));
  assert.equal(submitted.body.data!.status, "pending");
  await webhook("message_template_status_update", {
    event: "APPROVED",
    message_template_id: Number(submitted.body.data!.metaTemplateId),
    message_template_name: name,
    message_template_language: "en",
    reason: "NONE",
  });
  const approved = await admin.get<WhatsAppTemplateDetail>(
    `${BASE}/templates/${id}`,
  );
  assert.equal(approved.body.data!.status, "approved");
  return id;
}

async function campaign(templateId: string): Promise<WhatsAppCampaign> {
  const made = await admin.post<WhatsAppCampaign>(`${BASE}/campaigns`, {
    name: "Launch",
    templateId,
    variables: {
      values: {
        "body.first_name": { source: "first_name", fallback: "there" },
      },
    },
  });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  return made.body.data!;
}

const read = async (id: string) =>
  (await admin.get<WhatsAppCampaign>(`${BASE}/campaigns/${id}`)).body.data!;

const action = (id: string, name: string, body: object = {}) =>
  admin.post<WhatsAppCampaign>(`${BASE}/campaigns/${id}/${name}`, body);

await test("only staff with marketing.manage reach the WhatsApp screens", async () => {
  const { client } = await signedUpLearner(flow, "wa_noperm");
  assert.equal((await client.get(`${BASE}/status`)).status, 403);
  assert.equal((await client.get(`${BASE}/templates`)).status, 403);
  assert.equal(
    (await client.post(`${BASE}/campaigns`, {})).status === 200,
    false,
  );
  assert.equal((await flow.visitor().get(`${BASE}/status`)).status, 401);
});

await test("a template is approved by webhook, sent to those who agreed, and reported", async () => {
  await forgetConsent();
  const templateId = await approvedTemplate("launch_news");
  const created = graph.calls.find(
    (call) => call.method === "POST" && call.path === "waba/message_templates",
  )!.body as { category: string; parameter_format: string };
  assert.equal(created.category, "MARKETING");
  assert.equal(created.parameter_format, "NAMED");

  const agreed = await learner();
  await learner({ agreed: false });
  const stopped = await learner();
  await webhook("user_preferences", {
    metadata,
    user_preferences: [
      {
        wa_id: stopped.phoneNo.slice(1),
        category: "marketing_messages",
        value: "stop",
        timestamp: Math.floor(Date.now() / 1000) + 1,
      },
    ],
  });
  assert.deepEqual(
    (await stopped.client.get("/v1/notifications/whatsapp-offers")).body.data,
    { agreed: false },
  );

  const count = await admin.post<WhatsAppAudienceCountResponse>(
    `${BASE}/audience/count`,
    { audience: { segment: { type: "new", days: 1 } } },
  );
  assert.equal(count.status, 200, JSON.stringify(count.body));
  assert.equal(count.body.data!.canGetIt, 1);
  assert.equal(count.body.data!.leftOut.stopped, 1);
  assert.ok(count.body.data!.leftOut.notAgreed >= 1);

  // A test goes to the staff member's own verified number only.
  const { id } = await campaign(templateId);
  assert.equal((await action(id, "test")).status, 409);
  const staffPhone = indianNumber();
  await flow.database
    .updateTable("users")
    .set({ phone_no: staffPhone, phone_verified_at: new Date() })
    .where("id", "=", (await admin.whoAmI())!)
    .execute();
  const tried = await action(id, "test");
  assert.equal(tried.status, 200, JSON.stringify(tried.body));
  assert.deepEqual(
    graph.sends.map((send) => send.to),
    [staffPhone],
  );

  graph.sends.length = 0;
  const started = await action(id, "send");
  assert.equal(started.status, 200, JSON.stringify(started.body));
  assert.equal(started.body.data!.counts.total, 1);
  assert.equal(await sender.runOnce(), 1);
  assert.deepEqual(
    graph.sends.map((send) => send.to),
    [agreed.phoneNo],
  );
  assert.equal((await read(id)).status, "sent");

  const wamid = graph.sends[0]!.id;
  await statusOf(wamid, "delivered");
  await statusOf(wamid, "read");
  // A late "sent" does not move it back.
  await statusOf(wamid, "sent");
  await webhook("messages", {
    metadata,
    messages: [
      {
        from: agreed.phoneNo.slice(1),
        id: `wamid.reply.${process.pid}`,
        timestamp: now(),
        type: "button",
        button: {
          text: "Stop promotions",
          payload: "veolms:stop_promotions",
        },
      },
    ],
  });
  const report = await admin.get<WhatsAppCampaignReportResponse>(
    `${BASE}/campaigns/${id}/report`,
  );
  const { counts } = report.body.data!.campaign;
  assert.deepEqual(
    [counts.sent, counts.delivered, counts.read, counts.replied],
    [1, 1, 1, 1],
  );
  assert.equal(counts.stopped, 1);
  assert.deepEqual(
    (await agreed.client.get("/v1/notifications/whatsapp-offers")).body.data,
    { agreed: false },
  );
  const logged = await flow.database
    .selectFrom("whatsapp_messages")
    .select(["kind", "status"])
    .where("wa_message_id", "=", wamid)
    .executeTakeFirstOrThrow();
  assert.deepEqual(logged, { kind: "marketing", status: "read" });
});

await test("a send cut off by a crash is never sent again", async () => {
  await forgetConsent();
  const templateId = await approvedTemplate("crash_news");
  const person = await learner();
  const { id } = await campaign(templateId);
  assert.equal((await action(id, "send")).status, 200);
  // As left by a server that stopped during the call.
  await flow.database
    .updateTable("whatsapp_campaign_recipients")
    .set({ status: "sending", locked_until: new Date(Date.now() - 1000) })
    .where("campaign_id", "=", id)
    .execute();
  graph.sends.length = 0;
  await sender.runOnce();
  await sender.runOnce();
  assert.ok(!graph.sends.some((send) => send.to === person.phoneNo));
  const after = await read(id);
  assert.equal(after.status, "sent");
  assert.equal(after.counts.failed, 1);
  const report = await admin.get<WhatsAppCampaignReportResponse>(
    `${BASE}/campaigns/${id}/report`,
  );
  assert.equal(
    report.body.data!.problems[0]!.reason,
    "We can't tell if this went out",
  );
});

await test("Meta's report settles a send whose outcome was unknown", async () => {
  await forgetConsent();
  const templateId = await approvedTemplate("unknown_news");
  const [first, second] = [await learner(), await learner()];
  const { id } = await campaign(templateId);
  assert.equal((await action(id, "send")).status, 200);
  assert.equal(await sender.runOnce(), 2);
  assert.equal(
    graph.sends.at(-1)!.reference?.length,
    36,
    "our recipient goes along",
  );
  // As left by a server that stopped before it could note either send.
  await flow.database
    .updateTable("whatsapp_campaign_recipients")
    .set({
      status: "sending",
      wa_message_id: null,
      sent_at: null,
      locked_until: new Date(Date.now() - 1000),
    })
    .where("campaign_id", "=", id)
    .execute();
  await sender.runOnce();
  assert.equal((await read(id)).counts.failed, 2);

  const sentTo = (phoneNo: string) =>
    graph.sends.findLast((send) => send.to === phoneNo)!;
  await webhook("messages", {
    metadata,
    statuses: [
      { status: "read", at: 30, to: first!.phoneNo },
      { status: "delivered", at: 20, to: first!.phoneNo },
      { status: "sent", at: 10, to: first!.phoneNo },
      { status: "sent", at: 10, to: second!.phoneNo },
    ].map(({ status, at, to }) => ({
      id: sentTo(to).id,
      status,
      timestamp: String(Number(now()) + at),
      biz_opaque_callback_data: sentTo(to).reference,
    })),
  });
  const { counts } = await read(id);
  assert.deepEqual(
    [counts.failed, counts.sent, counts.delivered, counts.read],
    [0, 2, 1, 1],
  );
  // A late, lesser report changes nothing.
  await statusOf(sentTo(first!.phoneNo).id, "failed");
  assert.equal((await read(id)).counts.failed, 0);
});

await test("a crowd is sent in groups, and a flood of deliveries is counted once each", async () => {
  await forgetConsent();
  const templateId = await approvedTemplate("crowd_news");
  const people = 28;
  const phones = Array.from({ length: people }, indianNumber);
  const users = await flow.database
    .insertInto("users")
    .values(
      phones.map((phoneNo, index) => ({
        id: randomUUID(),
        username: `crowd-${process.pid}-${index}`,
        display_name: `Crowd ${index}`,
        email: `crowd-${process.pid}-${index}@flow.test`,
        phone_no: phoneNo,
        phone_verified_at: new Date(),
      })),
    )
    .returning("id")
    .execute();
  await sql`
    insert into user_roles (user_id, role_id)
    select u.id, r.id from users u cross join roles r
    where r.name = 'student' and u.phone_no = any(${sql.val(phones)}::text[])
  `.execute(flow.database);
  await flow.database
    .insertInto("whatsapp_contacts")
    .values(
      phones.map((phoneNo, index) => ({
        phone_no: phoneNo,
        user_id: users[index]!.id,
        marketing_opted_in_at: new Date(),
      })),
    )
    .execute();
  const { id } = await campaign(templateId);
  assert.equal((await action(id, "send")).status, 200);
  graph.sends.length = 0;
  assert.equal(await sender.runOnce(), people);
  assert.equal(new Set(graph.sends.map((send) => send.to)).size, people);

  // Every status in a delivery of its own, twice, all at the same moment.
  const body = (send: { id: string }, status: string) =>
    JSON.stringify({
      object: "whatsapp_business_account",
      entry: [
        {
          id: "waba",
          changes: [
            {
              field: "messages",
              value: {
                metadata,
                statuses: [{ id: send.id, status, timestamp: now() }],
              },
            },
          ],
        },
      ],
    });
  const answers = await Promise.all(
    graph.sends.flatMap((send) =>
      ["delivered", "sent", "read", "delivered"].map((status) => {
        const text = body(send, status);
        return flow.visitor().request("POST", "/v1/webhooks/whatsapp", text, {
          "x-hub-signature-256": signWhatsAppBody(
            text,
            "flow_test_whatsapp_app_secret",
          ),
        });
      }),
    ),
  );
  assert.ok(answers.every((answer) => answer.status === 200));
  await eventually(async () => {
    const { counts } = await read(id);
    return counts.read === people && counts.delivered === people;
  });
  const logged = await flow.database
    .selectFrom("whatsapp_messages")
    .select((eb) => eb.fn.countAll<string>().as("count"))
    .where("phone_no", "in", phones)
    .where("status", "=", "read")
    .executeTakeFirstOrThrow();
  assert.equal(Number(logged.count), people);
});

await test("a payment problem pauses the campaign and burns nobody", async () => {
  await forgetConsent();
  const templateId = await approvedTemplate("payment_news");
  await learner();
  await learner();
  const { id } = await campaign(templateId);
  await action(id, "send");
  graph.sendError = 131042;
  await sender.runOnce();
  graph.sendError = null;
  const paused = await read(id);
  assert.equal(paused.status, "paused");
  assert.match(paused.pauseReason!, /payment/u);
  assert.equal(paused.counts.pending, 2);
  assert.equal(paused.counts.failed, 0);

  // A paused template pauses its campaigns too.
  assert.equal((await action(id, "resume")).status, 200);
  await webhook("message_template_status_update", {
    event: "PAUSED",
    message_template_name: "payment_news",
    message_template_language: "en",
  });
  assert.equal((await read(id)).status, "paused");
  assert.equal((await action(id, "cancel")).body.data!.counts.skipped, 2);
});

await test("campaigns stop at the daily limit, leaving the reserve for codes", async () => {
  await forgetConsent();
  const templateId = await approvedTemplate("limit_news");
  for (let index = 0; index < 3; index += 1) await learner();
  const status = async () =>
    (await admin.get<WhatsAppMarketingStatusResponse>(`${BASE}/status`)).body
      .data!;
  const before = await status();
  assert.equal(before.dailyLimit, 250);
  assert.equal(before.reservedForCodes, 210);
  assert.ok(before.leftNow! > 1);
  // Codes to other numbers use up all but one of what offers may take.
  await flow.database
    .insertInto("whatsapp_messages")
    .values(
      Array.from({ length: before.leftNow! - 1 }, () => ({
        direction: "outgoing" as const,
        phone_no: indianNumber(),
        kind: "otp" as const,
        status: "accepted" as const,
      })),
    )
    .execute();

  const { id } = await campaign(templateId);
  await action(id, "send");
  assert.equal(await sender.runOnce(), 1);
  assert.equal(await sender.runOnce(), 0);
  assert.equal((await status()).leftNow, 0);
  const waiting = await read(id);
  assert.equal(waiting.status, "sending");
  assert.equal(waiting.counts.pending, 2);
  assert.equal(waiting.counts.failed, 0);
  await action(id, "cancel");
  await flow.database.deleteFrom("whatsapp_messages").execute();
});

await test("with sending switched off nothing is sent, tested or scheduled", async () => {
  await forgetConsent();
  const templateId = await approvedTemplate("off_news");
  await learner();
  const { id } = await campaign(templateId);
  const settings = config as { WHATSAPP_MARKETING_ENABLED: boolean };
  settings.WHATSAPP_MARKETING_ENABLED = false;
  try {
    graph.sends.length = 0;
    for (const [name, body] of [
      ["send", {}],
      ["test", {}],
      [
        "schedule",
        { scheduledAt: new Date(Date.now() + 3_600_000).toISOString() },
      ],
    ] as const) {
      const refused = await action(id, name, body);
      assert.equal(refused.status, 409, name);
      assert.equal(refused.body.error?.code, "WHATSAPP_MARKETING_OFF");
    }
    assert.equal(await sender.runOnce(), 0);
    assert.equal(graph.sends.length, 0);
  } finally {
    settings.WHATSAPP_MARKETING_ENABLED = true;
  }
});

await test("the sign-in code template is locked", async () => {
  const name = config.WHATSAPP_OTP_TEMPLATE_NAME;
  graph.listed = [
    {
      id: "900001",
      name,
      language: "en",
      status: "APPROVED",
      category: "AUTHENTICATION",
      components: [
        { type: "BODY", add_security_recommendation: true },
        {
          type: "BUTTONS",
          buttons: [{ type: "OTP", otp_type: "COPY_CODE", text: "Copy code" }],
        },
      ],
    },
    {
      id: "900002",
      name: "made_in_meta",
      language: "en",
      status: "APPROVED",
      category: "MARKETING",
      components: [
        { type: "BODY", text: "Our shop is open." },
        { type: "BUTTONS", buttons: [{ type: "CATALOG", text: "View" }] },
      ],
    },
  ];
  const synced = await admin.post(`${BASE}/templates/sync`);
  assert.equal(synced.status, 200, JSON.stringify(synced.body));
  const list = await admin.get<WhatsAppTemplateListResponse>(
    `${BASE}/templates?limit=100`,
  );
  const code = list.body.data!.templates.find((item) => item.name === name)!;
  assert.equal(code.locked, true);
  assert.equal(code.editable, false);
  const shop = list.body.data!.templates.find(
    (item) => item.name === "made_in_meta",
  )!;
  assert.equal(shop.editable, false);

  const url = `${BASE}/templates/${code.id}`;
  const other = await approvedTemplate("not_the_code");
  const refusals = [
    await admin.patch(url, draft("anything")),
    await admin.post(`${url}/submit`, draft(name)),
    await admin.delete(url),
    await admin.delete(`${url}?allLanguages=true`),
    await admin.post(`${url}/duplicate`, { language: "hi" }),
    await admin.post(`${BASE}/templates`, draft(name)),
    await admin.post(`${BASE}/templates/${other}/duplicate`, { name }),
  ];
  for (const refused of refusals) {
    assert.equal(refused.status, 409, JSON.stringify(refused.body));
  }
  assert.ok(!graph.calls.some((call) => call.method === "DELETE"));
});

await test("a name Meta still holds for a deleted template is refused plainly", async () => {
  const made = await admin.post<WhatsAppTemplateDetail>(
    `${BASE}/templates`,
    draft("held_name"),
  );
  const id = made.body.data!.id;
  graph.createRefused =
    "You can't change the category for this message template while the existing English content is being deleted. Try again in 4 weeks or use MARKETING as the category.";
  const refused = await admin.post(
    `${BASE}/templates/${id}/submit`,
    draft("held_name"),
  );
  graph.createRefused = null;
  assert.equal(refused.status, 409, JSON.stringify(refused.body));
  assert.equal(refused.body.error?.code, "WHATSAPP_TEMPLATE_NAME_HELD");

  // It stays a draft, and goes through under another name.
  const sent = await admin.post<WhatsAppTemplateDetail>(
    `${BASE}/templates/${id}/submit`,
    draft("held_name_v2"),
  );
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.equal(sent.body.data!.status, "pending");
});

await test("an image header is uploaded, checked and given to Meta; edits are limited", async () => {
  const presign = async () => {
    const answer = await admin.post<WhatsAppMediaPresignResponse>(
      `${BASE}/media/presign`,
      {
        kind: "image",
        contentType: "image/png",
        size: 12,
        fileName: "a.png",
      },
    );
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    return answer.body.data!;
  };
  const wrong = await presign();
  flow.storage.upload(wrong.uploadUrl, Buffer.from("not an image"));
  const refused = await admin.post(`${BASE}/media/${wrong.mediaId}/complete`);
  assert.equal(refused.status, 400, JSON.stringify(refused.body));

  const good = await presign();
  flow.storage.upload(
    good.uploadUrl,
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 0]),
  );
  const done = await admin.post<{ url: string }>(
    `${BASE}/media/${good.mediaId}/complete`,
  );
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.match(done.body.data!.url, /public\/marketing\/whatsapp\//u);

  const withImage = draft("with_image", {
    header: {
      type: "image",
      mediaId: good.mediaId,
      url: "https://elsewhere.example/x.png",
      contentType: "",
      fileName: "",
    },
  });
  const saved = await admin.post<WhatsAppTemplateDetail>(
    `${BASE}/templates`,
    withImage,
  );
  // The address is our own record of the upload, not what the request says.
  assert.equal(saved.body.data!.headerMediaUrl, done.body.data!.url);
  const url = `${BASE}/templates/${saved.body.data!.id}`;
  const submitted = await admin.post<WhatsAppTemplateDetail>(
    `${url}/submit`,
    withImage,
  );
  assert.equal(submitted.status, 200, JSON.stringify(submitted.body));
  assert.ok(
    graph.calls.some((call) => JSON.stringify(call.body).includes("handle-1")),
  );
  await webhook("message_template_status_update", {
    event: "APPROVED",
    message_template_name: "with_image",
    message_template_language: "en",
  });
  const first = await admin.post<WhatsAppTemplateDetail>(
    `${url}/submit`,
    withImage,
  );
  assert.equal(first.status, 200, JSON.stringify(first.body));
  await webhook("message_template_status_update", {
    event: "APPROVED",
    message_template_name: "with_image",
    message_template_language: "en",
  });
  const approved = await admin.get<WhatsAppTemplateDetail>(url);
  assert.deepEqual(approved.body.data!.editsLeft, { today: 0, month: 9 });
  const second = await admin.post(`${url}/submit`, withImage);
  assert.equal(second.status, 409, JSON.stringify(second.body));
  assert.equal(second.body.error?.code, "WHATSAPP_EDIT_LIMIT");

  const deleted = await admin.delete(url);
  assert.equal(deleted.status, 200, JSON.stringify(deleted.body));
  assert.equal((await admin.get(url)).status, 404);
});

await test("a campaign that lost its template is paused and the others still send", async () => {
  await forgetConsent();
  const goneId = await approvedTemplate("gone_news");
  const keptId = await approvedTemplate("kept_news");
  const person = await learner();
  const first = await campaign(goneId);
  const second = await campaign(keptId);
  assert.equal((await action(first.id, "send")).status, 200);
  assert.equal((await action(second.id, "send")).status, 200);

  // Meta still lists only the second template.
  const kept = await flow.database
    .selectFrom("whatsapp_templates")
    .select(["meta_template_id", "name", "components"])
    .where("id", "=", keptId)
    .executeTakeFirstOrThrow();
  graph.listed = [
    {
      id: kept.meta_template_id,
      name: kept.name,
      language: "en",
      status: "APPROVED",
      category: "MARKETING",
      parameter_format: "NAMED",
      components: kept.components,
    },
  ];
  const synced = await admin.post(`${BASE}/templates/sync`);
  assert.equal(synced.status, 200, JSON.stringify(synced.body));
  graph.sends.length = 0;
  assert.equal(await sender.runOnce(), 1);
  const paused = await read(first.id);
  assert.equal(paused.status, "paused");
  assert.match(paused.pauseReason!, /no longer available/u);
  assert.equal(paused.counts.pending, 1);
  assert.equal(paused.counts.failed, 0);
  assert.deepEqual(
    graph.sends.map((send) => send.to),
    [person.phoneNo],
  );
  assert.equal((await read(second.id)).status, "sent");

  // However the template went, the sender does the same by itself: for a
  // campaign already sending and for a scheduled one whose time has come.
  const lostId = await approvedTemplate("lost_news");
  const stillId = await approvedTemplate("still_news");
  const sending = await campaign(lostId);
  const scheduled = await campaign(lostId);
  const other = await campaign(stillId);
  assert.equal((await action(sending.id, "send")).status, 200);
  const later = new Date(Date.now() + 3_600_000);
  assert.equal(
    (
      await action(scheduled.id, "schedule", {
        scheduledAt: later.toISOString(),
      })
    ).status,
    200,
  );
  assert.equal((await action(other.id, "send")).status, 200);
  await flow.database
    .updateTable("whatsapp_templates")
    .set({ deleted_at: new Date() })
    .where("id", "=", lostId)
    .execute();
  graph.sends.length = 0;
  assert.equal(await sender.runOnce(new Date(later.getTime() + 1000)), 1);
  for (const id of [sending.id, scheduled.id]) {
    const held = await read(id);
    assert.equal(held.status, "paused");
    assert.match(held.pauseReason!, /no longer available/u);
    assert.equal(held.counts.failed, 0);
  }
  assert.equal((await read(sending.id)).counts.pending, 1);
  assert.equal((await read(other.id)).status, "sent");
});

/** What a tapped link answers, without a session. */
async function tap(token: string, method: "GET" | "HEAD" = "GET") {
  const answer = await flow.app.inject({
    method,
    url: `/v1/whatsapp/c/${token}`,
  });
  assert.equal(answer.statusCode, 302);
  return answer.headers.location!;
}

/** The end of the address the last message's button `index` opens. */
const tokenOf = (index: number) =>
  graph.sends
    .at(-1)!
    .template.components!.filter((part) => part.type === "button")[index]!
    .parameters![0]!.text!;

await test("a tracked button opens the chosen page, and taps and sales are counted", async () => {
  await forgetConsent();
  const course = await createCourse(flow, { pricing: "paid", price: 999 });
  const website = (text: string) =>
    ({ type: "url", text, url: "", tracked: true }) as const;
  const templateId = await approvedTemplate("tracked_offer", {
    buttons: [website("Buy now"), website("See all")],
  });
  const atMeta = graph.calls.findLast(
    (call) => call.method === "POST" && call.path === "waba/message_templates",
  )!.body as { components: { buttons?: { url: string }[] }[] };
  assert.match(
    atMeta.components.at(-1)!.buttons![0]!.url,
    /^https?:\/\/.+\/v1\/whatsapp\/c\/\{\{1\}\}$/u,
  );

  const person = await learner();
  const made = await campaign(templateId);
  // Every tracked button needs a place to go.
  const early = await action(made.id, "send");
  assert.equal(early.status, 409, JSON.stringify(early.body));
  const saved = await admin.patch<WhatsAppCampaign>(
    `${BASE}/campaigns/${made.id}`,
    {
      variables: {
        values: {
          "body.first_name": { source: "first_name", fallback: "there" },
        },
        links: {
          "button.0": { to: "course", courseId: course.id, checkout: true },
          "button.1": { to: "address", url: "https://example.com/all" },
        },
      },
    },
  );
  assert.equal(saved.status, 200, JSON.stringify(saved.body));

  // A test's taps open the same page and are not counted.
  assert.equal((await action(made.id, "test")).status, 200);
  assert.match(await tap(tokenOf(0)), /checkout=1/u);

  graph.sends.length = 0;
  assert.equal((await action(made.id, "send")).status, 200);
  assert.equal(await sender.runOnce(), 1);
  const report = async () =>
    (
      await admin.get<WhatsAppCampaignReportResponse>(
        `${BASE}/campaigns/${made.id}/report`,
      )
    ).body.data!;
  assert.equal((await report()).campaign.counts.clicked, 0);

  // A link checker asks without opening.
  await tap(tokenOf(0), "HEAD");
  assert.equal((await report()).campaign.counts.clicked, 0);
  assert.match(
    await tap(tokenOf(0)),
    // Then where the visit came from (see 93-campaign-tracking).
    new RegExp(
      `/courses/${course.slug}/overview\\?checkout=1&utm_source=whatsapp&`,
      "u",
    ),
  );
  assert.equal(await tap(tokenOf(1)), "https://example.com/all");
  // A changed token opens the site and counts for nobody.
  const forged = `${tokenOf(0).slice(0, -2)}AA`;
  assert.doesNotMatch(await tap(forged), /courses/u);

  const orderId = crypto.randomUUID();
  await flow.database
    .insertInto("orders")
    .values({
      id: orderId,
      order_number: `WA-${orderId.slice(0, 8)}`,
      user_id: person.userId,
      status: "paid",
      currency: "INR",
      subtotal_amount: 99900,
      total_amount: 99900,
      expires_at: new Date(),
      paid_at: new Date(),
    } as never)
    .execute();
  const after = await report();
  // One person, however many taps; a tap also means it was read.
  assert.equal(after.campaign.counts.clicked, 1);
  assert.equal(after.campaign.counts.read, 1);
  assert.deepEqual(after.sales, { orders: 1, amount: 99900, currency: "INR" });
  const { click_count } = await flow.database
    .selectFrom("whatsapp_campaign_recipients")
    .select("click_count")
    .where("campaign_id", "=", made.id)
    .executeTakeFirstOrThrow();
  assert.equal(click_count, 2);
});

await test("people who tapped or replied and bought nothing since are leads", async () => {
  await forgetConsent();
  await flow.database.deleteFrom("whatsapp_campaign_recipients").execute();
  const templateId = await approvedTemplate("leads_offer", {
    buttons: [{ type: "url", text: "See it", url: "", tracked: true }],
  });
  const tapped = await learner();
  const bought = await learner();
  const replied = await learner();
  const quiet = await learner();
  const made = await admin.post<WhatsAppCampaign>(`${BASE}/campaigns`, {
    name: "Leads launch",
    templateId,
    variables: {
      values: {
        "body.first_name": { source: "first_name", fallback: "there" },
      },
      links: { "button.0": { to: "address", url: "https://example.com/a" } },
    },
  });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  graph.sends.length = 0;
  assert.equal((await action(made.body.data!.id, "send")).status, 200);
  assert.equal(await sender.runOnce(), 4);
  const sentTo = (person: { phoneNo: string }) =>
    graph.sends.find((send) => send.to === person.phoneNo)!;
  for (const person of [tapped, bought]) {
    await tap(
      sentTo(person).template.components!.find(
        (part) => part.type === "button",
      )!.parameters![0]!.text!,
    );
  }
  await webhook("messages", {
    metadata,
    messages: [
      {
        from: replied.phoneNo.slice(1),
        id: `wamid.lead.${process.pid}`,
        timestamp: String(Math.floor(Date.now() / 1000) + 1),
        type: "text",
        text: { body: "Is there a discount?" },
      },
    ],
  });
  const orderId = crypto.randomUUID();
  await flow.database
    .insertInto("orders")
    .values({
      id: orderId,
      order_number: `WA-${orderId.slice(0, 8)}`,
      user_id: bought.userId,
      status: "paid",
      currency: "USD",
      subtotal_amount: 1200,
      total_amount: 1200,
      settlement_amount: 100000,
      settlement_currency: "INR",
      expires_at: new Date(),
      paid_at: new Date(),
    } as never)
    .execute();

  const leads = async (query = "") =>
    (await admin.get<MarketingLeadsResponse>(`${BASE}/leads?days=30${query}`))
      .body.data!;
  const all = await leads();
  // The latest first; the buyer and the quiet one are not leads.
  assert.deepEqual(
    all.leads.map((lead) => lead.userId),
    [replied.userId, tapped.userId],
  );
  assert.deepEqual(
    all.leads.map((lead) => [lead.tapped, lead.replied, lead.campaignName]),
    [
      [false, true, "Leads launch"],
      [true, false, "Leads launch"],
    ],
  );
  const first = await leads("&limit=1");
  const second = await leads(`&limit=1&cursor=${first.nextCursor}`);
  assert.deepEqual(
    [...first.leads, ...second.leads].map((lead) => lead.userId),
    [replied.userId, tapped.userId],
  );
  assert.equal(second.nextCursor, null);

  // They can be written to again.
  const count = await admin.post<WhatsAppAudienceCountResponse>(
    `${BASE}/audience/count`,
    { audience: { segment: { type: "leads", days: 30 } } },
  );
  assert.equal(count.body.data!.canGetIt, 2, JSON.stringify(count.body));

  const overview = (
    await admin.get<MarketingOverview>(`${BASE}/overview?days=30`)
  ).body.data!;
  assert.deepEqual(overview, {
    sent: 4,
    // Nothing was reported, but a tapped message has arrived.
    delivered: 2,
    opened: 2,
    clicked: 2,
    replied: 1,
    stopped: 0,
    failed: 0,
    leads: 2,
    // What it was settled for, not 12 dollars counted as rupees.
    sales: { orders: 1, amount: 100000, currency: "INR" },
  });
  assert.ok(quiet.userId);

  // One who stops offers is no longer a lead.
  await tapped.client.put("/v1/notifications/whatsapp-offers", {
    agreed: false,
  });
  assert.deepEqual(
    (await leads()).leads.map((lead) => lead.userId),
    [replied.userId],
  );
});

await test("messages wait while Meta reviews a change to their template", async () => {
  await forgetConsent();
  const templateId = await approvedTemplate("edited_while_used");
  await learner();
  const { id } = await campaign(templateId);
  assert.equal((await action(id, "send")).status, 200);
  const edited = await admin.post<WhatsAppTemplateDetail>(
    `${BASE}/templates/${templateId}/submit`,
    draft("edited_while_used", {
      body: "Hi {{first_name}}, two new courses are open for you today.",
    }),
  );
  assert.equal(edited.status, 200, JSON.stringify(edited.body));
  assert.equal(edited.body.data!.status, "pending");
  assert.equal(edited.body.data!.inUse, 1);
  assert.equal(await sender.runOnce(), 0);
  assert.notEqual((await read(id)).status, "paused");

  await webhook("message_template_status_update", {
    event: "APPROVED",
    message_template_id: Number(edited.body.data!.metaTemplateId),
    message_template_name: "edited_while_used",
    message_template_language: "en",
    reason: "NONE",
  });
  assert.equal(await sender.runOnce(), 1);
  assert.equal((await read(id)).status, "sent");
});

await test("a scheduled message goes back to a draft to be changed", async () => {
  await forgetConsent();
  const templateId = await approvedTemplate("changed_mind");
  await learner();
  const { id } = await campaign(templateId);
  const scheduledAt = new Date(Date.now() + 3_600_000).toISOString();
  assert.equal((await action(id, "schedule", { scheduledAt })).status, 200);
  const back = await action(id, "unschedule");
  assert.equal(back.status, 200, JSON.stringify(back.body));
  assert.equal(back.body.data!.status, "draft");
  assert.equal(back.body.data!.scheduledAt, null);
  // One that has begun can only be paused or cancelled.
  assert.equal((await action(id, "send")).status, 200);
  assert.equal(await sender.runOnce(), 1);
  assert.equal((await action(id, "unschedule")).status, 409);
});

await test("a deleted template is gone from Meta and stays in our records", async () => {
  const name = "deleted_offer";
  const id = await approvedTemplate(name);
  const { metaTemplateId } = (
    await admin.get<WhatsAppTemplateDetail>(`${BASE}/templates/${id}`)
  ).body.data!;
  const listed = async (query: string) =>
    (
      await admin.get<WhatsAppTemplateListResponse>(
        `${BASE}/templates?search=${name}${query}`,
      )
    ).body.data!.templates;
  graph.listed = [
    {
      id: metaTemplateId,
      name,
      language: "en",
      status: "APPROVED",
      category: "MARKETING",
      components: [
        { type: "BODY", text: "Hello there, a new course is open." },
      ],
    },
  ];
  // Meta refused, and it is still there: nothing is deleted here either.
  graph.deleteRefused = true;
  assert.notEqual((await admin.delete(`${BASE}/templates/${id}`)).status, 200);
  assert.equal((await listed("")).length, 1);

  graph.deleteRefused = false;
  const removed = await admin.delete(`${BASE}/templates/${id}`);
  assert.equal(removed.status, 200, JSON.stringify(removed.body));
  assert.ok(
    graph.calls.some(
      (call) =>
        call.method === "DELETE" && call.path === "waba/message_templates",
    ),
  );
  assert.equal((await listed("")).length, 0);
  const [record] = await listed("&status=deleted");
  assert.equal(record!.id, id);
  assert.ok(record!.deletedAt);
  assert.equal((await admin.get(`${BASE}/templates/${id}`)).status, 404);
  assert.equal(
    (await admin.get(`${BASE}/templates/${id}?deleted=true`)).status,
    200,
  );

  // Meta goes on listing it for a while: it does not come back.
  const synced = await admin.post(`${BASE}/templates/sync`, {});
  assert.equal(synced.status, 200, JSON.stringify(synced.body));
  assert.equal((await listed("")).length, 0);

  // Its words can be used again.
  const copy = await admin.post<WhatsAppTemplateDetail>(
    `${BASE}/templates/${id}/duplicate`,
    { name: "deleted_offer_again" },
  );
  assert.equal(copy.status, 200, JSON.stringify(copy.body));
  assert.equal(copy.body.data!.status, "draft");
  assert.equal(copy.body.data!.deletedAt, null);
  graph.listed = [];
});

await test("someone from an imported list gets the offer, a stop is never undone by a list", async () => {
  await forgetConsent();
  const templateId = await approvedTemplate("outside_offer");
  const nina = indianNumber();
  const stopped = indianNumber();
  await webhook("user_preferences", {
    metadata,
    user_preferences: [
      {
        wa_id: stopped.slice(1),
        category: "marketing_messages",
        value: "stop",
        timestamp: now(),
      },
    ],
  });
  const list = await admin.post<{ id: string }>("/v1/marketing/lists", {
    name: "Fair visitors",
    source: "csv",
    agreed: true,
    people: [
      { name: "Nina Rao", phone: nina.slice(3) },
      { name: "Stopped", phone: stopped },
    ],
  });
  assert.equal(list.status, 200, JSON.stringify(list.body));
  const audience = {
    segment: { type: "none" },
    excludeCourseIds: [],
    listIds: [list.body.data!.id],
  };
  const preview = await admin.post<MarketingAudiencePreviewResponse>(
    `${BASE}/audience/preview`,
    { audience },
  );
  assert.equal(preview.body.data!.canGetIt, 1);
  assert.deepEqual(preview.body.data!.leftOut, [
    { reason: "stopped", count: 1 },
  ]);

  const { id } = await campaign(templateId);
  const saved = await admin.patch(`${BASE}/campaigns/${id}`, {
    description: "After the fair",
    audience,
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  graph.sends = [];
  assert.equal((await action(id, "send")).status, 200);
  await sender.runOnce();
  assert.deepEqual(
    graph.sends.map((send) => send.to),
    [nina],
  );
  assert.match(JSON.stringify(graph.sends[0]!.template), /Nina/u);
  const found = await admin.get<WhatsAppRecipientListResponse>(
    `${BASE}/campaigns/${id}/recipients?search=${encodeURIComponent(nina.slice(3, 8) + " " + nina.slice(8))}`,
  );
  assert.equal(found.body.data!.recipients.length, 1);
  assert.equal(found.body.data!.recipients[0]!.name, "Nina Rao");
  assert.equal(found.body.data!.recipients[0]!.userId, null);
  const none = await admin.get<WhatsAppRecipientListResponse>(
    `${BASE}/campaigns/${id}/recipients?search=omar`,
  );
  assert.equal(none.body.data!.recipients.length, 0);
});

const sendTemplate = (
  id: string,
  phoneNo: string,
  values: Record<string, string> = {},
) => admin.post(`${BASE}/templates/${id}/send`, { phoneNo, values });

/** The words of the last message's body. */
const lastWords = () =>
  graph.sends
    .at(-1)!
    .template.components!.find((part) => part.type === "body")!
    .parameters!.map((parameter) => parameter.text);

await test("a template is sent by itself to a number with no account", async () => {
  await forgetConsent();
  const templateId = await approvedTemplate("one_number", {
    body: "Hi {{first_name}}, {{course_name}} is now open for you.",
    samples: { "body.first_name": "Asha", "body.course_name": "Git" },
    buttons: [
      { type: "url", text: "See it", url: "", tracked: true },
      {
        type: "url",
        text: "Your page",
        url: "https://example.com/{{1}}",
        sample: "welcome",
      },
    ],
  });
  const to = indianNumber();
  graph.sends.length = 0;
  const sent = await sendTemplate(templateId, to, {
    "body.first_name": "Ravi",
    "body.course_name": "React",
  });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.deepEqual(sent.body.data, { sent: true });
  assert.deepEqual(
    graph.sends.map((send) => send.to),
    [to],
  );
  assert.deepEqual(lastWords(), ["Ravi", "React"]);
  // No place was chosen for the tracked button: it opens the site.
  assert.equal(tokenOf(1), "welcome");
  assert.doesNotMatch(await tap(tokenOf(0)), /courses/u);
  const logged = await flow.database
    .selectFrom("whatsapp_messages")
    .select(["purpose", "status", "template_name"])
    .where("phone_no", "=", to)
    .executeTakeFirstOrThrow();
  assert.deepEqual(logged, {
    purpose: "campaign_test",
    status: "accepted",
    template_name: "one_number",
  });

  // What is left out is filled with the template's samples.
  assert.equal((await sendTemplate(templateId, to)).status, 200);
  assert.deepEqual(lastWords(), ["Asha", "Git"]);

  graph.sendError = 131026;
  const refused = await sendTemplate(templateId, to);
  graph.sendError = null;
  assert.equal(refused.status, 409, JSON.stringify(refused.body));
  assert.equal(refused.body.error?.code, "WHATSAPP_SEND_FAILED");
});

await test("a template is not sent by itself where it must not go", async () => {
  await forgetConsent();
  // Meta lists the sign-in template again, as after any refresh.
  graph.listed = [
    {
      id: "900001",
      name: config.WHATSAPP_OTP_TEMPLATE_NAME,
      language: "en",
      status: "APPROVED",
      category: "AUTHENTICATION",
      components: [{ type: "BODY", add_security_recommendation: true }],
    },
  ];
  assert.equal((await admin.post(`${BASE}/templates/sync`)).status, 200);
  graph.listed = [];
  const templateId = await approvedTemplate("guarded_offer");
  const serviceNews = await approvedTemplate("guarded_news", {
    category: "utility",
    buttons: [],
  });
  const stopped = indianNumber();
  await webhook("user_preferences", {
    metadata,
    user_preferences: [
      {
        wa_id: stopped.slice(1),
        category: "marketing_messages",
        value: "stop",
        timestamp: now(),
      },
    ],
  });
  const waiting = await admin.post<WhatsAppTemplateDetail>(
    `${BASE}/templates`,
    draft("never_submitted"),
  );
  const locked = (
    await admin.get<WhatsAppTemplateListResponse>(`${BASE}/templates?limit=100`)
  ).body.data!.templates.find((item) => item.locked)!;

  graph.sends.length = 0;
  for (const [id, phoneNo, status, code] of [
    [waiting.body.data!.id, indianNumber(), 409, "WHATSAPP_CAMPAIGN_NOT_READY"],
    [locked.id, indianNumber(), 404, "NOT_FOUND"],
    [templateId, "+12125550123", 409, "WHATSAPP_US_NUMBER"],
    [templateId, stopped, 409, "WHATSAPP_STOPPED"],
    [templateId, "98765 43210", 409, "WHATSAPP_INVALID_NUMBER"],
  ] as const) {
    const refused = await sendTemplate(id, phoneNo);
    assert.equal(refused.status, status, JSON.stringify(refused.body));
    assert.equal(refused.body.error?.code, code);
  }
  assert.equal(graph.sends.length, 0);
  // A stop of offers is not a stop of service messages.
  assert.equal((await sendTemplate(serviceNews, stopped)).status, 200);
});

await test("an unfinished campaign can be tried on any number, and not sent", async () => {
  await forgetConsent();
  const course = await createCourse(flow, { pricing: "paid", price: 999 });
  const templateId = await approvedTemplate("try_it", {
    body: "Hi {{first_name}}, {{course_name}} has {{lesson_count}} lessons.",
    samples: {
      "body.first_name": "Asha",
      "body.course_name": "Git",
      "body.lesson_count": "40",
    },
    buttons: [
      { type: "url", text: "Buy now", url: "", tracked: true },
      { type: "url", text: "See all", url: "", tracked: true },
    ],
  });
  await learner();
  const made = await admin.post<WhatsAppCampaign>(`${BASE}/campaigns`, {
    name: "Half done",
    templateId,
    variables: {
      values: { "body.course_name": { source: "text", value: "React" } },
      links: {
        "button.0": { to: "course", courseId: course.id, checkout: false },
      },
    },
  });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  const { id } = made.body.data!;
  const to = indianNumber();

  // What was typed for the test, then the campaign's, then the samples.
  graph.sends.length = 0;
  const tried = await action(id, "test", {
    phoneNo: to,
    values: { "body.first_name": "Ravi" },
  });
  assert.equal(tried.status, 200, JSON.stringify(tried.body));
  assert.deepEqual(
    graph.sends.map((send) => send.to),
    [to],
  );
  assert.deepEqual(lastWords(), ["Ravi", "React", "40"]);
  assert.match(await tap(tokenOf(0)), new RegExp(course.slug, "u"));
  assert.doesNotMatch(await tap(tokenOf(1)), /courses/u);
  assert.equal((await action(id, "test", { phoneNo: to })).status, 200);
  assert.deepEqual(lastWords(), ["Asha", "React", "40"]);

  graph.sends.length = 0;
  const us = await action(id, "test", { phoneNo: "+12125550123" });
  assert.equal(us.body.error?.code, "WHATSAPP_US_NUMBER");
  for (const [name, body] of [
    ["test", {}],
    ["send", {}],
    [
      "schedule",
      { scheduledAt: new Date(Date.now() + 3_600_000).toISOString() },
    ],
  ] as const) {
    const refused = await action(id, name, body);
    assert.equal(refused.status, 409, name);
    assert.equal(refused.body.error?.code, "WHATSAPP_CAMPAIGN_NOT_READY");
  }
  assert.equal(graph.sends.length, 0);
  // Trying it saved nothing.
  assert.deepEqual(Object.keys((await read(id)).variables.values), [
    "body.course_name",
  ]);
});

await flow.close();
server.close();
