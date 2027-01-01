/**
 * When the AI cannot be reached, a learner's words are not lost: the support
 * form opens with them, and sending it ends the card, so neither Try again
 * nor sending twice makes a second ticket.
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
  screenshot,
  standInForJev,
  switchAiOn,
  withFileDownloads,
  write,
  type TestFile,
} from "./setup/flow-veo-agent.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);
await switchAiOn(admin);
let down = true;
standInForJev(() => {
  if (down) throw new Error("Jev is down");
  return {
    intent: "support",
    complete: "clear",
    meaning: "real",
    support_kind: "problem",
    problem_category: "bug",
  };
});

const WORDS = "The quiz page jumps to the top whenever I pick an answer";
type Prefill = {
  content: string;
  files: string[];
  sent: { id: string; number: number } | null;
};
type Sent = { id: string; number: number; leftOutFiles: string[] };

async function unread(label: string, files: TestFile[] = []) {
  const { client } = await signedUpLearner(flow, label);
  const room = await openChat(client);
  const card = await cardFor(
    client,
    room,
    await write(flow, client, room, WORDS, files),
  );
  assert.equal(card.state, "failed");
  const path = `/v1/veo-agent/cards/${card.id}`;
  return { client, room, card, path };
}
const form = (content: string, withFiles = false) => ({
  withFiles,
  ticket: { kind: "problem", category: "bug", content },
});
type Client = Awaited<ReturnType<typeof unread>>["client"];
const mine = async (client: Client) =>
  ok<{ tickets: Array<{ id: string; number: number }> }>(
    await client.get("/v1/support/tickets"),
  ).tickets;

// First: after a few failures the AI is left alone for a minute.
test("words the AI could read meanwhile are not in the form", async () => {
  const one = await unread("form_read");
  down = false;
  const again = ok(await onCard(one.client, `${one.card.id}/retry`)).card;
  down = true;
  assert.equal(again.state, "pending");
  assert.equal(
    (await one.client.get(`/v1/veo-agent/cards/${again.id}/support-prefill`))
      .status,
    409,
  );
  // The form was open already: it still sends, in place of the card.
  ok(
    await one.client.post(
      `/v1/veo-agent/cards/${again.id}/support-ticket`,
      form(WORDS),
    ),
    201,
  );
  assert.equal((await onCard(one.client, `${again.id}/confirm`)).status, 200);
  assert.equal((await mine(one.client)).length, 1);
});

test("the form gets their words, and only they can open it", async () => {
  const one = await unread("form_words", [screenshot("quiz.png")]);
  const prefill = ok<Prefill>(
    await one.client.get(`${one.path}/support-prefill`),
  );
  assert.deepEqual(prefill, {
    content: WORDS,
    page: null,
    files: ["quiz.png"],
    sent: null,
  });

  const { client: other } = await signedUpLearner(flow, "form_other");
  assert.equal((await other.get(`${one.path}/support-prefill`)).status, 404);
  assert.equal(
    (await other.post(`${one.path}/support-ticket`, form("Mine now"))).status,
    404,
  );
});

test("sending it makes one ticket and ends the card", async () => {
  const one = await unread("form_sent", [screenshot("quiz.png")]);
  const send = async () =>
    await one.client.post<Sent>(
      `${one.path}/support-ticket`,
      form(`${WORDS}, on my phone`, true),
    );
  // Twice at once, as two tabs would.
  const [a, b] = await withFileDownloads(
    () => Buffer.from("picture"),
    async () => await Promise.all([send(), send()]),
  );
  assert.equal(ok(a, 201).id, ok(b, 201).id);
  const tickets = await mine(one.client);
  assert.deepEqual(
    tickets.map((ticket) => ticket.id),
    [ok(a, 201).id],
  );

  const [card] = await cardsOf(one.client, one.room);
  assert.equal(card!.state, "confirmed");
  assert.equal(card!.result!.id, tickets[0]!.id);
  assert.equal(card!.draft!.content, `${WORDS}, on my phone`);
  assert.equal(card!.draft!.attachmentCount, 1);

  // Neither the card nor the form makes another one.
  down = false;
  assert.equal((await onCard(one.client, `${card!.id}/retry`)).status, 409);
  ok(await onCard(one.client, `${card!.id}/confirm`));
  assert.equal((await mine(one.client)).length, 1);
  down = true;
  assert.deepEqual(
    ok<Prefill>(await one.client.get(`${one.path}/support-prefill`)).sent,
    { id: tickets[0]!.id, number: tickets[0]!.number },
  );
});

test("a file that cannot be read is named, and the report still goes", async () => {
  const one = await unread("form_file", [screenshot("lost.png")]);
  const sent = await withFileDownloads(
    () => null,
    async () =>
      ok<Sent>(
        await one.client.post(`${one.path}/support-ticket`, form(WORDS, true)),
        201,
      ),
  );
  assert.deepEqual(sent.leftOutFiles, ["lost.png"]);
});

test.after(() => flow.close());
