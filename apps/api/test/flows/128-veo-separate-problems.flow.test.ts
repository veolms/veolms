/**
 * One report stays one: numbered steps never become several tickets. A
 * message with separate problems makes a card for each, says so on every
 * card, and is put back together with one press while nothing was made.
 * Where only the words tell, Jev decides, once its switch is on.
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
  screenshot,
  standInForJev,
  switchAiOn,
  write,
  type Card,
  type Picks,
  type TestFile,
} from "./setup/flow-veo-agent.ts";

type Shown = Card & { group?: { number: number; of: number } };

const flow = await startFlowApp();
test.after(() => flow.close());
const admin = await signedInAdmin(flow);
await switchAiOn(admin);

/** What it says of the parts of a message. */
let parts: Picks = {};
const jev = standInForJev((words) => ({
  intent: "support",
  topic: "other",
  complete: "clear",
  meaning: "real",
  blocked: "none",
  support_kind: "problem",
  problem_category: /refund/i.test(words) ? "payment" : "video",
  ...parts,
}));
const setMode = async (mode: string) =>
  ok(await admin.put("/v1/veo-agent/features/separate_problems", { mode }));

async function chatOf(name: string) {
  const { client, userId } = await signedUpLearner(flow, name);
  const room = await openChat(client);
  return {
    client,
    userId,
    room,
    async say(words: string, files: TestFile[] = []) {
      const seq = await write(flow, client, room, words, files);
      await cardFor(client, room, seq);
      for (let wait = 0; wait < 100; wait += 1) {
        const cards = (await this.open()).filter(
          (card) => card.sourceSeq === seq,
        );
        // Every card of the message is in the chat by now.
        if (cards.every(({ messageSeq }) => messageSeq !== null)) return cards;
        await pause(50);
      }
      assert.fail("not every card was written");
    },
    async open() {
      const cards = (await cardsOf(client, room)) as Shown[];
      return cards
        .filter(({ state }) => ["pending", "needs_input"].includes(state))
        .sort((a, b) => a.messageSeq! - b.messageSeq!);
    },
    async becomes(count: number) {
      for (let wait = 0; wait < 100; wait += 1) {
        const cards = await this.open();
        if (cards.length === count) return cards;
        await pause(100);
      }
      assert.fail(`never ${count} cards`);
    },
  };
}
const contents = (cards: Shown[]) =>
  cards.map(({ draft }) => (draft as { content: string }).content);
const STEPS =
  "The certificate does not open.\nSteps:\n1. Open the course\n2. Press Certificate\n3. The page stays blank";
/** The chat takes the same words only so often. */
const two = (lesson: number) =>
  `Lesson ${lesson} has no sound at all.\n\nMy refund for the old course has not come.`;

test("a report with numbered steps is one ticket with all its words", async () => {
  await setMode("off");
  const chat = await chatOf("sp_steps");
  const cards = await chat.say(STEPS);
  assert.deepEqual(contents(cards), [STEPS]);
  assert.equal(cards[0]!.group, undefined);
});

test("a list of problems is split, and says so before Confirm", async () => {
  const chat = await chatOf("sp_list");
  const cards = await chat.say(
    "I have two problems:\n- lesson 3 has no sound\n- my refund has not come",
    [screenshot()],
  );
  assert.deepEqual(
    cards.map(({ group }) => group),
    [
      { number: 1, of: 2 },
      { number: 2, of: 2 },
    ],
  );
  const files = cards.map(
    ({ draft }) => (draft as { attachmentCount: number }).attachmentCount,
  );
  assert.deepEqual(files, [1, 0], "the files go with the first");
  // Each is confirmed on its own.
  ok(await onCard(chat.client, `${cards[1]!.id}/confirm`));
  assert.equal((await chat.open()).length, 1);
  const kept = await onCard(chat.client, `${cards[0]!.id}/keep-together`);
  assert.equal(kept.status, 409, "one is a ticket already");
  assert.equal((await chat.open()).length, 1);
});

