/**
 * What the team tells Veo becomes a task. A bug the team reports is work
 * for a developer, not a support ticket. A task that names nobody goes to
 * the owner of its area, to the backup while the owner is away, and to
 * nobody (admins are told) when neither is there. A person or a day is used
 * only when the words clearly say one; else Veo asks, twice at most.
 */
import "./setup/veo-agent-env.ts";
import "./setup/flow-env.ts";

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test, type TestContext } from "node:test";

import { grantPlatformRole } from "@veolms/database";

import { SYSTEM_ROLES } from "../../../../packages/database/src/seed/rbac.ts";
import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
  type FlowClient,
} from "./setup/flow-app.ts";
import { FLOW_ADMIN } from "./setup/flow-fixtures.ts";
import {
  cardFor,
  cardsOf,
  ok,
  onCard,
  openChat,
  pause,
  standInForJev,
  switchAiOn,
  write,
  type Card,
} from "./setup/flow-veo-agent.ts";

const flow = await startFlowApp();
test.after(() => flow.close());
const admin = await signedInAdmin(flow);
await switchAiOn(admin);

/** Reads like Jev would: a report of what is broken, or an order. */
const jev = standInForJev((words) => {
  const order = /^(?:task|please|assign|add|update|ask|remind)\b/i.test(words);
  return {
    intent: order ? "task" : "support",
    topic: "other",
    complete: "clear",
    meaning: "real",
    blocked: "none",
    support_kind: "problem",
    problem_category: /refund/i.test(words) ? "payment" : "bug",
    task_category: /slides/i.test(words) ? "content" : "bug",
  };
});

const ishita = await signedUpLearner(flow, "tt_ishita");
const mark = await signedUpLearner(flow, "tt_mark");
const devendra = await signedUpLearner(flow, "tt_devendra");
const learner = await signedUpLearner(flow, "tt_learner");
const team = [ishita, mark, devendra];
for (const [person, name] of [
  [ishita, "Ishita Kulkarni"],
  [mark, "Mark Taylor"],
  [devendra, "Devendra Pillai"],
] as const) {
  await flow.database
    .updateTable("users")
    .set({ display_name: name })
    .where("id", "=", person.userId)
    .execute();
  await grantPlatformRole(flow.database, {
    userId: person.userId,
    roleId: SYSTEM_ROLES.instructor.id,
  });
}
const giveRole = async (
  name: string,
  keys: string[],
  people: Array<{ userId: string }>,
) => {
  const roleId = crypto.randomUUID();
  await flow.database
    .insertInto("roles")
    .values({ id: roleId, name: `${name}_${Date.now()}` })
    .execute();
  for (const key of keys) {
    const permission = await flow.database
      .selectFrom("permissions")
      .select("id")
      .where("permission_key", "=", key)
      .executeTakeFirstOrThrow();
    await flow.database
      .insertInto("role_permissions")
      .values({
        role_id: roleId,
        permission_id: permission.id,
        effect: "allow",
      })
      .execute();
  }
  await flow.database
    .insertInto("user_roles")
    .values(people.map(({ userId }) => ({ user_id: userId, role_id: roleId })))
    .execute();
};
await giveRole("support", ["support.read", "support.manage"], team);
await flow.database.deleteFrom("support_routes").execute();

const owners = async (category: string, userIds: string[], backupId?: string) =>
  ok(
    await admin.put(`/v1/support/admin/routes/${category}`, {
      userIds,
      ...(backupId ? { backupId } : {}),
    }),
  );
const setAway = async (userId: string, isAway: boolean) =>
  ok(await admin.put(`/v1/support/admin/away/${userId}`, { away: isAway }));
/** Away for this one test, and back after it, also when it fails. */
const awayDuring = async (t: TestContext, userId: string) => {
  t.after(() => setAway(userId, false));
  await setAway(userId, true);
};

const rooms = new Map<FlowClient, string>();
for (const { client } of [ishita, learner]) {
  rooms.set(client, await openChat(client));
}
const say = async (words: string, client: FlowClient = ishita.client) => {
  const room = rooms.get(client)!;
  return await cardFor(client, room, await write(flow, client, room, words));
};
type TaskDraft = {
  title: string;
  description: string;
  assignee: { id: string } | null;
  assignedAs?: string;
  category: string;
  dueOn: string | null;
  unsure: string[];
};
const taskOn = (card: Card) => {
  assert.equal(card.kind, "task", JSON.stringify(card));
  assert.equal(card.state, "pending", JSON.stringify(card.question));
  return card.draft as unknown as TaskDraft;
};
const answer = async (card: Card, optionId: string) =>
  ok(await onCard(ishita.client, `${card.id}/answer`, { optionId })).card;
