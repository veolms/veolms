/**
 * Words about a ticket that is already there go to that ticket: "still not
 * fixed", its number, or a reply to a message about it. The learner sees
 * which one before Confirm, a resolved one opens again, and whoever has it is
 * told. Only their own tickets are ever offered. No AI is asked for this.
 */
import "./setup/veo-agent-env.ts";
import "./setup/flow-env.ts";

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test } from "node:test";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
  type FlowClient,
} from "./setup/flow-app.ts";
import {
  cardFor,
  hears,
  ok,
  onCard,
  openChat,
  pause,
  screenshot,
  standInForJev,
  switchAiOn,
  withFileDownloads,
  write,
  type Card,
} from "./setup/flow-veo-agent.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);
await switchAiOn(admin);
const asked = standInForJev((words) => ({
  intent: /^tell /i.test(words) ? "message" : "support",
  topic: "other",
  complete: "clear",
  meaning: "real",
  blocked: "none",
  follows: "same",
  support_kind: "problem",
  problem_category: "video",
}));

async function learnerChat(label: string) {
  const learner = await signedUpLearner(flow, label);
  return { ...learner, room: await openChat(learner.client) };
}
type Chat = Awaited<ReturnType<typeof learnerChat>>;

const send = async (chat: Chat, body: string) =>
  await cardFor(
    chat.client,
    chat.room,
    await write(flow, chat.client, chat.room, body),
  );

const reply = async (chat: Chat, to: number, body: string) =>
  ok<{ message: { seq: number } }>(
    await chat.client.post(`/v1/chat/rooms/${chat.room}/messages`, {
      clientId: crypto.randomUUID(),
      body,
      replyToSeq: to,
      attachmentIds: [],
    }),
    201,
  ).message.seq;

const confirm = async (client: FlowClient, card: Card) =>
  ok(await onCard(client, `${card.id}/confirm`)).card;

async function ticketFor(chat: Chat, body: string) {
  const card = await confirm(chat.client, await send(chat, body));
  return { id: card.result!.id, number: card.result!.number!, card };
}

const setStatus = async (id: string, status: string) =>
  await flow.database
    .updateTable("support_tickets")
    .set({
      status: status as "open",
      resolved_at: status === "resolved" ? new Date() : null,
    })
    .where("id", "=", id)
    .execute();

const ticketNow = async (id: string) => ({
  ...(await flow.database
    .selectFrom("support_tickets")
    .select(["status", "resolved_at", "staff_unread"])
    .where("id", "=", id)
    .executeTakeFirstOrThrow()),
  messages: (
    await flow.database
      .selectFrom("support_messages")
      .select("content")
      .where("ticket_id", "=", id)
      .orderBy("created_at")
      .execute()
  ).map((row) => row.content),
});

const ticketCount = async (userId: string) =>
  (
    await flow.database
      .selectFrom("support_tickets")
      .select("id")
      .where("user_id", "=", userId)
      .execute()
  ).length;

const toldOf = async (ticketId: string) =>
  (
    await flow.database
      .selectFrom("outbox_events")
      .select("payload")
      .where("event_type", "=", "support.learner_replied")
      .execute()
  )
    .map(
      (row) => row.payload as { ticketId: string; recipientUserIds: string[] },
    )
    .filter((payload) => payload.ticketId === ticketId);

/** The team message as it stands in the learner's chat. */
async function teamMessage(chat: Chat, body: RegExp) {
  for (let wait = 0; wait < 100; wait += 1) {
    const { messages } = ok<{
      messages: Array<{ seq: number; body: string }>;
    }>(await chat.client.get(`/v1/chat/rooms/${chat.room}/messages`));
    const found = messages.find((one) => body.test(one.body));
    if (found) return found.seq;
    await pause(100);
  }
  assert.fail("the team's message never came");
}

