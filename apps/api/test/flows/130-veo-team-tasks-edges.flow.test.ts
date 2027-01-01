/**
 * What the team's tasks through Veo must not do: show someone a task they may
 * not open, keep a choice nobody made after the words changed, mix up two
 * open questions, or lose an answer when the AI is down for a moment.
 */
import "./setup/veo-agent-env.ts";
import "./setup/flow-env.ts";

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test } from "node:test";

import { grantPlatformRole } from "@veolms/database";

import { SYSTEM_ROLES } from "../../../../packages/database/src/seed/rbac.ts";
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
  standInForJev,
  switchAiOn,
  write,
  type Card,
} from "./setup/flow-veo-agent.ts";

const flow = await startFlowApp();
test.after(() => flow.close());
const admin = await signedInAdmin(flow);
await switchAiOn(admin);

let down = false;
standInForJev(() => {
  if (down) throw new Error("down");
  return {
    intent: "task",
    topic: "other",
    complete: "clear",
    meaning: "real",
    blocked: "none",
    task_category: "bug",
  };
});

const roleWith = async (name: string, keys: string[]) => {
  const id = crypto.randomUUID();
  await flow.database
    .insertInto("roles")
    .values({ id, name: `${name}_${Date.now()}` })
    .execute();
  for (const key of keys) {
    const permission = await flow.database
      .selectFrom("permissions")
      .select("id")
      .where("permission_key", "=", key)
      .executeTakeFirstOrThrow();
    await flow.database
      .insertInto("role_permissions")
      .values({ role_id: id, permission_id: permission.id, effect: "allow" })
      .execute();
  }
  return id;
};
const giveRole = (userId: string, roleId: string) =>
  flow.database
    .insertInto("user_roles")
    .values({ user_id: userId, role_id: roleId })
    .execute();

