/**
 * Help answers: only what an admin approved is ever sent, word for word, and
 * Veo then asks if it solved the problem. If not, a ticket that already
 * holds the conversation is offered.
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
  standInForJev,
  switchAiOn,
  write,
  type Card,
} from "./setup/flow-veo-agent.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);
await switchAiOn(admin);
const asked = standInForJev((words) => {
  const report = /locked|broken/.test(words);
  return {
    intent: report ? "support" : "chat",
    topic: /certificate/i.test(words) ? "certificates" : "other",
    complete: "clear",
    meaning: "real",
    blocked: "none",
    follows: /wallpaper/.test(words) ? "new_subject" : "same",
    support_kind: "problem",
    problem_category: "access",
    help: /certificate/i.test(words) ? "H1" : "none",
    language: /kahan/.test(words) ? "hinglish" : "english",
  };
});

type Answer = {
  id: string;
  draft: { question: string; en: string };
  approved: boolean;
  changed: boolean;
  version: number;
};
const PATH = "/v1/veo-agent/help-answers";
const text = (en: string, more: object = {}) => ({
  question: "Where is my certificate?",
  en,
  hi: null,
  hinglish: null,
  ...more,
});
const first = (response: Parameters<typeof ok<{ answers: Answer[] }>>[0]) =>
  ok<{ answers: Answer[] }>(response).answers[0]!;
const now = async () => first(await admin.get(PATH));

async function learnerChat(label: string) {
  const learner = await signedUpLearner(flow, label);
  return { ...learner, room: await openChat(learner.client) };
}
type Chat = Awaited<ReturnType<typeof learnerChat>>;
const ask = async (chat: Chat, body: string): Promise<Card> =>
  await cardFor(
    chat.client,
    chat.room,
    await write(flow, chat.client, chat.room, body),
  );
const press = async (chat: Chat, card: Card, optionId: string) =>
  ok(await onCard(chat.client, `${card.id}/answer`, { optionId })).card;

const APPROVED = "Open Certificates in the menu, then press Download.";

test("only admins see and write help answers", async () => {
  const { client } = await signedUpLearner(flow, "help_outsider");
  assert.equal((await client.get(PATH)).status, 403);
  assert.equal((await client.post(PATH, text("Mine"))).status, 403);
});

test("a draft is not sent: the question is offered to the team", async () => {
  ok(await admin.put("/v1/veo-agent/features/help_answers", { mode: "all" }));
  const draft = first(await admin.post(PATH, text(APPROVED)));
  assert.equal(draft.approved, false);

  const chat = await learnerChat("help_draft");
  const card = await ask(chat, "Where is my certificate");
  assert.match(card.question!.text, /I don't have an answer for that/);
  // Nor is the answer that used to be built in.
  assert.ok(
    (await agentSaid(chat.client, chat.room)).every(
      (one) => !/certificates\b.*Open one|Download/s.test(one),
    ),
  );
  assert.ok(!asked.at(-1)!.questions.includes("help"));
});

test("an approved answer is sent word for word, then asked about", async () => {
  const draft = await now();
  const approved = first(
    await admin.post(`${PATH}/${draft.id}/approve`, { version: draft.version }),
  );
  assert.equal(approved.approved, true);

  const chat = await learnerChat("help_approved");
  const card = await ask(chat, "Where is my certificate");
  const said = await agentSaid(chat.client, chat.room);
  assert.equal(said.at(-2), APPROVED);
  assert.equal(card.question!.text, "Did this solve it?");
  await press(chat, card, "solved");
  assert.match(
    (await agentSaid(chat.client, chat.room)).at(-1)!,
    /Good to hear/,
  );
  assert.equal((await cardsOf(chat.client, chat.room)).length, 0);
});

test("an edit waits for approval, and a stale approval is refused", async () => {
  const before = await now();
  const edited = first(
    await admin.put(`${PATH}/${before.id}`, {
      version: before.version,
      draft: text("Not read by anyone yet."),
    }),
  );
  assert.deepEqual([edited.approved, edited.changed], [true, true]);
  assert.equal(
    (
      await admin.post(`${PATH}/${before.id}/approve`, {
        version: before.version,
      })
    ).status,
    409,
  );
  const chat = await learnerChat("help_edited");
  await ask(chat, "Where is my certificate");
  assert.equal((await agentSaid(chat.client, chat.room)).at(-2), APPROVED);
});

test("it did not help: a ticket that holds the conversation is offered", async () => {
  const chat = await learnerChat("help_stuck");
  const card = await ask(chat, "Where is my certificate");
  const ticket = await press(chat, card, "stuck");
  assert.equal(ticket.kind, "ticket");
  assert.equal(ticket.state, "pending");
  for (const part of [
    /Where is my certificate/,
    /press Download/,
    /not solve/,
  ]) {
    assert.match(String(ticket.draft?.content), part);
  }
  const done = ok(await onCard(chat.client, `${ticket.id}/confirm`)).card;
  assert.ok(done.result);
});

test("the answer to 'did this solve it' may be typed", async () => {
  const yes = await learnerChat("help_yes");
  await ask(yes, "Where is my certificate");
  const before = (await agentSaid(yes.client, yes.room)).length;
  await write(flow, yes.client, yes.room, "Haan, ho gaya!");
  await hears(yes.client, yes.room, before, /Good to hear/);
  assert.equal((await cardsOf(yes.client, yes.room)).length, 0);

  const no = await learnerChat("help_no");
  await ask(no, "Where is my certificate");
  const plain = await ask(no, "no it didn't work");
  assert.match(String(plain.draft?.content), /press Download/);

  const more = await learnerChat("help_more");
  await ask(more, "Where is my certificate");
  const told = await ask(more, "The download button is locked for me");
  assert.equal(told.kind, "ticket");
  assert.match(String(told.draft?.content), /Where is my certificate/);
  assert.match(String(told.draft?.content), /button is locked for me/);

  // Something else: the question closes, and nothing of it is sent along.
  const other = await learnerChat("help_other");
  await ask(other, "Where is my certificate");
  const next = await ask(other, "The wallpaper of the page is broken");
  assert.doesNotMatch(String(next.draft?.content), /certificate/);
});

test("the answer is in the language of the question, if there is one", async () => {
  const before = await now();
  const saved = first(
    await admin.put(`${PATH}/${before.id}`, {
      version: before.version,
      draft: text(APPROVED, {
        hi: "मेन्यू में Certificates खोलें।",
        hinglish: "Menu mein Certificates kholo.",
      }),
    }),
  );
  ok(
    await admin.post(`${PATH}/${saved.id}/approve`, { version: saved.version }),
  );
  const chat = await learnerChat("help_language");
  await ask(chat, "Mera certificate kahan hai");
  const said = await agentSaid(chat.client, chat.room);
  assert.equal(said.at(-2), "Menu mein Certificates kholo.");
  assert.match(said.at(-1)!, /solve hui/);
  await ask(chat, "मेरा certificate कहाँ है");
  assert.match((await agentSaid(chat.client, chat.room)).at(-2)!, /खोलें/);
});

test("a withdrawn answer is not sent any more; the built-in ones start as drafts", async () => {
  const { id } = await now();
  assert.equal(
    first(await admin.post(`${PATH}/${id}/withdraw`)).approved,
    false,
  );
  const chat = await learnerChat("help_withdrawn");
  const card = await ask(chat, "Where is my certificate");
  assert.match(card.question!.text, /I don't have an answer/);

  const { answers } = ok<{ answers: Answer[] }>(
    await admin.post(`${PATH}/starters`),
  );
  assert.equal(answers.length, 7);
  assert.ok(answers.every((one) => !one.approved));
  // Added once.
  assert.equal(
    ok<{ answers: Answer[] }>(await admin.post(`${PATH}/starters`)).answers
      .length,
    7,
  );
  assert.equal(
    ok<{ answers: Answer[] }>(await admin.delete(`${PATH}/${id}`)).answers
      .length,
    6,
  );
});

test.after(() => flow.close());
