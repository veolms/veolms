/**
 * A team member asks Veo for a draft reply to a ticket. It is written from
 * what was said in public, approved help answers and how reports like it were
 * solved, with names and personal details taken out. Nothing is sent, and
 * only someone who may answer tickets can ask.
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
  connectWriter,
  ok,
  standInForJev,
  switchAiOn,
} from "./setup/flow-veo-agent.ts";

const flow = await startFlowApp();
test.after(() => flow.close());
const admin = await signedInAdmin(flow);
await switchAiOn(admin);
await connectWriter(admin);

const sent: string[] = [];
let reply = "Thanks for telling us. Which browser do you use?";
standInForJev(
  () => ({}),
  ({ user }) => {
    sent.push(user);
    return { reply };
  },
);

const FEATURE = "/v1/veo-agent/features/draft_replies";
const learner = await signedUpLearner(flow, "dr_learner");
const other = await signedUpLearner(flow, "dr_other");
for (const [id, name] of [
  [learner.userId, "Kavya Menon"],
  [other.userId, "Farhan Qureshi"],
] as const) {
  await flow.database
    .updateTable("users")
    .set({ display_name: name })
    .where("id", "=", id)
    .execute();
}

const report = async (client: typeof learner.client, content: string) =>
  ok<{ id: string }>(
    await client.post("/v1/support/tickets", {
      kind: "problem",
      category: "video",
      content,
    }),
    201,
  ).id;
const say = async (
  client: typeof learner.client,
  id: string,
  body: Record<string, unknown>,
) => await client.post(`/v1/support/tickets/${id}/messages`, body);
const ask = async (client: typeof learner.client, id: string) =>
  await client.post<{ reply: string }>(
    `/v1/veo-agent/tickets/${id}/draft-reply`,
  );

const solved = await report(other.client, "Video keeps buffering in lesson 7");
const ticket = await report(
  learner.client,
  "Video keeps buffering in lesson 3, call me on 9876543210. Kavya Menon",
);

const everything = async () => ({
  tickets: await flow.database
    .selectFrom("support_tickets")
    .select(["id", "status", "last_message_at", "staff_unread", "user_unread"])
    .orderBy("id")
    .execute(),
  messages: await flow.database
    .selectFrom("support_messages")
    .select(["id", "content"])
    .orderBy("id")
    .execute(),
});

test("switched off it drafts nothing, and it is for the team only", async () => {
  assert.equal((await ask(admin, ticket)).status, 403);
  assert.equal((await admin.put(FEATURE, { mode: "all" })).status, 400);
  assert.equal((await admin.put(FEATURE, { mode: "trial" })).status, 400);
  ok(await admin.put(FEATURE, { mode: "team" }));
  // Not even for their own ticket.
  assert.equal((await ask(learner.client, ticket)).status, 403);
  assert.equal(sent.length, 0);
  const info = async (client: typeof learner.client) =>
    ok<{ canDraftReplies: boolean }>(await client.get("/v1/veo-agent"))
      .canDraftReplies;
  assert.equal(await info(admin), true);
  assert.equal(await info(learner.client), false);
});

test("it is written from public words, without names or private details", async () => {
  ok(
    await say(admin, solved, {
      content:
        "Hello Farhan, choose 480p in the player's settings. Ramesh has the same.",
      status: "resolved",
    }),
    201,
  );
  ok(await say(admin, solved, { content: "He was rude", internal: true }), 201);
  ok(
    await say(admin, ticket, { content: "Secret team note", internal: true }),
    201,
  );
  const before = await everything();
  const draft = ok(await ask(admin, ticket));
  assert.equal(draft.reply, reply);
  const words = sent.at(-1)!;
  assert.match(words, /buffering in lesson 3/);
  assert.match(words, /choose 480p/);
  assert.doesNotMatch(words, /9876543210|Kavya|Menon|Farhan|Secret|rude/);
  // Nothing is sent, noted or marked by asking.
  assert.deepEqual(await everything(), before);
});

test("what a solved ticket says is no source for a claim", async () => {
  const good = reply;
  for (const wrong of [
    "Choose 480p in the settings.",
    "We have fixed it for you.",
    "You will get a refund.",
    "Please send your password.",
    "Please ask Ramesh about it.",
  ]) {
    reply = wrong;
    assert.equal((await ask(admin, ticket)).status, 422, wrong);
  }
  reply = good;
});

test("an approved answer may be used, steps and all", async () => {
  const path = "/v1/veo-agent/help-answers";
  const { answers } = ok<{ answers: Array<{ id: string; version: number }> }>(
    await admin.post(path, {
      question: "The video keeps buffering, what can I do?",
      en: "Choose 480p in the player's settings.",
      hi: null,
      hinglish: null,
    }),
  );
  const { id, version } = answers[0]!;
  reply = "Please choose 480p in the player's settings.";
  assert.equal((await ask(admin, ticket)).status, 422, "still a draft");
  ok(await admin.post(`${path}/${id}/approve`, { version }));
  assert.equal(ok(await ask(admin, ticket)).reply, reply);
});
