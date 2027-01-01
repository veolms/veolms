/**
 * What limits AI use: the month's budget, read from a running total that
 * must stay equal to the calls themselves, and how often one person may
 * call. Messages to Veo have a limit of their own, so neither uses up the
 * other's. An AI that is slow or down is tried once more, then left alone for
 * a minute by every server, and one call finds out whether it is back.
 */
import "./setup/veo-agent-env.ts";
import "./setup/flow-env.ts";

import assert from "node:assert/strict";
import { test } from "node:test";

import { createAiService } from "../../src/modules/ai/index.ts";
import {
  AiProviderError,
  type AiDecideResult,
} from "../../src/modules/ai/providers/provider.ts";
import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import {
  cardFor,
  openChat,
  standInForJev,
  switchAiOn,
  write,
} from "./setup/flow-veo-agent.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);
await switchAiOn(admin);

const jev = standInForJev(() => ({
  intent: "support",
  complete: "clear",
  meaning: "real",
  blocked: "none",
  support_kind: "problem",
  problem_category: "video",
}));

const call = (
  userId: string,
  feature: string,
  cost = "0",
  createdAt = new Date(),
) => ({
  user_id: userId,
  feature,
  provider: "typesafe",
  model: "jev-1.14.0",
  status: "ok" as const,
  cost_usd: cost,
  created_at: createdAt,
});

const monthTotals = async () =>
  Object.fromEntries(
    (
      await flow.database
        .selectFrom("ai_usage_monthly")
        .select(["cost_usd"])
        .select((eb) =>
          eb.fn<string>("to_char", ["month", eb.val("YYYY-MM")]).as("month"),
        )
        .execute()
    ).map((row) => [row.month, Number(row.cost_usd)]),
  );

test("the month's total follows calls added at once, moved, removed and undone", async () => {
  const { userId } = await signedUpLearner(flow, "ai_total");
  const may = new Date("2031-05-31T23:59:59Z");
  const june = new Date("2031-06-01T00:00:00Z");
  await Promise.all(
    Array.from({ length: 20 }, () =>
      flow.database
        .insertInto("ai_usage")
        .values(call(userId, "coding.generate", "0.5", may))
        .execute(),
    ),
  );
  await flow.database
    .insertInto("ai_usage")
    .values(call(userId, "coding.generate", "0.25", june))
    .execute();
  assert.equal((await monthTotals())["2031-05"], 10);
  assert.equal((await monthTotals())["2031-06"], 0.25);

  await flow.database
    .updateTable("ai_usage")
    .set({ created_at: may })
    .where("created_at", "=", june)
    .execute();
  assert.equal((await monthTotals())["2031-05"], 10.25);
  assert.equal((await monthTotals())["2031-06"], 0);

  await assert.rejects(
    flow.database.transaction().execute(async (trx) => {
      await trx
        .insertInto("ai_usage")
        .values(call(userId, "coding.generate", "7", may))
        .execute();
      throw new Error("undone");
    }),
  );
  assert.equal((await monthTotals())["2031-05"], 10.25);

  await flow.database
    .deleteFrom("ai_usage")
    .where("created_at", "=", may)
    .execute();
  assert.equal((await monthTotals())["2031-05"], 0);
});

test("someone who used up their other AI calls can still write to Veo", async () => {
  const { client, userId } = await signedUpLearner(flow, "ai_other");
  const room = await openChat(client);
  await flow.database
    .insertInto("ai_usage")
    .values(Array.from({ length: 20 }, () => call(userId, "coding.generate")))
    .execute();
  const seq = await write(
    flow,
    client,
    room,
    "The video in lesson 3 keeps buffering",
  );
  const card = await cardFor(client, room, seq);
  assert.equal(card.kind, "ticket");
  assert.equal(card.state, "pending");
});

