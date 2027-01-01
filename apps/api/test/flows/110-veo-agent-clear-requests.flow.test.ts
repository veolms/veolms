/**
 * What it takes for a message to Veo to become a support ticket: the words
 * must say what is wrong, whichever way they come (a message, a reply to
 * Veo's question, "Send to support", with a file or without). Veo asks two
 * questions at most, then takes a real problem as written. Text that means
 * nothing never becomes a ticket; a payment, access or sign-in problem is
 * never held back. Files stay with the request through every question.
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
  agentSaid,
  cardFor,
  cardsOf,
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
  type Picks,
} from "./setup/flow-veo-agent.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);
await switchAiOn(admin);

let down = false;
/** Vague unless it says where or what: enough for these tests. */
const asked = standInForJev((words): Picks => {
  if (down) throw new Error("Jev is down");
  const has = (pattern: RegExp) => pattern.test(words);
  return {
    intent: has(/weather/i) ? "chat" : "support",
    topic: "other",
    complete: has(/lesson 3|buffering|dark mode/i) ? "clear" : "vague",
    meaning: has(/blorp/i) ? "nonsense" : "real",
    blocked: has(/money is gone/i) ? "payment" : "none",
    follows: has(/latest reply:.*dark mode/is) ? "new_subject" : "same",
    support_kind: "problem",
    problem_category: "video",
  };
});

async function learnerChat(label: string) {
  const learner = await signedUpLearner(flow, label);
  return { ...learner, room: await openChat(learner.client) };
}
type Chat = Awaited<ReturnType<typeof learnerChat>>;

const send = async (
  { client, room }: Chat,
  body: string,
  files: Parameters<typeof write>[4] = [],
) => await cardFor(client, room, await write(flow, client, room, body, files));

const ticketsOf = async (userId: string) =>
  await flow.database
    .selectFrom("support_tickets")
    .select(["id", "content", "category", "priority"])
    .where("user_id", "=", userId)
    .execute();

await test("a vague message is asked about twice at most, then goes as written", async () => {
  const chat = await learnerChat("vctwice");
  const first = await send(chat, "help me please");
  assert.equal(first.state, "needs_input");
  const second = await send(chat, "it is not good");
  assert.equal(second.state, "needs_input", "the reply is checked too");
  assert.notEqual(second.question!.text, first.question!.text);
  const third = await send(chat, "just see it");
  assert.equal(third.state, "pending");
  assert.equal(
    third.draft!.content,
    "Help me please\nit is not good\njust see it",
  );
});

await test("a clear reply ends the questions", async () => {
  const chat = await learnerChat("vcclear");
  await send(chat, "help me please");
  const card = await send(chat, "the video in lesson 3 stops");
  assert.equal(card.state, "pending");
  assert.match(String(card.draft!.content), /Help me please\nthe video in/);
});