test("Keep together makes one card of them, and it stays one", async () => {
  const chat = await chatOf("sp_keep");
  const text =
    "I have two problems:\n- lesson 3 has no sound\n- lesson 4 has none";
  const [first, second] = await chat.say(text, [screenshot()]);
  // Someone else's cards cannot be joined.
  const other = await chatOf("sp_other");
  assert.equal(
    (await onCard(other.client, `${first!.id}/keep-together`)).status,
    404,
  );
  ok(await onCard(chat.client, `${second!.id}/keep-together`));
  const [one] = await chat.becomes(1);
  assert.equal(one!.id, first!.id);
  assert.equal(one!.group, undefined);
  assert.match(contents([one!])[0]!, /lesson 3[\s\S]*lesson 4/);
  assert.equal((one!.draft as { attachmentCount: number }).attachmentCount, 1);

  const edited = await chat.client.patch(
    `/v1/chat/rooms/${chat.room}/messages/${first!.sourceSeq}`,
    { body: `${text}\n- lesson 5 too` },
  );
  assert.equal(edited.status, 200, JSON.stringify(edited.body));
  for (let wait = 0; wait < 100; wait += 1) {
    const now = await chat.open();
    if (/lesson 5/.test(contents(now)[0] ?? "")) {
      assert.equal(now.length, 1);
      return;
    }
    await pause(100);
  }
  assert.fail("the edit was not read");
});

test("two problems in plain words: only with the switch, and only when sure", async () => {
  const chat = await chatOf("sp_words");
  parts = { part_2: "separate" };
  const before = jev.length;
  assert.deepEqual(contents(await chat.say(two(1))), [two(1)]);
  assert.ok(
    jev.slice(before).every(({ questions }) => !questions.includes("part_2")),
  );

  await setMode("all");
  const split = await chat.say(two(2));
  assert.deepEqual(contents(split), two(2).split("\n\n"));
  assert.deepEqual(
    split.map(({ draft }) => (draft as { category: string }).category),
    ["video", "payment"],
  );
  assert.equal(split[0]!.group!.of, 2);

  for (const [index, said] of ["same", "unclear"].entries()) {
    const words = two(3 + index);
    parts = { part_2: said };
    assert.deepEqual(contents(await chat.say(words)), [words], said);
  }
  // Steps are never asked about.
  parts = { part_2: "separate", part_3: "separate" };
  assert.equal((await chat.say(STEPS)).length, 1);
});

test("tested silently, the split is only noted", async () => {
  await setMode("trial");
  parts = { part_2: "separate" };
  const chat = await chatOf("sp_trial");
  assert.deepEqual(contents(await chat.say(two(1))), [two(1)]);
  for (let wait = 0; wait < 50; wait += 1) {
    const noted = await flow.database
      .selectFrom("veo_agent_audit")
      .select("detail")
      .where("user_id", "=", chat.userId)
      .where("action", "=", "split")
      .execute();
    if (noted.length > 0) {
      assert.deepEqual(noted, [
        { detail: { parts: 2, separate: 2, trial: true } },
      ]);
      return;
    }
    await pause(100);
  }
  assert.fail("nothing was noted");
});

test("at the day's limit nothing is put together, and nothing is lost", async () => {
  const chat = await chatOf("sp_limit");
  const [first] = await chat.say(
    "I have two problems:\n- lesson 8 has no sound\n- lesson 9 has none",
  );
  const earlier = new Date(Date.now() - 2 * 3_600_000);
  await flow.database
    .insertInto("veo_agent_audit")
    .values(
      Array.from({ length: 200 }, () => ({
        user_id: chat.userId,
        room_id: chat.room,
        action: "turn",
        at: earlier,
      })),
    )
    .execute();
  const refused = await onCard(chat.client, `${first!.id}/keep-together`);
  assert.equal(refused.status, 429);
  assert.equal((await chat.open()).length, 2);
});