await test("'still not fixed' adds to the open ticket they talked about", async () => {
  const chat = await learnerChat("vu_open");
  const ticket = await ticketFor(chat, "The video in lesson 3 has no sound");
  const calls = asked.length;
  const card = await send(chat, "Still not fixed!");
  assert.equal(asked.length, calls, "no AI is needed");
  assert.equal(card.state, "pending");
  const target = card.draft!.target as { number: number; reopens: boolean };
  assert.equal(target.number, ticket.number);
  assert.equal(target.reopens, false);
  const done = await confirm(chat.client, card);
  await confirm(chat.client, card);
  assert.equal(done.result!.id, ticket.id);
  assert.equal(
    (done as unknown as { undoUntil: string | null }).undoUntil,
    null,
    "the whole ticket is never taken back for it",
  );
  assert.equal((await onCard(chat.client, `${card.id}/undo`)).status, 409);
  const now = await ticketNow(ticket.id);
  assert.deepEqual(now.messages, ["Still not fixed!"]);
  assert.equal(now.status, "open");
  assert.equal(now.staff_unread, true);
  assert.equal(await ticketCount(chat.userId), 1);
  const told = await toldOf(ticket.id);
  assert.equal(told.length, 1);
  assert.ok(told[0]!.recipientUserIds.length > 0);
  assert.ok(!told[0]!.recipientUserIds.includes(chat.userId));
});

await test("a resolved ticket opens again, and that is said before Confirm", async () => {
  const chat = await learnerChat("vu_again");
  const ticket = await ticketFor(chat, "The video in lesson 3 has no sound");
  const early = await send(chat, "abhi bhi nahi hua");
  // It is resolved while the learner looks at the card.
  await setStatus(ticket.id, "resolved");
  const refused = await onCard(chat.client, `${early.id}/confirm`);
  assert.equal(refused.status, 409);
  assert.deepEqual((await ticketNow(ticket.id)).messages, []);
  const again = ok<{ card: Card }>(
    await chat.client.get(`/v1/veo-agent/cards/${early.id}`),
  ).card;
  assert.equal((again.draft!.target as { reopens: boolean }).reopens, true);
  await confirm(chat.client, again);
  const now = await ticketNow(ticket.id);
  assert.equal(now.status, "open");
  assert.equal(now.resolved_at, null);
  assert.deepEqual(now.messages, ["abhi bhi nahi hua"]);
});

await test("when more than one ticket may be meant, Veo asks which", async () => {
  const chat = await learnerChat("vu_which");
  const first = await ticketFor(chat, "The video in lesson 3 has no sound");
  const second = await ticketFor(chat, "My certificate shows a wrong name");
  const question = await send(chat, "still not working");
  assert.equal(question.state, "needs_input");
  const ids = question.question!.options.map((option) => option.id);
  assert.deepEqual([...ids].sort(), [first.id, second.id, "new"].sort());
  const card = ok(
    await onCard(chat.client, `${question.id}/answer`, { optionId: first.id }),
  ).card;
  assert.equal((card.draft!.target as { number: number }).number, first.number);
  await confirm(chat.client, card);
  assert.deepEqual((await ticketNow(first.id)).messages, ["still not working"]);
  assert.deepEqual((await ticketNow(second.id)).messages, []);
});

await test("a different problem becomes its own ticket", async () => {
  const chat = await learnerChat("vu_other");
  const ticket = await ticketFor(chat, "The video in lesson 3 has no sound");
  const said = await send(chat, "still not fixed");
  const question = ok(
    await chat.client.patch<{ card: Card }>(`/v1/veo-agent/cards/${said.id}`, {
      newTicket: true,
    }),
  ).card;
  assert.equal(question.state, "needs_input", "that says nothing by itself");
  const card = await send(chat, "The quiz in lesson 9 does not open");
  assert.equal(card.draft!.target, undefined);
  await confirm(chat.client, card);
  assert.equal(await ticketCount(chat.userId), 2);
  assert.deepEqual((await ticketNow(ticket.id)).messages, []);
});

await test("a ticket's number finds it, but only their own", async () => {
  const chat = await learnerChat("vu_number");
  const ticket = await ticketFor(chat, "The video in lesson 3 has no sound");
  const card = await send(chat, `about #${ticket.number}: now lesson 4 too`);
  assert.equal(
    (card.draft!.target as { number: number }).number,
    ticket.number,
  );
  const stranger = await learnerChat("vu_stranger");
  const theirs = await send(
    stranger,
    `about #${ticket.number}: now lesson 4 too`,
  );
  assert.equal(theirs.draft!.target, undefined);
});

await test("without any ticket the words are read like any other", async () => {
  const chat = await learnerChat("vu_none");
  const calls = asked.length;
  const card = await send(chat, "still not working");
  assert.equal(asked.length, calls + 1);
  assert.equal(card.draft?.target, undefined);
});

