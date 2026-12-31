/**
 * Something changes while Veo is busy with it: another message of the chat is
 * edited, a help answer is withdrawn, a card is changed on another device.
 * What was written is still answered, and only what a person saw is made.
 */
import "./setup/veo-agent-env.ts";
import "./setup/flow-env.ts";

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test } from "node:test";

import { release } from "../../src/modules/veo-agent/veo-agent.jobs.repository.ts";
import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import {
  agentSaid,
  cardFor,
  cardsOf,
  hears,
  ok,
  onCard,
  openChat,
  pause,
  standInForJev,
  switchAiOn,
  write,
} from "./setup/flow-veo-agent.ts";

const flow = await startFlowApp();
test.after(() => flow.close());
const admin = await signedInAdmin(flow);
await switchAiOn(admin);

/** Runs once, while Jev reads the next message. */
let meanwhile: (() => Promise<unknown>) | null = null;
let down = false;
standInForJev(async (words) => {
  const now = meanwhile;
  meanwhile = null;
  await now?.();
  if (down) throw new Error("Jev is down");
  const question = /certificate|real person/i.test(words);
  return {
    intent: question ? "chat" : "support",
    topic: /real person/i.test(words) ? "talk_to_human" : "other",
    complete: /it is bad/i.test(words) ? "vague" : "clear",
    meaning: "real",
    blocked: "none",
    follows: /blackboard/i.test(words) ? "new_subject" : "same",
    support_kind: "problem",
    problem_category: "video",
    help: /certificate/i.test(words) ? "H1" : "none",
  };
});

async function learnerChat(label: string) {
  const learner = await signedUpLearner(flow, label);
  return { ...learner, room: await openChat(learner.client) };
}
type Chat = Awaited<ReturnType<typeof learnerChat>>;
const send = async ({ client, room }: Chat, body: string) =>
  await write(flow, client, room, body);
const edit = async ({ client, room }: Chat, seq: number, body: string) =>
  ok(await client.patch(`/v1/chat/rooms/${room}/messages/${seq}`, { body }));

test("a message is answered though an older one is edited while it is read", async () => {
  const chat = await learnerChat("mid_other");
  const older = await send(chat, "hello");
  await hears(chat.client, chat.room, 0, /help/i);
  meanwhile = async () => await edit(chat, older, "hello there");
  const seq = await send(chat, "The video in lesson 3 keeps buffering");
  const card = await cardFor(chat.client, chat.room, seq);
  assert.equal(card.state, "pending");
  await pause(500);
  assert.equal((await cardsOf(chat.client, chat.room)).length, 1);
});

test("a message edited while it is read is answered as it is now", async () => {
  const chat = await learnerChat("mid_same");
  let seq = 0;
  meanwhile = async () => {
    while (!seq) await pause(10);
    await edit(chat, seq, "The video in lesson 4 keeps buffering");
  };
  seq = await send(chat, "The video in lesson 3 keeps buffering");
  const card = await cardFor(chat.client, chat.room, seq);
  assert.match(String(card.draft!.content), /lesson 4/);
});

test("a finished job whose message changed goes back in the line, in one step", async () => {
  const chat = await learnerChat("mid_release");
  const seq = await send(chat, "The video in lesson 3 keeps buffering");
  await cardFor(chat.client, chat.room, seq);
  const token = crypto.randomUUID();
  const held = async (changes: number) =>
    await flow.database
      .updateTable("veo_agent_jobs")
      .set({
        status: "running",
        lease_token: token,
        lease_until: new Date(Date.now() + 60_000),
        changes,
      })
      .where("room_id", "=", chat.room)
      .returningAll()
      .executeTakeFirstOrThrow();
  for (let wait = 0; wait < 50; wait += 1) {
    const { status } = await flow.database
      .selectFrom("veo_agent_jobs")
      .select("status")
      .where("room_id", "=", chat.room)
      .executeTakeFirstOrThrow();
    if (status === "done") break;
    await pause(50);
  }
  const job = await held(0);
  const same = { ...job, lease_token: token };
  assert.equal(await release(flow.database, same, { status: "done" }), false);
  await held(1);
  assert.equal(await release(flow.database, same, { status: "done" }), true);
});

test("an answer withdrawn while Veo decides is not sent", async () => {
  const path = "/v1/veo-agent/help-answers";
  const text = "Open Certificates in the menu, then press Download.";
  type Answers = { answers: Array<{ id: string; version: number }> };
  ok(await admin.put("/v1/veo-agent/features/help_answers", { mode: "all" }));
  const { answers } = ok<Answers>(
    await admin.post(path, {
      question: "Where is my certificate?",
      en: text,
      hi: null,
      hinglish: null,
    }),
  );
  const { id, version } = answers[0]!;
  ok(await admin.post(`${path}/${id}/approve`, { version }));
  const chat = await learnerChat("mid_withdrawn");
  meanwhile = async () => ok(await admin.post(`${path}/${id}/withdraw`));
  const seq = await send(chat, "Where is my certificate");
  await cardFor(chat.client, chat.room, seq);
  assert.ok(!(await agentSaid(chat.client, chat.room)).includes(text));
  ok(await admin.put("/v1/veo-agent/features/help_answers", { mode: "off" }));
});

test("Confirm makes only the card that was seen", async () => {
  const chat = await learnerChat("mid_seen");
  const seq = await send(chat, "The video in lesson 3 keeps buffering");
  const card = await cardFor(chat.client, chat.room, seq);
  const { version } = card;
  const changed = ok(
    await chat.client.patch<{ card: typeof card }>(
      `/v1/veo-agent/cards/${card.id}`,
      { description: "The sound in lesson 5 is gone" },
    ),
  ).card;
  const confirm = async (seen: number) =>
    await onCard(chat.client, `${card.id}/confirm`, { version: seen });
  assert.equal((await confirm(version)).status, 409);
  assert.equal((await confirm(changed.version)).status, 200);
  const { tickets } = ok<{ tickets: Array<{ title: string }> }>(
    await chat.client.get("/v1/support/tickets"),
  );
  assert.deepEqual(
    tickets.map((ticket) => ticket.title),
    ["The sound in lesson 5 is gone"],
  );
});

test("Try again may end in a plain answer", async () => {
  const chat = await learnerChat("mid_retry");
  down = true;
  const seq = await send(chat, "Is there a real person behind the curtain");
  const card = await cardFor(chat.client, chat.room, seq);
  down = false;
  assert.equal(card.state, "failed");
  const before = (await agentSaid(chat.client, chat.room)).length;
  const after = ok(await onCard(chat.client, `${card.id}/retry`)).card;
  assert.equal(after.state, "cancelled");
  assert.ok((await agentSaid(chat.client, chat.room)).length > before);
});

test("Try again makes a request of its own of words about something else", async () => {
  const chat = await learnerChat("mid_subject");
  const first = await send(chat, "it is bad");
  const question = await cardFor(chat.client, chat.room, first);
  assert.equal(question.state, "needs_input");
  down = true;
  const seq = await send(chat, "the blackboard in lesson 7 is empty");
  const failed = await cardFor(chat.client, chat.room, seq);
  down = false;
  assert.equal(failed.state, "failed");
  const { card } = ok(await onCard(chat.client, `${failed.id}/retry`));
  assert.equal(card.state, "pending", JSON.stringify(card));
  assert.equal(card.draft!.content, "The blackboard in lesson 7 is empty");
});
