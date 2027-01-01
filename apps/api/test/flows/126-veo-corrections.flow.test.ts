/**
 * What the team changes on Veo's tickets is kept, and only an admin decides
 * what Veo learns from it: a short sentence with nothing personal in it,
 * which helps to pick a category and never a person. The admin's page also
 * shows how Veo does.
 */
import "./setup/veo-agent-env.ts";
import "./setup/flow-env.ts";

import assert from "node:assert/strict";
import { test } from "node:test";

import type {
  UpdateSupportTicketRequest,
  VeoCorrectionsResponse,
  VeoOverviewResponse,
} from "@veolms/contracts";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
  type FlowClient,
} from "./setup/flow-app.ts";
import {
  cardFor,
  ok,
  onCard,
  openChat,
  standInForJev,
  switchAiOn,
  write,
} from "./setup/flow-veo-agent.ts";

const flow = await startFlowApp();
test.after(() => flow.close());
const admin = await signedInAdmin(flow);
await switchAiOn(admin);

const jev = standInForJev((words) => ({
  intent: words.includes("philosophy") ? "chat" : "support",
  topic: "other",
  complete: "clear",
  meaning: "real",
  blocked: "none",
  support_kind: "problem",
  problem_category: "video",
}));

const learner = await signedUpLearner(flow, "co_learner");
const helper = await signedUpLearner(flow, "co_helper");
const colleague = await signedUpLearner(flow, "co_colleague");
for (const [id, name] of [
  [learner.userId, "Kavya Menon"],
  [helper.userId, "Asha Rao"],
  [colleague.userId, "Vikram Shah"],
] as const) {
  await flow.database
    .updateTable("users")
    .set({ display_name: name })
    .where("id", "=", id)
    .execute();
}
const roleId = crypto.randomUUID();
await flow.database
  .insertInto("roles")
  .values({ id: roleId, name: `support_${Date.now()}` })
  .execute();
for (const key of ["support.read", "support.manage"]) {
  const permission = await flow.database
    .selectFrom("permissions")
    .select("id")
    .where("permission_key", "=", key)
    .executeTakeFirstOrThrow();
  await flow.database
    .insertInto("role_permissions")
    .values({ role_id: roleId, permission_id: permission.id, effect: "allow" })
    .execute();
}
await flow.database
  .insertInto("user_roles")
  .values(
    [helper, colleague].map(({ userId }) => ({
      user_id: userId,
      role_id: roleId,
    })),
  )
  .execute();
// Every new video ticket is Asha's.
ok(
  await admin.put("/v1/support/admin/routes/video", {
    userIds: [helper.userId],
  }),
);

const PATH = "/v1/veo-agent/corrections";
const read = async () => ok(await admin.get<VeoCorrectionsResponse>(PATH));
const change = async (
  ticketId: string,
  body: UpdateSupportTicketRequest,
  client: FlowClient = helper.client,
) => ok(await client.patch(`/v1/support/tickets/${ticketId}`, body));
const review = async (
  action: "approve" | "reject" | "withdraw",
  one: { id: string; version: number },
  example?: string,
) =>
  await admin.post<VeoCorrectionsResponse>(`${PATH}/${one.id}/${action}`, {
    version: one.version,
    ...(example === undefined ? {} : { example }),
  });
const setMode = async (mode: string) =>
  ok(await admin.put("/v1/veo-agent/features/correction_examples", { mode }));

const room = await openChat(learner.client);
/** A ticket made by Veo from these words. */
async function veoTicket(words: string) {
  const seq = await write(flow, learner.client, room, words);
  const card = await cardFor(learner.client, room, seq);
  const made = ok(
    await onCard(learner.client, `${card.id}/confirm`, {
      version: card.version,
    }),
  );
  lastCard = card.id;
  return made.card.result!.id;
}
let lastCard = "";

const totals = async (days = 7) =>
  ok(
    await admin.get<VeoOverviewResponse>(`/v1/veo-agent/overview?days=${days}`),
  );
/** What other files left in the totals. */
const atStart = await totals();

