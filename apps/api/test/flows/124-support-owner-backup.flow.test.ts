/**
 * Every area has an owner and a backup: the backup takes new tickets while
 * the owner is away or no longer on the support team, and with nobody there
 * a ticket is made all the same and the team is told. An outage many people
 * report is told of once.
 */
import "./setup/flow-env.ts";

import assert from "node:assert/strict";
import { test } from "node:test";

import { clearAllCaches } from "@veolms/api-core";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
  type FlowClient,
} from "./setup/flow-app.ts";
import { ok } from "./setup/flow-veo-agent.ts";

const flow = await startFlowApp();
test.after(() => flow.close());
const admin = await signedInAdmin(flow);
const owner = await signedUpLearner(flow, "ob_owner");
const backup = await signedUpLearner(flow, "ob_backup");
const learner = await signedUpLearner(flow, "ob_learner");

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
    [owner, backup].map(({ userId }) => ({ user_id: userId, role_id: roleId })),
  )
  .execute();
await flow.database.deleteFrom("support_routes").execute();

interface Routes {
  routes: Array<{ category: string; userIds: string[]; backupId?: string }>;
  awayIds?: string[];
}
const ROUTE = "/v1/support/admin/routes";
const setRoute = async (category: string, body: object) =>
  await admin.put<Routes>(`${ROUTE}/${category}`, body);
const setAway = async (userId: string, away: boolean) =>
  ok(await admin.put<Routes>(`/v1/support/admin/away/${userId}`, { away }));

async function report(client: FlowClient, content: string, category = "video") {
  const { id } = ok<{ id: string }>(
    await client.post("/v1/support/tickets", {
      kind: "problem",
      category,
      content,
    }),
    201,
  );
  const { assignee_id } = await flow.database
    .selectFrom("support_tickets")
    .select("assignee_id")
    .where("id", "=", id)
    .executeTakeFirstOrThrow();
  return { id, assignee: assignee_id };
}
/** What was published about these tickets, in order. */
async function told(ids: readonly string[]) {
  const events = await flow.database
    .selectFrom("outbox_events")
    .select(["event_type", "payload"])
    .where("event_type", "in", ["support.assigned", "support.ticket_created"])
    .orderBy("occurred_at")
    .execute();
  return events
    .map((event) => ({
      type: event.event_type,
      ...(event.payload as {
        ticketId: string;
        reports?: number;
        nobodyThere?: boolean;
        recipientUserIds?: string[];
      }),
    }))
    .filter(({ ticketId }) => ids.includes(ticketId));
}

test("only an admin sets owners, a backup and who is away", async () => {
  const people = { userIds: [owner.userId], backupId: backup.userId };
  assert.equal((await owner.client.get(ROUTE)).status, 200);
  assert.equal((await owner.client.put(`${ROUTE}/video`, people)).status, 403);
  assert.equal(
    (
      await owner.client.put(`/v1/support/admin/away/${owner.userId}`, {
        away: true,
      })
    ).status,
    403,
  );
  assert.equal(
    (await setRoute("video", { ...people, backupId: owner.userId })).status,
    400,
  );
  assert.equal(
    (await setRoute("video", { ...people, backupId: learner.userId })).status,
    400,
  );
  assert.deepEqual(ok(await setRoute("video", people)), {
    routes: [{ category: "video", ...people }],
  });
  // A change of owners alone keeps the backup.
  assert.deepEqual(ok(await setRoute("video", { userIds: [owner.userId] })), {
    routes: [{ category: "video", ...people }],
  });
});

const settingsAdmin = await signedUpLearner(flow, "ob_settings");
{
  const id = crypto.randomUUID();
  await flow.database
    .insertInto("roles")
    .values({ id, name: `settings_${Date.now()}` })
    .execute();
  const permission = await flow.database
    .selectFrom("permissions")
    .select("id")
    .where("permission_key", "=", "platform.settings.update")
    .executeTakeFirstOrThrow();
  await flow.database
    .insertInto("role_permissions")
    .values({ role_id: id, permission_id: permission.id, effect: "allow" })
    .execute();
  await flow.database
    .insertInto("user_roles")
    .values({ user_id: settingsAdmin.userId, role_id: id })
    .execute();
  // Written past the app, which may have read their roles a moment ago.
  clearAllCaches();
}

