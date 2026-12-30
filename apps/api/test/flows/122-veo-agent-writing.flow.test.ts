/**
 * DeepSeek words a ticket's title and summary and Veo's follow-up question,
 * once their switches are on. It only words things: what it gets has no
 * personal details, what breaks a rule or is late is not used, and a ticket
 * is made just the same without it, with the learner's own words in it.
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
  connectWriter,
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
await connectWriter(admin);

type Request = { system: string; user: string };
const sent: Request[] = [];
let answer: (request: Request) => object | Promise<object> = () => ({});
standInForJev(
  (words) => ({
    intent: "support",
    complete: /lesson/i.test(words) ? "clear" : "vague",
    meaning: "real",
    blocked: "none",
    follows: "same",
    support_kind: "problem",
    problem_category: "video",
  }),
  async (request) => {
    sent.push(request);
    return await answer(request);
  },
);

const setTo = async (mode: string) => {
  for (const feature of ["written_tickets", "written_questions"]) {
    ok(await admin.put(`/v1/veo-agent/features/${feature}`, { mode }));
  }
};
async function learnerChat(label: string) {
  const learner = await signedUpLearner(flow, label);
  return { ...learner, room: await openChat(learner.client) };
}
type Chat = Awaited<ReturnType<typeof learnerChat>>;
const ask = async (chat: Chat, body: string) =>
  await cardFor(
    chat.client,
    chat.room,
    await write(flow, chat.client, chat.room, body),
  );
const ticketsOf = async (chat: Chat) =>
  await flow.database
    .selectFrom("support_tickets")
    .select(["title", "content"])
    .where("user_id", "=", chat.userId)
    .execute();
const oneTitle = (title: string, summary?: string) => () => ({
  items: [{ id: 1, title, ...(summary ? { summary } : {}) }],
});

const LONG = `The video in lesson 3 stops after a while. ${"I closed the page, opened it again and it did the same thing. ".repeat(6)}`;

test("switched off, nothing is asked and the first words are the title", async () => {
  const chat = await learnerChat("wr_off");
  const card = await ask(chat, "the vidoe of lesson 3 is stoping");
  assert.equal(card.draft!.title, "The vidoe of lesson 3 is stoping");
  assert.equal(sent.length, 0);
});

test("tried out, nobody sees it and only how it went is noted", async () => {
  await setTo("trial");
  answer = oneTitle("Video stops in lesson 3");
  const chat = await learnerChat("wr_trial");
  const card = await ask(chat, "the vidoe of lesson 3 is stoping");
  assert.equal(card.draft!.title, "The vidoe of lesson 3 is stoping");
  let noted;
  for (let wait = 0; wait < 50 && !noted; wait += 1) {
    noted = await flow.database
      .selectFrom("veo_agent_audit")
      .select("detail")
      .where("user_id", "=", chat.userId)
      .where("action", "=", "trial")
      .executeTakeFirst();
    await pause(50);
  }
  assert.deepEqual((noted!.detail as { tickets: unknown }).tickets, [["ok"]]);
  assert.doesNotMatch(JSON.stringify(noted), /Video|vidoe/);
  await setTo("all");
});

test("a written title is on the card and on the ticket, the words stay theirs", async () => {
  answer = oneTitle("Video stops in lesson 3");
  const chat = await learnerChat("wr_title");
  const card = await ask(chat, "the vidoe of lesson 3 is stoping");
  assert.equal(card.draft!.title, "Video stops in lesson 3");
  assert.equal(card.draft!.summary, undefined);
  ok(await onCard(chat.client, `${card.id}/confirm`));
  assert.deepEqual(await ticketsOf(chat), [
    {
      title: "Video stops in lesson 3",
      content: "The vidoe of lesson 3 is stoping",
    },
  ]);
});

test("long words get a summary, with all of them below it", async () => {
  const summary = "The video in lesson 3 stops, also after opening it again.";
  answer = oneTitle("Video stops in lesson 3", summary);
  const chat = await learnerChat("wr_long");
  const card = await ask(chat, LONG);
  assert.equal(card.draft!.summary, summary);
  assert.equal(card.draft!.content, LONG.trim());
  ok(await onCard(chat.client, `${card.id}/confirm`));
  const [ticket] = await ticketsOf(chat);
  assert.equal(
    ticket!.content,
    `${summary}\n\nFull message:\n\n${LONG.trim()}`,
  );
});

test("a description they change themselves drops what was written", async () => {
  answer = oneTitle("Video stops in lesson 3", "The video stops in lesson 3.");
  const chat = await learnerChat("wr_edit");
  const card = await ask(chat, LONG);
  const edited = ok(
    await chat.client.patch<{ card: typeof card }>(
      `/v1/veo-agent/cards/${card.id}`,
      { description: "No sound in lesson 5" },
    ),
  ).card;
  assert.equal(edited.draft!.title, "No sound in lesson 5");
  assert.equal(edited.draft!.summary, undefined);
});

test("each item of a list gets its own title, asked for once", async () => {
  answer = () => ({
    items: [
      { id: 2, title: "No picture in lesson 2" },
      { id: 1, title: "No sound in lesson 1" },
    ],
  });
  const before = sent.length;
  const chat = await learnerChat("wr_list");
  await ask(chat, "- lesson 1 has no sond\n- lesson 2 has no pictre");
  const { cards } = ok<{ cards: Array<{ draft: { title: string } }> }>(
    await chat.client.get(`/v1/veo-agent/cards?roomId=${chat.room}`),
  );
  assert.deepEqual(cards.map((card) => card.draft.title).sort(), [
    "No picture in lesson 2",
    "No sound in lesson 1",
  ]);
  assert.equal(sent.length, before + 1);
});

test("personal details are gone before it reads the words", async () => {
  answer = oneTitle("Lesson 3 does not open");
  const chat = await learnerChat("wr_private");
  await ask(
    chat,
    "lesson 3 does not open, call 9876543210 or mail asha@example.com",
  );
  const { user } = sent.at(-1)!;
  assert.doesNotMatch(user, /9876543210|asha@/);
  assert.match(user, /lesson 3/i);
});

test("a text that breaks a rule is not used", async () => {
  const chat = await learnerChat("wr_rules");
  for (const [lesson, title] of [
    [3, "We will refund lesson 3 tomorrow"],
    [4, "Call [PHONE] about lesson 4"],
    [5, "Lesson 9 is broken"],
  ] as const) {
    answer = oneTitle(title);
    const card = await ask(chat, `the vidoe of lesson ${lesson} is stoping`);
    assert.equal(card.draft!.title, `The vidoe of lesson ${lesson} is stoping`);
    ok(await onCard(chat.client, `${card.id}/cancel`));
  }
});

test("the question is asked in their language, with nothing to pick from", async () => {
  answer = () => ({ question: "Kaunse course mein video ruk jata hai?" });
  const chat = await learnerChat("wr_ask");
  const card = await ask(chat, "video ruk jata hai");
  assert.equal(card.state, "needs_input");
  assert.equal(card.question!.text, "Kaunse course mein video ruk jata hai?");
  // Asking for a secret is never passed on.
  answer = () => ({ question: "What is your password?" });
  const other = await ask(await learnerChat("wr_secret"), "it does not work");
  assert.equal(other.question!.text, "What happens, and where do you see it?");
});

test("the person's calls to Veo run out for texts before they do for reading", async () => {
  answer = oneTitle("Video stops in lesson 3");
  const chat = await learnerChat("wr_limit");
  await flow.database
    .insertInto("ai_usage")
    .values(
      Array.from({ length: 14 }, () => ({
        user_id: chat.userId,
        feature: "agent.write",
        provider: "fireworks",
        model: "m",
        status: "ok" as const,
        cost_usd: "0",
      })),
    )
    .execute();
  const before = sent.length;
  const card = await ask(chat, "the vidoe of lesson 3 is stoping");
  assert.equal(card.state, "pending");
  assert.equal(card.draft!.title, "The vidoe of lesson 3 is stoping");
  assert.equal(sent.length, before);
});

// Last: after a few failures DeepSeek is left alone for a minute.
test("slow or down, the ticket is made with their own words", async () => {
  const chat = await learnerChat("wr_down");
  answer = () => new Promise(() => undefined);
  const started = Date.now();
  const card = await ask(chat, "the vidoe of lesson 3 is stoping");
  assert.ok(Date.now() - started < 8_000);
  assert.equal(card.draft!.title, "The vidoe of lesson 3 is stoping");
  answer = () => Promise.reject(new Error("down"));
  const next = await ask(chat, "the vidoe of lesson 4 is stoping");
  assert.equal(next.draft!.title, "The vidoe of lesson 4 is stoping");
  ok(await onCard(chat.client, `${next.id}/confirm`));
  assert.equal((await ticketsOf(chat)).length, 1);
});
