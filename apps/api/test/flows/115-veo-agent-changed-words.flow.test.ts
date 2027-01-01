/**
 * A thought sent to Veo in pieces is read as one, and a draft always says
 * what the person's messages say now: editing one makes its draft again in
 * the same card, deleting it drops the draft. What was confirmed stays.
 */
import "./setup/veo-agent-env.ts";
import "./setup/flow-env.ts";

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import {
  cardFor,
  cardsOf,
  ok,
  onCard,
  openChat,
  pause,
  standInForJev,
  switchAiOn,
  write,
  type Card,
} from "./setup/flow-veo-agent.ts";

const flow = await startFlowApp();
await switchAiOn(await signedInAdmin(flow));

const asked = standInForJev((words) => ({
  intent: "support",
  topic: "other",
  complete: /lesson|course/i.test(words) ? "clear" : "vague",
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

const send = async ({ client, room }: Chat, body: string) =>
  await write(flow, client, room, body);
const pathOf = ({ room }: Chat, seq: number) =>
  `/v1/chat/rooms/${room}/messages/${seq}`;
const edit = async (chat: Chat, seq: number, body: string) =>
  ok(await chat.client.patch(pathOf(chat, seq), { body }));
const remove = async (chat: Chat, seq: number) =>
  ok(await chat.client.delete(`${pathOf(chat, seq)}?for=everyone`));

/** Waits until a card is as expected. */
async function becomes(chat: Chat, id: string, is: (card: Card) => boolean) {
  let card: Card | undefined;
  for (let wait = 0; wait < 100; wait += 1) {
    card = (await cardsOf(chat.client, chat.room)).find((one) => one.id === id);
    if (card && is(card)) return card;
    await pause(100);
  }
  assert.fail(`the card stayed ${JSON.stringify(card)}`);
}

await test("short messages sent one after the other are read as one", async () => {
  const chat = await learnerChat("vq_pieces");
  const calls = asked.length;
  const first = await send(chat, "my course");
  await send(chat, "payment done");
  const last = await send(chat, "but still locked");
  const card = await cardFor(chat.client, chat.room, first);
  assert.equal(
    card.draft!.content,
    "My course\npayment done\nbut still locked",
  );
  assert.equal(asked.length, calls + 1, "read once");
  await pause(1500);
  assert.equal((await cardsOf(chat.client, chat.room)).length, 1);
  // Every piece belongs to the draft: without the last it says less.
  await remove(chat, last);
  await becomes(
    chat,
    card.id,
    (one) => one.draft?.content === "My course\npayment done",
  );
});

await test("a list and the message after it stay two requests", async () => {
  const chat = await learnerChat("vq_list");
  const list = await send(
    chat,
    "- lesson 1 has no sound\n- lesson 2 has no picture",
  );
  const other = await send(chat, "lesson 9 is empty");
  await cardFor(chat.client, chat.room, list);
  const card = await cardFor(chat.client, chat.room, other);
  assert.equal(card.draft!.content, "Lesson 9 is empty");
  assert.equal((await cardsOf(chat.client, chat.room)).length, 3);
});

await test("an edited message makes its draft again, in the same card", async () => {
  const chat = await learnerChat("vq_edit");
  const seq = await send(chat, "lesson 3 has no sound");
  const card = await cardFor(chat.client, chat.room, seq);
  await edit(chat, seq, "lesson 4 has no sound");
  // The old words cannot be sent any more, however quick the press.
  const early = await onCard(chat.client, `${card.id}/confirm`);
  if (early.status !== 200) assert.equal(early.status, 409);
  else
    assert.equal(early.body.data!.card.draft!.content, "Lesson 4 has no sound");
  const now = await becomes(
    chat,
    card.id,
    (one) => one.draft?.content === "Lesson 4 has no sound",
  );
  assert.equal(now.messageSeq, card.messageSeq);
  if (now.state !== "confirmed") {
    ok(await onCard(chat.client, `${card.id}/confirm`));
  }
  const tickets = await flow.database
    .selectFrom("support_tickets")
    .select("content")
    .where("user_id", "=", chat.userId)
    .execute();
  assert.deepEqual(tickets, [{ content: "Lesson 4 has no sound" }]);

  // Confirmed: a later edit changes nothing of it.
  await edit(chat, seq, "lesson 5 has no sound");
  await pause(1500);
  const [after] = await cardsOf(chat.client, chat.room);
  assert.equal(after!.state, "confirmed");
  assert.equal(after!.draft!.content, "Lesson 4 has no sound");
});

await test("a deleted message drops its draft", async () => {
  const chat = await learnerChat("vq_delete");
  const seq = await send(chat, "lesson 3 has no sound");
  const card = await cardFor(chat.client, chat.room, seq);
  await remove(chat, seq);
  await becomes(chat, card.id, (one) => one.state === "cancelled");
});

await test("editing the first message changes the draft its answers led to", async () => {
  const chat = await learnerChat("vq_answers");
  const first = await send(chat, "it is broken");
  const question = await cardFor(chat.client, chat.room, first);
  assert.equal(question.state, "needs_input");
  const second = await send(chat, "in lesson 3");
  const card = await cardFor(chat.client, chat.room, second);
  assert.equal(card.draft!.content, "It is broken\nin lesson 3");
  await edit(chat, first, "the sound is gone");
  await becomes(
    chat,
    card.id,
    (one) => one.draft?.content === "The sound is gone\nin lesson 3",
  );
});

await test("a message edited so that it says too little is asked about", async () => {
  const chat = await learnerChat("vq_vague");
  const seq = await send(chat, "lesson 3 has no sound");
  const card = await cardFor(chat.client, chat.room, seq);
  await edit(chat, seq, "it is bad");
  const asks = await becomes(
    chat,
    card.id,
    (one) => one.state === "needs_input",
  );
  assert.ok(asks.question!.text);
  await edit(chat, seq, "it is bad in lesson 3");
  await becomes(chat, card.id, (one) => one.state === "pending");
});

await test("an item taken out of a message and put back has its card again", async () => {
  const chat = await learnerChat("vq_back");
  const both = "- lesson 1 has no sound\n- lesson 2 has no picture";
  const seq = await send(chat, both);
  await cardFor(chat.client, chat.room, seq);
  const second = (await cardsOf(chat.client, chat.room)).find((card) =>
    /lesson 2/i.test(card.draft!.content as string),
  )!;
  await edit(chat, seq, "- lesson 1 has no sound");
  await becomes(chat, second.id, (one) => one.state === "cancelled");
  await edit(chat, seq, both);
  await becomes(chat, second.id, (one) => one.state === "pending");
  // One they cancelled themselves stays cancelled.
  ok(await onCard(chat.client, `${second.id}/cancel`));
  await edit(chat, seq, `${both} at all`);
  await pause(1500);
  const after = (await cardsOf(chat.client, chat.room)).find(
    (one) => one.id === second.id,
  );
  assert.equal(after!.state, "cancelled");
});

await test("at the limit, a draft of words that were edited is dropped", async () => {
  const { config } = await import("../../src/config.ts");
  const chat = await learnerChat("vq_limit");
  const seq = await send(chat, "lesson 3 has no sound");
  const card = await cardFor(chat.client, chat.room, seq);
  await flow.database
    .insertInto("veo_agent_audit")
    .values(
      Array.from({ length: config.VEO_AGENT_TURNS_PER_HOUR }, () => ({
        user_id: chat.userId,
        action: "turn",
        detail: "{}",
      })),
    )
    .execute();
  await edit(chat, seq, "lesson 4 has no sound");
  await becomes(chat, card.id, (one) => one.state === "cancelled");
  assert.equal((await onCard(chat.client, `${card.id}/confirm`)).status, 409);
});

test.after(() => flow.close());