test("what the team changes is one correction, and none once it is taken back", async () => {
  const ticketId = await veoTicket("The money left my bank but nothing opened");
  assert.deepEqual((await read()).waiting, []);

  await change(ticketId, { priority: "high" });
  assert.deepEqual((await read()).waiting, [], "a priority teaches nothing");

  await change(ticketId, { category: "bug" });
  await change(ticketId, {
    category: "payment",
    assigneeId: colleague.userId,
  });
  const { waiting, waitingTotal } = await read();
  assert.equal(waitingTotal, 1);
  const [one] = waiting;
  assert.equal(one?.ticket.id, ticketId);
  assert.equal(one.oldCategory, "video");
  assert.equal(one.newCategory, "payment");
  assert.deepEqual(one.owner, { from: "Asha Rao", to: "Vikram Shah" });
  assert.equal(one.changedBy, "Asha Rao");

  await change(ticketId, {
    category: "video",
    assigneeId: helper.userId,
    undo: true,
  });
  assert.deepEqual((await read()).waiting, []);
});

test("a ticket sent without Veo, or an Undo alone, is no correction", async () => {
  const { id } = ok<{ id: string }>(
    await learner.client.post("/v1/support/tickets", {
      kind: "problem",
      category: "video",
      content: "The captions are out of step",
    }),
    201,
  );
  await change(id, { category: "bug" });
  const own = await veoTicket("The screen stays black in lesson two");
  await change(own, { category: "bug", undo: true });
  assert.deepEqual((await read()).waiting, []);
});

test("only an admin sees corrections, totals, switches and help answers", async () => {
  for (const path of [
    PATH,
    "/v1/veo-agent/overview",
    "/v1/veo-agent/features",
    "/v1/veo-agent/help-answers",
  ]) {
    assert.equal((await helper.client.get(path)).status, 403, path);
    assert.equal((await learner.client.get(path)).status, 403, path);
    assert.equal((await admin.get(path)).status, 200, path);
  }
});

test("an approved example helps Veo, and nothing personal gets into it", async () => {
  const ticketId = await veoTicket(
    "Kavya Menon here, UPI took my money twice, call 98765 43210",
  );
  await change(ticketId, { category: "payment" });
  const [one] = (await read()).waiting;
  assert.ok(one);
  // What it starts from holds neither the name nor the number.
  assert.doesNotMatch(one.example, /kavya|menon|98765/i);

  for (const personal of [
    "Kavya paid twice by UPI",
    "UPI took my money twice, call 9876543210",
    "Paid twice, see https://pay.example.com/abc",
    "Paid twice, write to kavya@example.com",
  ]) {
    const refused = await review("approve", one, personal);
    assert.equal(refused.status, 400, personal);
  }
  const example = "UPI took my money twice";
  assert.equal(
    (await review("approve", { ...one, version: one.version + 1 }, example))
      .status,
    409,
  );
  const now = ok(await review("approve", one, example));
  assert.deepEqual(now.waiting, []);
  assert.equal(now.approved[0]?.example, example);
  // The ticket itself is as the team left it.
  const ticket = await flow.database
    .selectFrom("support_tickets")
    .select(["category", "assignee_id"])
    .where("id", "=", ticketId)
    .executeTakeFirstOrThrow();
  assert.deepEqual(ticket, { category: "payment", assignee_id: helper.userId });

  const asks = async (words: string) => {
    const before = jev.length;
    const seq = await write(flow, learner.client, room, words);
    await cardFor(learner.client, room, seq);
    return jev.slice(before).map((one) => one.words);
  };
  // Off until an admin switches it on.
  const [off] = await asks("UPI took my money twice again today");
  assert.doesNotMatch(off!, /payment/);
  await setMode("all");
  const [on] = await asks("UPI took my money twice since yesterday");
  assert.match(on!, /"UPI took my money twice" was a problem about: payment/);
  const [unlike] = await asks("The subtitles are too small to read");
  assert.doesNotMatch(unlike!, /was a problem about/);

  // Another category later: the example would teach the wrong one.
  await change(ticketId, { category: "access" });
  const after = await read();
  assert.deepEqual(after.approved, []);
  assert.equal(after.waiting[0]?.oldCategory, "payment");
  const [later] = await asks("UPI took my money twice this week");
  assert.doesNotMatch(later!, /was a problem about/);

  ok(await review("reject", after.waiting[0]!));
  assert.equal((await review("reject", after.waiting[0]!)).status, 409);
  await setMode("off");
});

test("a new owner alone says that the category was right", async () => {
  const ticketId = await veoTicket("The player says playback failed");
  await change(ticketId, { assigneeId: colleague.userId });
  const [one] = (await read()).waiting;
  assert.equal(one?.oldCategory, "video");
  assert.equal(one.newCategory, "video");
  assert.deepEqual(one.owner, { from: "Asha Rao", to: "Vikram Shah" });
  // Their own pick, changed by themselves, is not about Veo any more.
  ok(await review("reject", one));
  await change(ticketId, { assigneeId: helper.userId });
  assert.deepEqual((await read()).waiting, []);
});