const manisha = await signedUpLearner(flow, "te_manisha");
const joseph = await signedUpLearner(flow, "te_joseph");
const harish = await signedUpLearner(flow, "te_harish");
const supportRole = await roleWith("support", [
  "support.read",
  "support.manage",
]);
for (const [person, name] of [
  [manisha, "Manisha Chettiar"],
  [joseph, "Joseph Dsouza"],
  [harish, "Harish Godbole"],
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
  await giveRole(person.userId, supportRole);
}
await flow.database.deleteFrom("support_routes").execute();
ok(
  await admin.put("/v1/support/admin/routes/bug", { userIds: [harish.userId] }),
);

const room = await openChat(manisha.client);
const say = async (words: string) =>
  await cardFor(
    manisha.client,
    room,
    await write(flow, manisha.client, room, words),
  );
type Draft = {
  title: string;
  assignee: { id: string } | null;
  dueOn: string | null;
  duplicate: { title: string } | null;
};
const draftOf = (card: Card) => card.draft as unknown as Draft;
async function until(what: string, is: (cards: Card[]) => Card | undefined) {
  for (let wait = 0; wait < 100; wait += 1) {
    const found = is(await cardsOf(manisha.client, room));
    if (found) return found;
    await pause(100);
  }
  assert.fail(what);
}
const reply = async (to: Card, body: string) =>
  ok(
    await manisha.client.post<{ message: { seq: number } }>(
      `/v1/chat/rooms/${room}/messages`,
      {
        clientId: crypto.randomUUID(),
        body,
        attachmentIds: [],
        replyToSeq: to.messageSeq,
      },
    ),
    201,
  ).message.seq;

test("a task they may not open is not shown as 'already there'", async () => {
  const title = "Repair the invoice export button";
  ok(
    await joseph.client.post("/v1/tasks", { title, assigneeId: harish.userId }),
    201,
  );
  const card = await say(`Please ${title.toLowerCase()}`);
  assert.equal(draftOf(card).assignee?.id, harish.userId);
  assert.equal(draftOf(card).duplicate, null);

  // One of their own is.
  const own = "Repair the coupon search field";
  ok(
    await manisha.client.post("/v1/tasks", {
      title: own,
      assigneeId: harish.userId,
    }),
    201,
  );
  const again = await say(`Please ${own.toLowerCase()}`);
  assert.equal(draftOf(again).duplicate?.title, own);
});

test("an admin who may not read tasks hears of one without its words", async (t) => {
  const settings = await signedUpLearner(flow, "te_settings");
  await giveRole(
    settings.userId,
    await roleWith("settings", ["platform.settings.update"]),
  );
  const awayNow = (away: boolean) =>
    admin.put(`/v1/support/admin/away/${harish.userId}`, { away });
  t.after(async () => ok(await awayNow(false)));
  ok(await awayNow(true));
  const card = await say("Please hide the secret launch banner");
  ok(await onCard(manisha.client, `${card.id}/confirm`));
  const alerts = (
    await flow.database
      .selectFrom("outbox_events")
      .select("payload")
      .where("event_type", "=", "task.unassigned")
      .execute()
  ).map(
    ({ payload }) =>
      payload as {
        recipientUserId: string;
        taskTitle: string;
        deepLink: string;
      },
  );
  const theirs = alerts.find((one) => one.recipientUserId === settings.userId);
  assert.equal(theirs?.taskTitle, "A task");
  assert.equal(theirs.deepLink, "/platform/ai");
  assert.ok(alerts.some(({ taskTitle }) => /secret launch/.test(taskTitle)));
});

test("a day that is unclear after an edit is asked about", async () => {
  const words = "Please fix the slow search page";
  const card = await say(words);
  assert.equal(draftOf(card).dueOn, null);
  const { status, body } = await manisha.client.patch(
    `/v1/chat/rooms/${room}/messages/${card.sourceSeq}`,
    { body: `${words} by next Friday` },
  );
  assert.equal(status, 200, JSON.stringify(body));
  const asked = await until("the edit was not asked about", (cards) =>
    cards.find((one) => one.id === card.id && one.state === "needs_input"),
  );
  assert.equal(asked.question!.text, "When is it due?");
  ok(await onCard(manisha.client, `${asked.id}/cancel`));
});

test("a reply to one question answers that one, not the last", async () => {
  const first = await say(
    "Tasks:\n- fix the header on phones by next Friday\n- fix the footer on phones by next Friday",
  );
  const questions = async () =>
    (await cardsOf(manisha.client, room))
      .filter(
        (one) =>
          one.sourceSeq === first.sourceSeq && one.state === "needs_input",
      )
      .sort((a, b) => a.messageSeq! - b.messageSeq!);
  for (let wait = 0; wait < 50; wait += 1) {
    const open = await questions();
    if (open.length === 2 && open.every((one) => one.messageSeq)) break;
    await pause(100);
  }
  const [header, footer] = await questions();
  const seq = await reply(header!, "5/1");
  const made = await until("the reply was not read", (cards) =>
    cards.find((one) => one.sourceSeq === seq || one.messageSeq! > seq),
  );
  assert.match(draftOf(made).title, /header/);
  assert.match(draftOf(made).dueOn ?? "", /-01-05$/);
  assert.deepEqual(
    (await questions()).map(({ id }) => id),
    [footer!.id],
  );
  const last = await write(flow, manisha.client, room, "tomorrow");
  const other = await until("the second was not read", (cards) =>
    cards.find(
      (one) =>
        // The first one's card may be posted only now.
        one.id !== made.id && one.messageSeq !== null && one.messageSeq > last,
    ),
  );
  assert.match(draftOf(other).title, /footer/);
  assert.deepEqual(await questions(), []);
});

test("an answer is kept while the AI is down", async () => {
  const when = await say("Task for Joseph: fix the menu by next Friday");
  assert.equal(when.state, "needs_input");
  down = true;
  const seq = await write(flow, manisha.client, room, "5/1");
  const failed = await until("nothing failed", (cards) =>
    cards.find((one) => one.state === "failed" && one.messageSeq! > seq),
  );
  down = false;
  const { card } = ok(await onCard(manisha.client, `${failed.id}/retry`));
  assert.equal(card.state, "pending", JSON.stringify(card));
  assert.equal(draftOf(card).assignee?.id, joseph.userId);
  assert.match(draftOf(card).dueOn ?? "", /-01-05$/);
});
