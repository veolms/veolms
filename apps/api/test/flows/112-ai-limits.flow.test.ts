/**
 * What limits AI use: the month's budget, read from a running total that
 * must stay equal to the calls themselves, and how often one person may
 * call. Messages to Veo have a limit of their own, so neither uses up the
 * other's.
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

test.after(() => flow.close());