test("nobody in between still makes it a correction of the owner", async () => {
  const ticketId = await veoTicket("The speed button does nothing at all");
  await change(ticketId, { assigneeId: null });
  assert.deepEqual((await read()).waiting, []);
  await change(ticketId, { assigneeId: colleague.userId });
  const [one] = (await read()).waiting;
  assert.deepEqual(one?.owner, { from: "Asha Rao", to: "Vikram Shah" });
  ok(await review("reject", one!));
});

test("nothing is learned from a ticket taken back, or from words that no longer fit", async () => {
  const { username } = await flow.database
    .selectFrom("users")
    .select("username")
    .where("id", "=", learner.userId)
    .executeTakeFirstOrThrow();
  const ticketId = await veoTicket("The invoice shows a wrong amount");
  await change(ticketId, { category: "payment" });
  const [one] = (await read()).waiting;
  assert.equal(
    (await review("approve", one!, `Account ${username} has a wrong invoice`))
      .status,
    400,
  );
  // The category changes in the moment an admin approves it.
  const setCategory = async (category: "payment" | "access") =>
    await flow.database
      .updateTable("support_tickets")
      .set({ category })
      .where("id", "=", ticketId)
      .execute();
  await setCategory("access");
  const example = "The invoice shows a wrong amount";
  assert.equal((await review("approve", one!, example)).status, 409);
  await setCategory("payment");
  assert.equal(ok(await review("approve", one!, example)).approved.length, 1);

  ok(await onCard(learner.client, `${lastCard}/undo`));
  const after = await read();
  assert.deepEqual([after.waiting, after.approved], [[], []]);
});

test("the totals count tickets, unanswered questions, corrections and cost", async () => {
  const before = await totals();
  assert.equal(before.unanswered, atStart.unanswered);
  // Each one an admin dealt with.
  assert.equal(before.corrections, atStart.corrections + 5);
  assert.equal(before.failed, atStart.failed);
  assert.ok(before.costUsd > atStart.costUsd);
  assert.equal(before.trialCostUsd, atStart.trialCostUsd);

  const seq = await write(
    flow,
    learner.client,
    room,
    "Which philosophy book do you like",
  );
  const offer = await cardFor(learner.client, room, seq);
  await veoTicket("The video freezes at ten seconds");
  const after = await totals(30);
  assert.equal(after.unanswered, before.unanswered + 1);
  assert.equal(after.tickets, before.tickets + 1);
  assert.equal(after.corrections, before.corrections);
  // An offer that never got into the chat was not made.
  await flow.database
    .updateTable("veo_agent_proposals")
    .set({ message_seq: null })
    .where("id", "=", offer.id)
    .execute();
  assert.equal((await totals()).unanswered, before.unanswered);

  await flow.database
    .updateTable("support_tickets")
    .set({ created_at: new Date(Date.now() - 10 * 24 * 60 * 60_000) })
    .where("veo_proposal_id", "is not", null)
    .where("user_id", "=", learner.userId)
    .execute();
  assert.equal((await totals(7)).tickets, atStart.tickets);
  assert.equal((await totals(30)).tickets, after.tickets);
  assert.equal((await admin.get("/v1/veo-agent/overview?days=9")).status, 400);
});

test("deleting a learner takes what was learned from their tickets with them", async () => {
  const ticketId = await veoTicket("The receipt has the wrong address");
  await change(ticketId, { category: "payment" });
  const [one] = (await read()).waiting;
  ok(await review("approve", one!, "A receipt has the wrong address"));
  // The team answered it, so the ticket itself stays, without the person.
  const answered = await admin.post(
    `/v1/support/tickets/${ticketId}/messages`,
    { content: "We are on it" },
  );
  assert.equal(answered.status, 201);
  const { username } = await flow.database
    .selectFrom("users")
    .select("username")
    .where("id", "=", learner.userId)
    .executeTakeFirstOrThrow();
  const deleted = await admin.post(`/v1/students/${username}/delete`, {
    studentId: learner.userId,
    confirmUsername: username,
  });
  assert.ok(deleted.status < 300);

  assert.deepEqual((await read()).approved, []);
  const { title } = await flow.database
    .selectFrom("support_tickets")
    .select("title")
    .where("id", "=", ticketId)
    .executeTakeFirstOrThrow();
  assert.equal(title, "Removed");
  const left = await flow.database
    .selectFrom("veo_agent_jobs")
    .select("id")
    .where("user_id", "=", learner.userId)
    .execute();
  assert.deepEqual(left, []);
});