test("an admin outside support sets owners, and a stale screen changes nothing", async () => {
  const { client } = settingsAdmin;
  assert.equal((await client.get("/v1/support/admin/team")).status, 200);
  assert.equal((await client.get(ROUTE)).status, 200);
  assert.equal(
    (
      await client.get(
        "/v1/support/admin/tickets?kind=problem&limit=20&offset=0",
      )
    ).status,
    403,
  );
  assert.equal((await learner.client.get(ROUTE)).status, 403);

  const seen = { userIds: [owner.userId], backupId: backup.userId };
  ok(
    await client.put(`${ROUTE}/video`, {
      userIds: [owner.userId],
      backupId: null,
      seen,
    }),
  );
  // Another admin still sees the backup, and changes the owner.
  const stale = await setRoute("video", {
    userIds: [backup.userId],
    backupId: null,
    seen,
  });
  assert.equal(stale.status, 409);
  assert.deepEqual(ok(await admin.get<Routes>(ROUTE)).routes, [
    { category: "video", userIds: [owner.userId] },
  ]);
  ok(await setRoute("video", { ...seen, seen: { ...seen, backupId: null } }));
});

test("the backup takes a ticket only while the owner is away", async () => {
  const first = await report(learner.client, "Lesson one has no sound");
  assert.equal(first.assignee, owner.userId);
  assert.deepEqual((await setAway(owner.userId, true)).awayIds, [owner.userId]);
  const second = await report(learner.client, "Captions are out of step");
  assert.equal(second.assignee, backup.userId);
  // What they had stays theirs.
  const { assignee_id } = await flow.database
    .selectFrom("support_tickets")
    .select("assignee_id")
    .where("id", "=", first.id)
    .executeTakeFirstOrThrow();
  assert.equal(assignee_id, owner.userId);
  assert.equal((await setAway(owner.userId, false)).awayIds, undefined);
  const third = await report(learner.client, "Picture freezes in chapter two");
  assert.equal(third.assignee, owner.userId);
});

test("with both gone the ticket has no owner, and the team is told why", async () => {
  await setAway(owner.userId, true);
  // The backup left the support team.
  await flow.database
    .deleteFrom("user_roles")
    .where("user_id", "=", backup.userId)
    .where("role_id", "=", roleId)
    .execute();
  const ticket = await report(learner.client, "Quality menu does not open");
  assert.equal(ticket.assignee, null);
  const events = await told([ticket.id]);
  assert.deepEqual(
    events.map(({ type, nobodyThere }) => [type, nobodyThere]),
    [["support.ticket_created", true]],
  );
  // Whoever can set somebody else hears of it too.
  assert.ok(events[0]?.recipientUserIds?.includes(settingsAdmin.userId));
  await flow.database
    .insertInto("user_roles")
    .values({ user_id: backup.userId, role_id: roleId })
    .execute();
  await setAway(owner.userId, false);
});

test("an outage many people report makes every ticket and one notification", async () => {
  ok(await setRoute("payment", { userIds: [owner.userId] }));
  const tickets: Array<{ id: string; assignee: string | null }> = [];
  for (let number = 1; number <= 6; number += 1) {
    const person = await signedUpLearner(flow, `ob_out${number}`);
    tickets.push(
      await report(person.client, "Checkout page shows error 502", "payment"),
    );
  }
  assert.ok(tickets.every(({ assignee }) => assignee === owner.userId));
  const events = (await told(tickets.map(({ id }) => id))).filter(
    ({ type }) => type === "support.assigned",
  );
  const grouped = events.filter(({ reports }) => reports);
  assert.equal(events.length - grouped.length, 2, "the first two on their own");
  // Two when the ten minutes turn over in between.
  assert.ok(grouped.length >= 1 && grouped.length <= 2);
  assert.equal(grouped[0]!.reports, 3);
  // A second outage in the same minutes has a notification of its own.
  const second: string[] = [];
  for (let number = 1; number <= 3; number += 1) {
    const person = await signedUpLearner(flow, `ob_two${number}`);
    const { id } = await report(
      person.client,
      "UPI money was taken twice",
      "payment",
    );
    second.push(id);
  }
  assert.ok((await told(second)).some(({ reports }) => reports === 3));
  // Another problem in the same minutes is told of as usual.
  const other = await report(
    learner.client,
    "I need my GST invoice",
    "payment",
  );
  assert.equal(
    (await told([other.id])).filter(({ reports }) => reports === undefined)
      .length,
    2,
  );
});