await test("a reply to a team message goes to its ticket, with its files", async () => {
  const chat = await learnerChat("vu_team");
  const ticket = await ticketFor(chat, "The video in lesson 3 has no sound");
  await ticketFor(chat, "My certificate shows a wrong name");
  const room = await openChat(admin);
  const draft = await cardFor(
    admin,
    room,
    await write(
      flow,
      admin,
      room,
      `Tell @vu_team: which browser do you use? See #${ticket.number}`,
    ),
  );
  assert.equal(draft.kind, "message");
  assert.equal(draft.draft!.ticketId, ticket.id);
  assert.equal((draft.draft!.tickets as unknown[]).length, 2);
  await confirm(admin, draft);

  const seq = await teamMessage(chat, /which browser do you use/i);
  const answer = await reply(chat, seq, "Chrome on my phone");
  const card = await cardFor(chat.client, chat.room, answer);
  assert.equal(
    (card.draft!.target as { number: number }).number,
    ticket.number,
  );
  await confirm(chat.client, card);
  assert.deepEqual((await ticketNow(ticket.id)).messages, [
    "Chrome on my phone",
  ]);
});

await test("a reply to a team message about no ticket is offered as a new one", async () => {
  const chat = await learnerChat("vu_loose");
  const room = await openChat(admin);
  const draft = await cardFor(
    admin,
    room,
    await write(flow, admin, room, "Tell @vu_loose: please send your invoice"),
  );
  assert.equal(draft.draft!.tickets, undefined);
  await confirm(admin, draft);
  const seq = await teamMessage(chat, /please send your invoice/i);
  const card = await cardFor(
    chat.client,
    chat.room,
    await reply(chat, seq, "I do not have an invoice"),
  );
  assert.equal(card.state, "pending");
  assert.match(
    String(card.draft!.content),
    /^I do not have an invoice\n\nIn reply to this message:\n.*please send your invoice/is,
  );
  const made = await confirm(chat.client, card);
  const { user_id: adminId } = await flow.database
    .selectFrom("veo_agent_conversations")
    .select("user_id")
    .where("room_id", "=", room)
    .executeTakeFirstOrThrow();
  const told = (await toldOf(made.result!.id)).flatMap(
    (one) => one.recipientUserIds,
  );
  const { assignee_id: owner } = await flow.database
    .selectFrom("support_tickets")
    .select("assignee_id")
    .where("id", "=", made.result!.id)
    .executeTakeFirstOrThrow();
  // Whoever is given the ticket hears of it that way.
  if (owner !== adminId) assert.deepEqual(told, [adminId]);
});

await test("a reply to 'your ticket is resolved' opens that ticket again", async () => {
  const chat = await learnerChat("vu_resolved");
  const ticket = await ticketFor(chat, "The video in lesson 3 has no sound");
  ok(
    await admin.patch(`/v1/support/tickets/${ticket.id}`, {
      status: "resolved",
    }),
  );
  const seq = await teamMessage(chat, /is resolved\. Could you please check/);
  const card = await cardFor(
    chat.client,
    chat.room,
    await reply(chat, seq, "Now there is no picture either"),
  );
  assert.equal((card.draft!.target as { reopens: boolean }).reopens, true);
  await confirm(chat.client, card);
  const now = await ticketNow(ticket.id);
  assert.equal(now.status, "open");
  assert.deepEqual(now.messages, ["Now there is no picture either"]);
});

await test("a screenshot in the reply goes to the ticket too", async () => {
  const chat = await learnerChat("vu_files");
  const ticket = await ticketFor(chat, "The video in lesson 3 has no sound");
  const seq = await write(
    flow,
    chat.client,
    chat.room,
    `see #${ticket.number}`,
    [screenshot()],
  );
  const card = await cardFor(chat.client, chat.room, seq);
  assert.equal(card.draft!.attachmentCount, 1);
  await withFileDownloads(
    () => Buffer.from("a picture"),
    () => confirm(chat.client, card),
  );
  const files = await flow.database
    .selectFrom("support_attachments")
    .select(["file_name", "message_id"])
    .where("ticket_id", "=", ticket.id)
    .execute();
  assert.equal(files.length, 1);
  assert.ok(files[0]!.message_id, "it is on the new message");
  await hears(chat.client, chat.room, 0, /added that to your support ticket/);
});

test.after(() => flow.close());
