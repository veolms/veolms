/**
 * What the AI gets to read of a message to Veo: the words, without e-mails,
 * phone numbers, payment numbers and sign-in codes, and nothing of a file.
 * The ticket keeps the learner's own words. A plain hello, thanks or "show
 * my tickets" is answered without the AI, and leaves a waiting question be.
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
  openChat,
  standInForJev,
  switchAiOn,
  write,
  type TestFile,
} from "./setup/flow-veo-agent.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);
await switchAiOn(admin);
const asked = standInForJev((words) => ({
  intent: "support",
  topic: "other",
  complete: /lesson/i.test(words) ? "clear" : "vague",
  meaning: "real",
  blocked: "none",
  follows: "same",
  support_kind: "problem",
  problem_category: "video",
}));

const notes: TestFile = {
  kind: "file",
  name: "asha-9876543210.txt",
  mimeType: "text/plain",
  bytes: Buffer.from("the secret words in the file"),
};

await test("the AI reads the words without personal details; the ticket keeps them", async () => {
  const { client } = await signedUpLearner(flow, "vpwords");
  const room = await openChat(client);
  const body =
    "Lesson 3 has no sound. Call 98765 43210 or asha@mail.example, my OTP is 482913, UTR 412345678901";
  const card = await cardFor(
    client,
    room,
    await write(flow, client, room, body, [notes]),
  );
  const sent = JSON.stringify(asked);
  assert.match(sent, /Lesson 3 has no sound/);
  assert.doesNotMatch(
    sent,
    /43210|asha|482913|412345678901|secret words|\.txt/,
  );
  assert.equal(card.draft!.content, body);
  assert.equal(card.draft!.attachmentCount, 1);
});

await test("a text file without words is asked about, like any file", async () => {
  const { client } = await signedUpLearner(flow, "vpfile");
  const room = await openChat(client);
  const calls = asked.length;
  await write(flow, client, room, "", [notes]);
  await hears(client, room, 0, /in a few words/);
  assert.equal(asked.length, calls);
});

await test("plain messages need no AI, and a waiting question keeps waiting", async () => {
  const { client } = await signedUpLearner(flow, "vpplain");
  const room = await openChat(client);
  const question = await cardFor(
    client,
    room,
    await write(flow, client, room, "it is not good"),
  );
  assert.equal(question.state, "needs_input");
  const calls = asked.length;
  for (const [words, reply] of [
    ["Namaste!", /how may I help you/],
    ["Thank you 🙏", /You're welcome/],
    ["show my tickets", /no open support tickets/],
    ["talk to a human", /I'm a bot, but the team reads/],
  ] as const) {
    const before = (await agentSaid(client, room)).length;
    await write(flow, client, room, words);
    await hears(client, room, before, reply);
  }
  assert.equal(asked.length, calls);
  const [still] = await cardsOf(client, room);
  assert.equal(still!.state, "needs_input");
  const card = await cardFor(
    client,
    room,
    await write(flow, client, room, "the video in lesson 3"),
  );
  assert.equal(card.draft!.content, "It is not good\nthe video in lesson 3");
});

test.after(() => flow.close());