const changed = async (card: Card) =>
  (await cardsOf(ishita.client, card.roomId)).find(({ id }) => id === card.id)!;
/** The question is settled by what they write next. */
async function writeAnswer(card: Card, words: string) {
  await write(flow, ishita.client, card.roomId, words);
  for (let wait = 0; wait < 100; wait += 1) {
    const now = (await cardsOf(ishita.client, card.roomId)).find(
      (one) =>
        one.messageSeq !== null &&
        one.messageSeq > card.messageSeq! &&
        one.state !== "working",
    );
    if (now) return now;
    await pause(100);
  }
  assert.fail("the answer was not read");
}

test("a bug from the team is a task; from a learner it is a ticket", async () => {
  await owners("bug", [devendra.userId]);
  const words = "The certificate page shows a blank screen after the test";
  const card = await say(words);
  const draft = taskOn(card);
  assert.equal(draft.category, "bug");
  assert.equal(
    draft.assignee?.id,
    devendra.userId,
    "the area's owner, not Ishita",
  );
  assert.equal(draft.assignedAs, "owner");
  assert.equal(draft.dueOn, null);

  const { result } = ok(await onCard(ishita.client, `${card.id}/confirm`)).card;
  assert.match(result!.path, /^\/tasks\/\d+$/);
  const { task } = ok<{
    task: { assignee: { id: string }; createdBy: { id: string } };
  }>(await ishita.client.get(`/v1/tasks/${result!.id}`));
  assert.equal(task.assignee.id, devendra.userId);
  assert.equal(task.createdBy.id, ishita.userId);
  const tickets = await flow.database
    .selectFrom("support_tickets")
    .select("id")
    .where("user_id", "=", ishita.userId)
    .execute();
  assert.equal(tickets.length, 0);

  assert.equal((await say(words, learner.client)).kind, "ticket");
});

test("the team still gets a ticket when it asks for one, or for other areas", async () => {
  const asked = await say(
    "Raise a support ticket: the certificate page is blank for a learner",
  );
  assert.equal(asked.kind, "ticket", JSON.stringify(asked));
  const refund = await say("My refund has not come for two weeks now");
  assert.equal(refund.kind, "ticket", JSON.stringify(refund));
});

test("words that look like a name or a day are neither", async () => {
  // "dark" was taken for Mark, and "24/7" for 24 July.
  const dark = taskOn(
    await say("Add a dark theme to the player, support must be there 24/7"),
  );
  assert.equal(dark.assignee?.id, devendra.userId);
  assert.equal(dark.assignedAs, "owner");
  assert.equal(dark.dueOn, null);
  assert.match(dark.title, /dark theme/);
  const broken = taskOn(
    await say("The dark theme is broken since Monday, marks are not shown"),
  );
  assert.equal(broken.assignee?.id, devendra.userId);
  assert.equal(broken.dueOn, null);
});

test("a person who is named gets it, whoever owns the area", async () => {
  const draft = taskOn(await say("Task for Mark: fix the search box tomorrow"));
  assert.equal(draft.assignee?.id, mark.userId);
  assert.equal(draft.assignedAs, undefined);
  assert.match(draft.dueOn ?? "", /^\d{4}-\d{2}-\d{2}$/);
  const mine = taskOn(await say("Remind me to check the search box"));
  assert.equal(mine.assignee?.id, ishita.userId);
});

test("the backup gets it while the owner is away; a new area, a new owner", async (t) => {
  await owners("bug", [devendra.userId], mark.userId);
  await owners("content", [ishita.userId]);
  await awayDuring(t, devendra.userId);
  const card = await say("Please fix the broken footer links");
  const draft = taskOn(card);
  assert.equal(draft.assignee?.id, mark.userId);
  assert.equal(draft.assignedAs, "backup");

  const edited = ok<{ card: Card }>(
    await ishita.client.patch(`/v1/veo-agent/cards/${card.id}`, {
      category: "content",
    }),
  ).card;
  assert.equal(taskOn(edited).assignee?.id, ishita.userId);
  assert.equal(taskOn(edited).assignedAs, "owner");
  const picked = ok<{ card: Card }>(
    await ishita.client.patch(`/v1/veo-agent/cards/${card.id}`, {
      assigneeId: mark.userId,
    }),
  ).card;
  assert.equal(taskOn(picked).assignedAs, undefined);
  const kept = ok<{ card: Card }>(
    await ishita.client.patch(`/v1/veo-agent/cards/${card.id}`, {
      category: "bug",
    }),
  ).card;
  assert.equal(taskOn(kept).assignee?.id, mark.userId, "chosen by hand");
});

