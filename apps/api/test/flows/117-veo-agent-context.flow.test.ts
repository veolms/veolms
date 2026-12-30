/**
 * What Jev sees beside a message, by the switches an admin sets: recent
 * messages and the person's own tickets. All start off; a part being tried
 * out only notes what it would have done.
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
  ok,
  onCard,
  openChat,
  pause,
  standInForJev,
  switchAiOn,
  write,
} from "./setup/flow-veo-agent.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);
await switchAiOn(admin);
const asked = standInForJev((words) => ({
  intent: "support",
  topic: "other",
  complete: "clear",
  meaning: "real",
  blocked: "none",
  support_kind: "problem",
  problem_category: "video",
  ticket: words.startsWith("The same lesson") ? "T1" : "none",
}));

type Features = { features: Array<{ id: string; mode: string }> };
const switchTo = async (mode: string, ...features: string[]) => {
  for (const feature of features) {
    ok(await admin.put(`/v1/veo-agent/features/${feature}`, { mode }));
  }
};

/** A learner who has sent one ticket about a lesson's video. */
async function learnerWithTicket(label: string) {
  const learner = await signedUpLearner(flow, label);
  const room = await openChat(learner.client);
  const send = async (body: string) =>
    await cardFor(
      learner.client,
      room,
      await write(flow, learner.client, room, body),
    );
  const first = await send(`The video of lesson ${label} stops at minute two`);
  const { card } = ok(await onCard(learner.client, `${first.id}/confirm`));
  return { ...learner, room, send, ticket: card.result! };
}

const trialsOf = async (roomId: string) => {
  for (let wait = 0; wait < 50; wait += 1) {
    const rows = await flow.database
      .selectFrom("veo_agent_audit")
      .select("detail")
      .where("room_id", "=", roomId)
      .where("action", "=", "trial")
      .execute();
    if (rows.length > 0) return rows.map((row) => row.detail);
    await pause(100);
  }
  assert.fail("nothing was tried out");
};

test("the switches start off, and only an admin sees or sets them", async () => {
  const learner = await signedUpLearner(flow, "switches");
  assert.equal(
    (await learner.client.get("/v1/veo-agent/features")).status,
    403,
  );
  assert.equal(
    (
      await learner.client.put("/v1/veo-agent/features/history", {
        mode: "all",
      })
    ).status,
    403,
  );
  const { features } = ok<Features>(await admin.get("/v1/veo-agent/features"));
  assert.ok(features.length > 0);
  assert.ok(features.every((one) => one.mode === "off"));
  assert.equal(
    (await admin.put("/v1/veo-agent/features/history", { mode: "some" }))
      .status,
    400,
  );
  assert.equal(
    (await admin.put("/v1/veo-agent/features/no_such", { mode: "all" })).status,
    400,
  );
});

test("switched off, only the message itself is read", async () => {
  const learner = await learnerWithTicket("off");
  const card = await learner.send("The same lesson stops again");
  assert.equal(card.draft?.target, undefined);
  assert.doesNotMatch(asked.at(-1)!.words, /Earlier in this chat|minute two/);
  assert.ok(!asked.at(-1)!.questions.includes("ticket"));
});

test("tried out, the answer stays the same and the difference is noted", async () => {
  await switchTo("trial", "history", "ticket_matching");
  const learner = await learnerWithTicket("trial");
  const card = await learner.send("The same lesson stops again");
  assert.equal(card.draft?.target, undefined);
  const notes = JSON.stringify(await trialsOf(learner.room));
  assert.match(notes, new RegExp(`"ticket":${learner.ticket.number}\\b`));
  // What they wrote is not in the record.
  assert.doesNotMatch(notes, /lesson/);
});

test("switched on for the team, learners do not have it", async () => {
  await switchTo("team", "history", "ticket_matching");
  const learner = await learnerWithTicket("team");
  const card = await learner.send("The same lesson stops again");
  assert.equal(card.draft?.target, undefined);
  assert.ok(!asked.at(-1)!.questions.includes("ticket"));
});

test("switched on, the same problem is added to the ticket it is about", async () => {
  await switchTo("all", "history", "ticket_matching");
  const other = await learnerWithTicket("another");
  const learner = await learnerWithTicket("on");
  await learner.send("My number is 98765 43210, the sound is missing");
  const card = await learner.send("The same lesson stops again");
  const { words } = asked.at(-1)!;
  assert.match(words, /Earlier in this chat/);
  assert.match(words, /Person: My number is \[PHONE\], the sound is missing/);
  assert.doesNotMatch(words, /98765|lesson another/);

  assert.deepEqual(card.draft?.target, {
    number: learner.ticket.number,
    path: `/support/${learner.ticket.id}`,
    reopens: false,
  });
  assert.notEqual(learner.ticket.number, other.ticket.number);

  // It was something else after all: a new ticket, of the kind it was read as.
  const edited = await learner.client.patch<{ card: typeof card }>(
    `/v1/veo-agent/cards/${card.id}`,
    { newTicket: true },
  );
  const { draft } = ok(edited).card;
  assert.equal(draft?.target, undefined);
  assert.equal(draft?.category, "video");
  assert.deepEqual(draft?.unsure, []);
});

test.after(() => flow.close());