await test("text that means nothing never becomes a ticket, whatever is replied", async () => {
  const chat = await learnerChat("vcnoise");
  const callsBefore = asked.length;
  const first = await send(chat, "asdf");
  assert.equal(first.state, "needs_input");
  const second = await send(chat, "asdfgh");
  assert.equal(second.state, "needs_input");
  assert.equal(asked.length, callsBefore, "no AI is asked about noise");
  const before = (await agentSaid(chat.client, chat.room)).length;
  await write(flow, chat.client, chat.room, "qwerty");
  await hears(chat.client, chat.room, before, /haven't sent anything/);
  const cards = await cardsOf(chat.client, chat.room);
  assert.ok(cards.every((card) => card.kind === "ask"));
  assert.equal((await ticketsOf(chat.userId)).length, 0);
});

await test("Jev calling the words nonsense stops them the same way", async () => {
  const chat = await learnerChat("vcblorp");
  const first = await send(chat, "blorp flim");
  assert.equal(first.state, "needs_input");
  const card = await send(chat, "lesson 3 has no sound");
  assert.equal(card.state, "needs_input", "blorp is still in the words");
});

await test("noise in a reply does not spoil a real report", async () => {
  const chat = await learnerChat("vcmixed");
  await send(chat, "my class has a problem");
  await send(chat, "asdf");
  const card = await send(chat, "asdf");
  assert.equal(card.state, "pending");
  assert.equal(card.draft!.content, "My class has a problem");
});

await test("Send to support asks what is wrong before it offers a ticket", async () => {
  const chat = await learnerChat("vcsend");
  const ask = await send(chat, "what about the weather");
  assert.deepEqual(
    ask.question!.options.map((option) => option.id),
    ["support", "none"],
  );
  const next = ok(
    await onCard(chat.client, `${ask.id}/answer`, { optionId: "support" }),
  ).card;
  assert.equal(next.state, "needs_input");
  assert.deepEqual(next.question!.options, []);
  // That was the second question: what comes back is taken as written.
  const card = await send(chat, "tell them about it");
  assert.equal(card.state, "pending");
});

await test("a file does not skip the question, and is not lost by it", async () => {
  const chat = await learnerChat("vcfiles");
  const first = await send(chat, "see this", [screenshot("first.png")]);
  assert.equal(first.state, "needs_input");
  // Answered with one more picture and no words.
  const second = await send(chat, "", [screenshot("second.png")]);
  assert.equal(second.state, "needs_input");
  const card = await send(chat, "it keeps buffering");
  assert.equal(card.state, "pending");
  assert.equal(card.draft!.attachmentCount, 2);
  const made = await withFileDownloads(
    () => Buffer.from("a picture"),
    async () => ok(await onCard(chat.client, `${card.id}/confirm`)).card,
  );
  const files = await flow.database
    .selectFrom("support_attachments")
    .select("file_name")
    .where("ticket_id", "=", made.result!.id)
    .execute();
  assert.deepEqual(files.map((file) => file.file_name).sort(), [
    "first.png",
    "second.png",
  ]);
});

await test("a reply about something else closes the question and is read on its own", async () => {
  const chat = await learnerChat("vcsubject");
  const old = await send(chat, "help me please");
  const card = await send(chat, "please add a dark mode to the player");
  assert.equal(card.state, "pending");
  assert.equal(card.draft!.content, "Please add a dark mode to the player");
  const cards = await cardsOf(chat.client, chat.room);
  assert.equal(cards.find((one) => one.id === old.id)!.state, "cancelled");
  assert.equal(cards.length, 2);
});

await test("a payment or access problem is offered at once, with high priority", async () => {
  const chat = await learnerChat("vcmoney");
  for (const [words, category] of [
    ["my money is gone", "payment"],
    ["पैसे कट गए", "payment"],
    ["course nahi khul raha", "access"],
  ] as const) {
    const card = await send(chat, words);
    assert.equal(card.state, "pending", words);
    assert.equal(card.draft!.category, category, words);
    ok(await onCard(chat.client, `${card.id}/confirm`));
  }
  const tickets = await ticketsOf(chat.userId);
  assert.equal(tickets.length, 3);
  assert.ok(tickets.every((ticket) => ticket.priority === "high"));
});

await test("a payment problem gets through while Jev is down; other words can be retried", async () => {
  const chat = await learnerChat("vcdown");
  down = true;
  try {
    const card = await send(chat, "I was charged twice");
    assert.equal(card.state, "pending");
    assert.equal(card.draft!.category, "payment");
    const failed = await send(chat, "the video is buffering");
    assert.equal(failed.state, "failed");
    down = false;
    const again = ok(await onCard(chat.client, `${failed.id}/retry`)).card;
    assert.equal(again.state, "pending");
  } finally {
    down = false;
  }
});

await test("an emoji alone gets a short reply, no card", async () => {
  const chat = await learnerChat("vcemoji");
  const before = (await agentSaid(chat.client, chat.room)).length;
  await write(flow, chat.client, chat.room, "🙏");
  await hears(chat.client, chat.room, before, /You're welcome/);
  await pause(200);
  assert.equal((await cardsOf(chat.client, chat.room)).length, 0);
});

await test("a draft cannot be edited into nonsense", async () => {
  const chat = await learnerChat("vcedit");
  const card = await send(chat, "lesson 3 has no sound");
  const refused = await chat.client.patch(`/v1/veo-agent/cards/${card.id}`, {
    description: "asdf",
  });
  assert.equal(refused.status, 400);
});

await test("two devices answering one question make one draft", async () => {
  const chat = await learnerChat("vcrace");
  const ask = await send(chat, "Is the weather nice?");
  assert.ok(ask.question?.options.some((one) => one.id === "support"));
  const answers = await Promise.all(
    [1, 2, 3].map(() =>
      onCard(chat.client, `${ask.id}/answer`, { optionId: "support" }),
    ),
  );
  assert.deepEqual(answers.map((one) => one.status).sort(), [200, 409, 409]);
});

await test("a second device that answers late hears that it was answered already", async () => {
  const chat = await learnerChat("vclate");
  const ask = await send(chat, "Is the weather nice?");
  const answer = () =>
    onCard(chat.client, `${ask.id}/answer`, { optionId: "support" });
  // The card moves on to its next question, which has no such choice.
  assert.equal(ok(await answer()).card.state, "needs_input");
  assert.equal((await answer()).status, 409);
});

await test("after two questions an unclear request is offered as it is, not asked about again", async () => {
  const chat = await learnerChat("vcthird");
  assert.equal((await send(chat, "asdf")).kind, "ask");
  assert.equal((await send(chat, "qwer")).kind, "ask");
  const third = await send(chat, "Is the weather nice?");
  assert.equal(third.kind, "ticket");
  assert.equal(third.state, "pending");
});

await test("a photo stays with a question Veo cannot answer, and goes to support with it", async () => {
  const chat = await learnerChat("vcphoto");
  const before = (await agentSaid(chat.client, chat.room)).length;
  await write(flow, chat.client, chat.room, "", [screenshot("one.png")]);
  await hears(chat.client, chat.room, before, /few words/);
  // A second photo is not asked about again, and is kept too.
  const second = await write(flow, chat.client, chat.room, "", [
    screenshot("two.png"),
  ]);
  const seq = await write(
    flow,
    chat.client,
    chat.room,
    "Is this weather in lesson 3?",
  );
  let ask;
  for (let wait = 0; !ask && wait < 100; wait += 1) {
    ask = (await cardsOf(chat.client, chat.room)).find((one) => one.messageSeq);
    await pause(100);
  }
  assert.ok(ask && ask.sourceSeq < second && second < seq);
  const said = (await agentSaid(chat.client, chat.room)).slice(before);
  assert.equal(said.filter((one) => /few words/.test(one)).length, 1);
  const drafted = ok(
    await onCard(chat.client, `${ask.id}/answer`, { optionId: "support" }),
  ).card;
  assert.equal(drafted.draft!.attachmentCount, 2);
});

await test("a recording nobody can hear stays with the question it answers", async () => {
  const chat = await learnerChat("vcvoice");
  const ask = await send(chat, "The video is odd");
  assert.equal(ask.kind, "ask");
  const before = (await agentSaid(chat.client, chat.room)).length;
  await write(flow, chat.client, chat.room, "", [
    {
      kind: "audio",
      name: "voice.mp3",
      mimeType: "audio/mpeg",
      bytes: Buffer.from([0xff, 0xfb, 0x90, 0x00, 1, 2, 3, 4]),
    },
  ]);
  await hears(chat.client, chat.room, before, /type your answer/);
  const drafted = await send(chat, "It is lesson 3, buffering");
  assert.equal(drafted.kind, "ticket");
  assert.equal(drafted.draft!.attachmentCount, 1);
  assert.match(String(drafted.draft!.content), /The video is odd/);
});

await flow.close();
