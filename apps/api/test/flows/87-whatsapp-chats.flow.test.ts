/**
 * WhatsApp conversations in Chat: what people write to the academy's number
 * listed for the team, unread until someone looks, answered inside 24 hours
 * or with a template, each send once; who may see it. Meta is a Graph server
 * of our own on this machine: nothing leaves it.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";

import "./setup/flow-env.ts";

import type {
  WhatsAppChat,
  WhatsAppChatListResponse,
  WhatsAppChatMessage,
  WhatsAppChatMessagesResponse,
  WhatsAppTemplateDetail,
} from "@veolms/contracts";

/** What our Meta was asked. */
const graph = {
  sends: [] as {
    to: string;
    id: string;
    type: string;
    reference?: string | undefined;
    text?: { body: string } | undefined;
  }[],
  reads: [] as string[],
  /** Meta's error code for every send while set. */
  sendError: null as number | null,
};
// Meta's template ids are unique, and other flow files share the database.
let ids = Date.now();

const server = createServer((request, response) => {
  void (async () => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const path = new URL(request.url ?? "/", "http://graph").pathname.replace(
      /^\/v\d+\.\d+\//u,
      "",
    );
    const answer = (value: unknown, status = 200) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(value));
    };
    ids += 1;
    if (path === "flow/messages") {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
        to: string;
        type: string;
        status?: string;
        message_id?: string;
        biz_opaque_callback_data?: string;
        text?: { body: string };
      };
      if (body.status === "read") {
        graph.reads.push(body.message_id!);
        return answer({ success: true });
      }
      if (graph.sendError) {
        return answer(
          { error: { code: graph.sendError, message: "Refused" } },
          400,
        );
      }
      const id = `wamid.chat.${process.pid}.${ids}`;
      graph.sends.push({
        to: `+${body.to}`,
        id,
        type: body.type,
        reference: body.biz_opaque_callback_data,
        text: body.text,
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
    if (path === "waba/message_templates") {
      return answer({ id: String(ids), status: "PENDING" });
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
});

const { signedInAdmin, signedUpLearner, startFlowApp } =
  await import("./setup/flow-app.ts");
const { createWhatsAppClient, signWhatsAppBody } =
  await import("@veolms/services");
const { config } = await import("../../src/config.ts");
const { createNotificationProcessor } =
  await import("../../src/modules/notifications/index.ts");

const { isChatUnread } =
  await import("../../src/modules/whatsapp-chats/chats.repository.ts");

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
const worker = createNotificationProcessor({
  database: flow.database,
  email: flow.email,
  logger: flow.app.log,
  config,
  handlers: {
    listActiveCourseRecipientUserIds: async () => [],
    isWhatsAppChatUnread: (id) => isChatUnread(flow.database, id),
  },
  recipients: { findRecipient: async (id) => ({ id, email: null }) },
});
const admin = await signedInAdmin(flow);
const adminId = (await admin.whoAmI())!;

const BASE = "/v1/whatsapp/chats";
const metadata = { phone_number_id: "flow" };
const seconds = () => Math.floor(Date.now() / 1000);
const indianNumber = () =>
  `+917${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`;

async function eventually(check: () => Promise<boolean>) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.fail("it did not happen in time");
}

/** A delivery from Meta, signed; waits until it is processed. */
async function webhook(field: string, value: object) {
  const body = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [{ id: "waba", changes: [{ field, value }] }],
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

let received = 0;
/** `phoneNo` writes to us. */
function writes(
  phoneNo: string,
  message: object = { type: "text", text: { body: "Hello" } },
  extra: { id?: string; at?: number; name?: string } = {},
) {
  received += 1;
  const from = phoneNo.slice(1);
  return webhook("messages", {
    metadata,
    contacts: [{ wa_id: from, profile: { name: extra.name ?? "Asha W" } }],
    messages: [
      {
        from,
        id: extra.id ?? `wamid.in.${process.pid}.${received}`,
        timestamp: String(extra.at ?? seconds()),
        ...message,
      },
    ],
  });
}

const said = (body: string) => ({ type: "text", text: { body } });

const statusOf = (id: string, status: string, reference?: string) =>
  webhook("messages", {
    metadata,
    statuses: [
      {
        id,
        status,
        timestamp: String(seconds()),
        ...(reference ? { biz_opaque_callback_data: reference } : {}),
      },
    ],
  });

async function list(query = "") {
  const response = await admin.get<WhatsAppChatListResponse>(BASE + query);
  assert.equal(response.status, 200, JSON.stringify(response.body));
  return response.body.data!;
}

async function chatOf(phoneNo: string): Promise<WhatsAppChat> {
  const [chat] = (await list(`?search=${phoneNo.slice(1)}`)).chats;
  assert.ok(chat, `no chat for the number`);
  return chat;
}

async function messagesOf(chatId: string): Promise<WhatsAppChatMessage[]> {
  const response = await admin.get<WhatsAppChatMessagesResponse>(
    `${BASE}/${chatId}/messages`,
  );
  assert.equal(response.status, 200, JSON.stringify(response.body));
  return response.body.data!.messages;
}

const reply = (chatId: string, text: string, clientId: string = randomUUID()) =>
  admin.post<{ message: WhatsAppChatMessage }>(`${BASE}/${chatId}/messages`, {
    clientId,
    text,
  });

const notices = async () => {
  for (let round = 0; round < 50; round += 1) {
    if ((await worker.process()).outbox.processed === 0) break;
  }
  return await flow.database
    .selectFrom("notifications")
    .select(["title", "body", "deep_link"])
    .where("recipient_user_id", "=", adminId)
    .where("type", "=", "whatsapp.message_received")
    .orderBy("created_at")
    .execute();
};

/** A team member whose own role holds just this permission. */
async function teamMemberWith(key: string) {
  const account = await signedUpLearner(flow, "wa_chat_staff");
  const roleId = randomUUID();
  await flow.database
    .insertInto("roles")
    .values({ id: roleId, name: `wa_chat_${Date.now()}` })
    .execute();
  const permission = await flow.database
    .selectFrom("permissions")
    .select("id")
    .where("permission_key", "=", key)
    .executeTakeFirstOrThrow();
  await flow.database
    .insertInto("role_permissions")
    .values({ role_id: roleId, permission_id: permission.id, effect: "allow" })
    .execute();
  await flow.database
    .insertInto("user_roles")
    .values({ user_id: account.userId, role_id: roleId })
    .execute();
  // A new sign-in, so the session carries the role.
  const client = flow.visitor();
  await client.signIn(account.learner.email);
  return { ...account, client };
}

await test("only staff holding whatsapp.answer see the chats", async () => {
  const learner = await signedUpLearner(flow, "wa_chat_learner");
  const marketer = await teamMemberWith("marketing.manage");

  const id = randomUUID();
  for (const client of [learner.client, marketer.client]) {
    assert.equal((await client.get(BASE)).status, 403);
    assert.equal((await client.get(`${BASE}/summary`)).status, 403);
    assert.equal((await client.get(`${BASE}/${id}/messages`)).status, 403);
    const sent = await client.post(`${BASE}/${id}/messages`, {
      clientId: randomUUID(),
      text: "hi",
    });
    assert.equal(sent.status, 403);
  }
  assert.equal((await flow.visitor().get(BASE)).status, 401);
  assert.equal((await admin.get(`${BASE}/${id}`)).status, 404);
});

await test("a burst is listed once, unread, with the student and one notification", async () => {
  const student = await signedUpLearner(flow, "wa_chat_student");
  const phoneNo = indianNumber();
  await flow.database
    .updateTable("users")
    .set({
      phone_no: phoneNo,
      phone_verified_at: new Date(),
      display_name: "Ravi Kumar",
    })
    .where("id", "=", student.userId)
    .execute();
  const before = (await notices()).length;

  const at = seconds() - 30;
  await writes(phoneNo, said("First"), { at, id: "wamid.burst.1" });
  await writes(phoneNo, said("Second"), { at: at + 1, id: "wamid.burst.2" });
  // Delivered again: counted once.
  await writes(phoneNo, said("Second"), { at: at + 1, id: "wamid.burst.2" });
  await writes(
    phoneNo,
    { type: "button", button: { text: "Tell me more", payload: "x" } },
    { at: at + 2 },
  );
  await writes(phoneNo, { type: "reaction", reaction: { emoji: "👍" } });
  await writes(
    phoneNo,
    { type: "image", image: { id: "media.1", mime_type: "image/jpeg" } },
    { at: at + 3 },
  );

  const chat = await chatOf(phoneNo);
  assert.equal(chat.name, "Ravi Kumar");
  assert.equal(chat.profileName, "Asha W");
  assert.equal(chat.student?.id, student.userId);
  assert.equal(chat.unreadCount, 3);
  assert.equal(chat.lastMessage?.type, "image");
  assert.ok(chat.replyUntil && new Date(chat.replyUntil) > new Date());
  assert.deepEqual(
    (await messagesOf(chat.id)).map((m) => [m.type, m.text, m.status]),
    [
      ["image", null, "received"],
      ["button", "Tell me more", "received"],
      ["text", "Second", "received"],
      ["text", "First", "received"],
    ],
  );

  const made = (await notices()).slice(before);
  assert.deepEqual(made, [
    {
      title: "Ravi Kumar on WhatsApp",
      body: "First",
      deep_link: `/chat/whatsapp/${chat.id}`,
    },
  ]);

  for (const search of ["ravi", "asha w", phoneNo.slice(-6)]) {
    const found = await list(`?search=${encodeURIComponent(search)}`);
    assert.ok(
      found.chats.some((item) => item.id === chat.id),
      search,
    );
  }
});

await test("a verification code is never shown", async () => {
  const phoneNo = indianNumber();
  await writes(phoneNo, said("No code came"));
  await flow.database
    .insertInto("whatsapp_messages")
    .values({
      wa_message_id: `wamid.otp.${process.pid}`,
      direction: "outgoing",
      phone_no: phoneNo,
      user_id: null,
      kind: "otp",
      purpose: "phone_verification",
      template_name: "code",
      body: null,
      status: "delivered",
    })
    .execute();
  const chat = await chatOf(phoneNo);
  assert.equal(chat.lastMessage?.text, "No code came");
  assert.equal((await messagesOf(chat.id)).length, 1);
});

await test("a reply goes out once, its ticks move, and reading it clears the chat", async () => {
  const phoneNo = indianNumber();
  await writes(phoneNo, said("Is the course live?"), {
    id: `wamid.question.${process.pid}`,
  });
  const chat = await chatOf(phoneNo);
  assert.equal(chat.unreadCount, 1);
  const unanswered = await list("?filter=unanswered");
  assert.ok(unanswered.chats.some((item) => item.id === chat.id));

  graph.sends.length = 0;
  const clientId = randomUUID();
  const [first, again] = await Promise.all([
    reply(chat.id, "Yes, it is.", clientId),
    reply(chat.id, "Yes, it is.", clientId),
  ]);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(again.status, 200, JSON.stringify(again.body));
  assert.equal(first.body.data!.message.id, again.body.data!.message.id);
  assert.equal((await reply(chat.id, "Yes, it is.", clientId)).status, 200);
  assert.equal(graph.sends.length, 1);
  const sent = graph.sends[0]!;
  assert.equal(sent.to, phoneNo);
  assert.equal(sent.text?.body, "Yes, it is.");
  assert.equal(sent.reference, first.body.data!.message.id);
  await eventually(async () =>
    graph.reads.includes(`wamid.question.${process.pid}`),
  );

  const after = await chatOf(phoneNo);
  assert.equal(after.unreadCount, 0);
  assert.equal(after.lastMessage?.direction, "outgoing");
  const answered = await list("?filter=unanswered");
  assert.ok(!answered.chats.some((item) => item.id === chat.id));

  await statusOf(sent.id, "delivered");
  await statusOf(sent.id, "read");
  await statusOf(sent.id, "sent");
  const [newest] = await messagesOf(chat.id);
  assert.equal(newest?.status, "read");
  assert.equal(newest?.sentBy?.id, adminId);
  assert.equal(newest?.clientId, clientId);

  // Answered stays answered through a reaction or a STOP; words don't.
  const owed = async () =>
    (await list("?filter=unanswered")).chats.some(
      (item) => item.id === chat.id,
    );
  await writes(phoneNo, { type: "reaction", reaction: { emoji: "👍" } });
  assert.equal(await owed(), false);
  await writes(phoneNo, said("STOP"));
  assert.equal(await owed(), false);
  await writes(phoneNo, said("One more thing"));
  assert.equal(await owed(), true);
  await writes(phoneNo, { type: "reaction", reaction: { emoji: "👍" } });
  assert.equal(await owed(), true);
  assert.equal((await reply(chat.id, "Tell me.")).status, 200);
  assert.equal(await owed(), false);
  assert.equal(graph.sends.length, 2);

  // Another chat may not use the id.
  const other = indianNumber();
  await writes(other);
  const clash = await reply((await chatOf(other)).id, "Hi", clientId);
  assert.equal(clash.status, 409);

  const unread = await admin.post(`${BASE}/${chat.id}/read`, { unread: true });
  assert.equal(unread.status, 200, JSON.stringify(unread.body));
  assert.equal((await chatOf(phoneNo)).unreadCount, 1);
  const filtered = await list("?filter=unread");
  assert.ok(filtered.chats.some((item) => item.id === chat.id));
  const summary = await admin.get<{ unreadChats: number }>(`${BASE}/summary`);
  assert.equal(summary.body.data!.unreadChats, filtered.chats.length);
  await admin.post(`${BASE}/${chat.id}/read`, {});
  assert.equal((await chatOf(phoneNo)).unreadCount, 0);
});

await test("reading a chat clears its notification, and one already read raises none", async () => {
  const phoneNo = indianNumber();
  await writes(phoneNo, said("Hello"));
  const chat = await chatOf(phoneNo);
  const link = `/chat/whatsapp/${chat.id}`;
  const mine = async () => {
    await notices();
    return await flow.database
      .selectFrom("notifications")
      .select(["body", "read_at"])
      .where("recipient_user_id", "=", adminId)
      .where("deep_link", "=", link)
      .execute();
  };
  const [notice] = await mine();
  assert.equal(notice?.read_at, null);
  await admin.post(`${BASE}/${chat.id}/read`, {});
  assert.ok((await mine())[0]?.read_at);

  // The chat is open: it is read before the worker gets to it.
  await writes(phoneNo, said("And this"));
  await admin.post(`${BASE}/${chat.id}/read`, {});
  assert.deepEqual(
    (await mine()).map((item) => item.body),
    ["Hello"],
  );
});

await test("a refused send is failed, and an unheard one is settled by Meta's status", async () => {
  const phoneNo = indianNumber();
  await writes(phoneNo);
  const chat = await chatOf(phoneNo);
  graph.sendError = 131026;
  const refused = await reply(chat.id, "Hello");
  graph.sendError = null;
  assert.equal(refused.status, 200, JSON.stringify(refused.body));
  assert.equal(refused.body.data!.message.status, "failed");
  assert.equal(refused.body.data!.message.error, "Refused");
  assert.equal((await chatOf(phoneNo)).unreadCount, 1);

  // The server stopped between storing the message and hearing from Meta.
  const pending = await flow.database
    .insertInto("whatsapp_messages")
    .values({
      wa_message_id: null,
      direction: "outgoing",
      phone_no: phoneNo,
      user_id: null,
      kind: "service",
      purpose: "chat",
      template_name: null,
      body: "Are you there?",
      status: "pending",
      sent_by: adminId,
      client_id: randomUUID(),
      created_at: new Date(Date.now() - 3 * 60_000),
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const stored = async () =>
    (await messagesOf(chat.id)).find((m) => m.id === pending.id)!;
  assert.equal((await stored()).status, "failed");
  assert.equal((await stored()).error, "Couldn't confirm it was sent.");
  await statusOf(`wamid.late.${process.pid}`, "delivered", pending.id);
  assert.equal((await stored()).status, "delivered");
  assert.equal((await stored()).error, null);
});

/** Saves, submits and has Meta approve a template. */
async function approvedTemplate(label: string, category: string) {
  // Other flow files share the database, and may run again over it.
  const name = `${label}_${Date.now()}`;
  const draft = {
    name,
    language: "en",
    category,
    parameterFormat: "named",
    body: "Hi {{first_name}}, we are here to help you today.",
    footer: "Flow Academy",
    samples: { "body.first_name": "Asha" },
    buttons: [],
  };
  const saved = await admin.post<WhatsAppTemplateDetail>(
    "/v1/marketing/whatsapp/templates",
    draft,
  );
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const id = saved.body.data!.id;
  const submitted = await admin.post<WhatsAppTemplateDetail>(
    `/v1/marketing/whatsapp/templates/${id}/submit`,
    draft,
  );
  assert.equal(submitted.status, 200, JSON.stringify(submitted.body));
  await webhook("message_template_status_update", {
    event: "APPROVED",
    message_template_id: Number(submitted.body.data!.metaTemplateId),
    message_template_name: name,
    message_template_language: "en",
    reason: "NONE",
  });
  return id;
}

await test("after 24 hours only a template goes, and not an offer to who stopped them", async () => {
  const offer = await approvedTemplate("chat_offer", "marketing");
  const update = await approvedTemplate("chat_update", "utility");
  const phoneNo = indianNumber();
  await writes(phoneNo);
  const chat = await chatOf(phoneNo);
  await flow.database
    .updateTable("whatsapp_contacts")
    .set({ last_incoming_at: new Date(Date.now() - 25 * 60 * 60_000) })
    .where("id", "=", chat.id)
    .execute();
  const closed = await reply(chat.id, "Hello again");
  assert.equal(closed.status, 409);
  assert.equal(closed.body.error?.code, "WHATSAPP_WINDOW_CLOSED");

  await webhook("user_preferences", {
    metadata,
    user_preferences: [
      {
        wa_id: phoneNo.slice(1),
        category: "marketing_messages",
        value: "stop",
        timestamp: seconds(),
      },
    ],
  });
  assert.equal((await chatOf(phoneNo)).stoppedOffers, true);
  const template = (templateId: string, clientId: string = randomUUID()) =>
    admin.post<{ message: WhatsAppChatMessage }>(
      `${BASE}/${chat.id}/templates`,
      { clientId, templateId, values: { "body.first_name": "Asha" } },
    );
  const stopped = await template(offer);
  assert.equal(stopped.status, 409);
  assert.equal(stopped.body.error?.code, "WHATSAPP_STOPPED");

  graph.sends.length = 0;
  const clientId = randomUUID();
  const sent = await template(update, clientId);
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.equal((await template(update, clientId)).status, 200);
  assert.equal(graph.sends.length, 1);
  const { message } = sent.body.data!;
  assert.equal(message.type, "template");
  assert.match(message.templateName!, /^chat_update_/u);
  assert.equal(message.status, "sent");
  assert.equal(
    message.text,
    "Hi Asha, we are here to help you today.\n\nFlow Academy",
  );
});

await test("messages of one second keep the order they came in", async () => {
  const phoneNo = indianNumber();
  const at = seconds();
  const said = (body: string) => ({ type: "text", text: { body } });
  // Six at once, then six one after another, all stamped the same second.
  await webhook("messages", {
    metadata,
    contacts: [{ wa_id: phoneNo.slice(1), profile: { name: "Quick" } }],
    messages: Array.from({ length: 6 }, (_, index) => ({
      from: phoneNo.slice(1),
      id: `wamid.quick.${process.pid}.${index}`,
      timestamp: String(at),
      ...said(String(index)),
    })),
  });
  for (let index = 6; index < 12; index += 1) {
    await writes(phoneNo, said(String(index)), { at });
  }
  const chat = await chatOf(phoneNo);
  assert.equal(chat.unreadCount, 12);
  assert.equal(chat.lastMessage?.text, "11");
  assert.deepEqual(
    (await messagesOf(chat.id)).map((message) => message.text).reverse(),
    Array.from({ length: 12 }, (_, index) => String(index)),
  );
});

await test("the list is read in pages, newest first", async () => {
  const at = Date.now() - 60 * 60_000;
  await flow.database
    .insertInto("whatsapp_contacts")
    .values(
      Array.from({ length: 35 }, (_, index) => ({
        phone_no: `+916${String(index).padStart(9, "0")}`,
        user_id: null,
        profile_name: `Paged 100% ${index}`,
        marketing_opted_in_at: null,
        marketing_opted_out_at: null,
        last_incoming_at: new Date(at),
        // Several share a time: the id settles their order.
        last_message_at: new Date(at - Math.floor(index / 3) * 1000),
      })),
    )
    .execute();
  const search = `?search=${encodeURIComponent("Paged 100%")}`;
  const first = await list(search);
  assert.equal(first.chats.length, 30);
  const second = await list(`${search}&cursor=${first.nextCursor}`);
  assert.equal(second.chats.length, 5);
  assert.equal(second.nextCursor, null);
  const seen = [...first.chats, ...second.chats].map((chat) => chat.id);
  assert.equal(new Set(seen).size, 35);
});

await test("a chat with a new number is listed only once something is sent", async () => {
  const update = await approvedTemplate("chat_hello", "utility");
  const phoneNo = indianNumber();
  const start = (number: string) =>
    admin.post<{ chat: WhatsAppChat }>(BASE, { phoneNo: number });
  const listed = async () =>
    (await list(`?search=${phoneNo.slice(1)}`)).chats.length;

  assert.equal((await start("98765")).status, 400);
  assert.equal((await start("+919000000000")).status, 409);
  const learner = await signedUpLearner(flow, "wa_chat_starter");
  const refused = await learner.client.post(BASE, { phoneNo });
  assert.equal(refused.status, 403);

  graph.sends.length = 0;
  const [one, two] = await Promise.all([start(phoneNo), start(phoneNo)]);
  assert.equal(one.status, 200, JSON.stringify(one.body));
  const { chat } = one.body.data!;
  assert.equal(two.body.data!.chat.id, chat.id);
  assert.equal(chat.replyUntil, null);
  assert.equal(chat.lastMessage, null);
  assert.equal(await listed(), 0);
  assert.equal(graph.sends.length, 0);
  assert.deepEqual(await messagesOf(chat.id), []);
  const early = await reply(chat.id, "Hello");
  assert.equal(early.body.error?.code, "WHATSAPP_WINDOW_CLOSED");

  const sent = await admin.post(`${BASE}/${chat.id}/templates`, {
    clientId: randomUUID(),
    templateId: update,
  });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.equal(await listed(), 1);
  assert.equal((await chatOf(phoneNo)).unreadCount, 0);
  const unanswered = await list("?filter=unanswered");
  assert.ok(!unanswered.chats.some((item) => item.id === chat.id));
  const consent = await flow.database
    .selectFrom("whatsapp_contacts")
    .select(["marketing_opted_in_at", "marketing_opted_out_at"])
    .where("phone_no", "=", phoneNo)
    .executeTakeFirstOrThrow();
  assert.deepEqual(consent, {
    marketing_opted_in_at: null,
    marketing_opted_out_at: null,
  });

  await writes(phoneNo, said("Hi, who is this?"));
  assert.ok((await chatOf(phoneNo)).replyUntil);
  assert.equal((await reply(chat.id, "Flow Academy.")).status, 200);
  assert.equal((await start(phoneNo)).body.data!.chat.id, chat.id);
});

await test("who only answers WhatsApp reads approved templates and no more", async () => {
  const approved = await approvedTemplate("chat_pick", "utility");
  const draft = await admin.post<WhatsAppTemplateDetail>(
    "/v1/marketing/whatsapp/templates",
    {
      name: `chat_unsent_${Date.now()}`,
      language: "en",
      category: "utility",
      parameterFormat: "named",
      body: "Not submitted yet.",
      samples: {},
      buttons: [],
    },
  );
  assert.equal(draft.status, 200, JSON.stringify(draft.body));
  const { client } = await teamMemberWith("whatsapp.answer");
  const root = "/v1/marketing/whatsapp";

  const listedAs = async (query: string) => {
    const response = await client.get<{ templates: { status: string }[] }>(
      `${root}/templates${query}`,
    );
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return response.body.data!.templates.map((item) => item.status);
  };
  for (const query of ["", "?status=draft", "?status=deleted"]) {
    const statuses = await listedAs(query);
    assert.ok(statuses.length > 0, query);
    assert.ok(
      statuses.every((status) => status === "approved"),
      query,
    );
  }
  assert.equal((await client.get(`${root}/templates/${approved}`)).status, 200);
  const hidden = `${root}/templates/${draft.body.data!.id}`;
  assert.equal((await client.get(hidden)).status, 404);
  assert.equal((await client.get(`${hidden}?deleted=true`)).status, 404);
  const created = await client.post(`${root}/templates`, {
    name: "chat_mine",
    language: "en",
    category: "utility",
    body: "Mine.",
  });
  assert.equal(created.status, 403);
  assert.equal(
    (await client.request("DELETE", `${root}/templates/${approved}`)).status,
    403,
  );
  assert.equal((await client.get(`${root}/campaigns`)).status, 403);
  assert.equal((await client.get(BASE)).status, 200);
});

await flow.close();
server.close();