test("Veo reads 20 messages in ten minutes, then nothing is sent to Jev", async () => {
  const { client, userId } = await signedUpLearner(flow, "ai_veo");
  const room = await openChat(client);
  await flow.database
    .insertInto("ai_usage")
    .values(Array.from({ length: 20 }, () => call(userId, "agent.decide")))
    .execute();
  const before = jev.length;
  const seq = await write(
    flow,
    client,
    room,
    "The colours of the site look odd to me",
  );
  const card = await cardFor(client, room, seq);
  assert.equal(card.state, "failed");
  assert.equal(jev.length, before);
});

/** The AI service with a provider that does what `act` says. */
function serviceThat(act: () => Promise<AiDecideResult>, deadlineMs = 5_000) {
  let calls = 0;
  const service = createAiService({
    database: flow.database,
    authService: { listUserDisplayNamesByIds: async () => [] },
    decisionDeadlineMs: deadlineMs,
    makeProvider: () => ({
      generateJson: () => Promise.reject(new Error("not asked for here")),
      decide: () => {
        calls += 1;
        return act();
      },
    }),
  });
  return {
    calls: () => calls,
    decide: async (userId: string) =>
      await service.decide({
        feature: "agent.decide",
        userId,
        input: [{ kind: "text", text: "The video keeps buffering" }],
        questions: {},
      }),
  };
}

const answered = async (): Promise<AiDecideResult> => ({
  answers: {},
  model: "jev-1.14.0",
  usage: {
    inputTokens: 1,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
  },
});
const busy = () =>
  Promise.reject(new AiProviderError("overloaded", "The AI is busy."));

const allWell = async () =>
  await flow.database.deleteFrom("ai_provider_health").execute();

test("a call that hangs is stopped, tried once more, and written down", async () => {
  await allWell();
  const { userId } = await signedUpLearner(flow, "ai_slow");
  const slow = serviceThat(() => new Promise(() => undefined), 50);
  await assert.rejects(slow.decide(userId), { code: "AI_NETWORK" });
  assert.equal(slow.calls(), 2);
  const written = await flow.database
    .selectFrom("ai_usage")
    .select("status")
    .where("user_id", "=", userId)
    .execute();
  assert.deepEqual(
    written.map((row) => row.status),
    ["error", "error"],
  );
});

test("a failure of a moment is not noticed; a wrong key is not tried again", async () => {
  await allWell();
  const { userId } = await signedUpLearner(flow, "ai_moment");
  let first = true;
  const once = serviceThat(() => {
    if (!first) return answered();
    first = false;
    return busy();
  });
  await once.decide(userId);
  assert.equal(once.calls(), 2);

  const refused = serviceThat(() =>
    Promise.reject(new AiProviderError("invalid_key", "Wrong key.")),
  );
  await assert.rejects(refused.decide(userId), { code: "AI_INVALID_KEY" });
  assert.equal(refused.calls(), 1);
});

test("after five failures in a row nobody calls for a minute, then one does", async () => {
  await allWell();
  const { userId } = await signedUpLearner(flow, "ai_down");
  const down = serviceThat(busy);
  for (let message = 0; message < 2; message += 1) {
    await assert.rejects(down.decide(userId), { code: "AI_OVERLOADED" });
  }
  await assert.rejects(down.decide(userId), { code: "AI_PAUSED" });
  assert.equal(down.calls(), 5);
  // Another server leaves it alone as well.
  const works = serviceThat(async () => {
    await new Promise((resolve) => setTimeout(resolve, 300));
    return await answered();
  });
  await assert.rejects(works.decide(userId), { code: "AI_PAUSED" });
  assert.equal(works.calls(), 0);

  const overAMinute = async () =>
    await flow.database
      .updateTable("ai_provider_health")
      .set({ paused_until: new Date(Date.now() - 1000) })
      .execute();
  await overAMinute();
  const tries = await Promise.allSettled(
    Array.from({ length: 5 }, () => works.decide(userId)),
  );
  assert.equal(works.calls(), 1);
  assert.equal(tries.filter((one) => one.status === "fulfilled").length, 1);
  await works.decide(userId);
  assert.equal(works.calls(), 2);
});

test.after(() => flow.close());