test("an owner who left meanwhile does not get it by Confirm", async (t) => {
  const card = await say("Please fix the slow dashboard charts");
  assert.equal(taskOn(card).assignee?.id, devendra.userId);
  await awayDuring(t, devendra.userId);
  const refused = await onCard(ishita.client, `${card.id}/confirm`);
  assert.equal(refused.status, 409);
  assert.equal(
    (refused.body.error as { code: string }).code,
    "VEO_TASK_OWNER_CHANGED",
  );
  const now = await changed(card);
  assert.equal(taskOn(now).assignee?.id, mark.userId);
  assert.equal(taskOn(now).assignedAs, "backup");
  const made = ok(
    await onCard(ishita.client, `${card.id}/confirm`, { version: now.version }),
  ).card;
  assert.equal(made.state, "confirmed");
});

test("with nobody there it is made for nobody, and admins are told", async (t) => {
  const settingsAdmin = await signedUpLearner(flow, "tt_settings");
  await giveRole("settings", ["platform.settings.update"], [settingsAdmin]);
  await awayDuring(t, devendra.userId);
  await awayDuring(t, mark.userId);
  const card = await say("Please fix the wrong page title on phones");
  assert.equal(taskOn(card).assignee, null);
  assert.equal(taskOn(card).assignedAs, "nobody");
  const { result } = ok(await onCard(ishita.client, `${card.id}/confirm`)).card;
  // Of this task alone: other files leave alerts of their own.
  const alerts = new Map(
    (
      await flow.database
        .selectFrom("outbox_events")
        .select("payload")
        .where("event_type", "=", "task.unassigned")
        .where("dedupe_key", "like", `task.unassigned:${result!.id}:%`)
        .execute()
    ).map(({ payload }) => {
      const { recipientUserId, taskTitle, deepLink } = payload as {
        recipientUserId: string;
        taskTitle: string;
        deepLink: string;
      };
      return [recipientUserId, { taskTitle, deepLink }];
    }),
  );
  assert.deepEqual(alerts.get(FLOW_ADMIN.id), {
    taskTitle: taskOn(card).title,
    deepLink: `/tasks/${result!.id}`,
  });
  // Who may not read tasks is led to where owners are set.
  assert.deepEqual(alerts.get(settingsAdmin.userId), {
    taskTitle: "A task",
    deepLink: "/platform/ai",
  });
});

test("a name in passing and an unclear day are asked about, once each", async () => {
  const who = await say("Please fix the login page with Mark by next Friday");
  assert.equal(who.state, "needs_input");
  assert.deepEqual(
    who.question!.options.map(({ id }) => id),
    [mark.userId, "me", "area", "nobody"],
  );
  const when = await answer(who, "area");
  assert.equal(when.state, "needs_input");
  assert.equal(when.question!.text, "When is it due?");
  const days = when.question!.options.map(({ id }) => id);
  assert.equal(days.length, 3);
  assert.equal(days[2], "no_date");
  const draft = taskOn(await answer(when, days[1]!));
  assert.equal(draft.dueOn, days[1]);
  assert.equal(draft.assignee?.id, devendra.userId);
  assert.equal(draft.assignedAs, "owner");
});

test("the answer can be typed; it is no part of the work", async () => {
  const when = await say("Task for Devendra: fix the search by next Friday");
  assert.equal(when.state, "needs_input");
  const asked = jev.length;
  const draft = taskOn(await writeAnswer(when, "tomorrow"));
  assert.equal(draft.assignee?.id, devendra.userId);
  assert.match(draft.dueOn ?? "", /^\d{4}-\d{2}-\d{2}$/);
  assert.doesNotMatch(draft.description, /tomorrow/);
  assert.ok(jev.length - asked <= 1);

  const who = await say("Assign this to Zorbo: fix the search on phones");
  assert.match(who.question!.text, /Zorbo/);
  const named = taskOn(await writeAnswer(who, "Mark"));
  assert.equal(named.assignee?.id, mark.userId);
  assert.doesNotMatch(named.description, /\nMark$/);
});

test("after two questions what is unclear is left open, to be checked", async () => {
  const who = await say("Assign this to Zorbo: fix the menu by next Friday");
  const again = await writeAnswer(who, "Blorbo");
  assert.equal(again.state, "needs_input");
  const draft = taskOn(await writeAnswer(again, "Florbo"));
  assert.equal(draft.assignee, null);
  assert.equal(draft.dueOn, null);
  assert.deepEqual([...draft.unsure].sort(), ["assignee", "dueOn"]);
});
