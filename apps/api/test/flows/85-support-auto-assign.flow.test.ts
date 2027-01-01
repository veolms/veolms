/**
 * Support auto-assign and the Veo Agent's "your ticket is done" message,
 * through the real API: every new ticket goes to the person set for its
 * category, and finishing someone's ticket writes to them once in their
 * chat with the agent.
 */
// First: the environment, before the API's config is read below.
import "./setup/veo-agent-env.ts";
import "./setup/flow-env.ts";

import assert from "node:assert/strict";
import { test } from "node:test";

import { VEO_AGENT_USER_ID } from "@veolms/database";

import { createSupportService } from "../../src/modules/support/support.service.ts";
import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
  type FlowClient,
} from "./setup/flow-app.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);
const learner = await signedUpLearner(flow, "saauto");
await flow.database
  .updateTable("users")
  .set({ display_name: "Lena Learner" })
  .where("id", "=", learner.userId)
  .execute();

// A team member who can answer reports but is not an admin.
const helper = await signedUpLearner(flow, "saautohelper");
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
  .values({ user_id: helper.userId, role_id: roleId })
  .execute();
await flow.database.deleteFrom("support_routes").execute();

const PROBLEM = "Subtitles jump backwards after rewinding";

async function report(client: FlowClient, body: object = {}) {
  const response = await client.post<{ id: string; number: number }>(
    "/v1/support/tickets",
    {
      kind: "problem",
      category: "video",
      // Words no other file reports: a problem that three people report within
      // minutes is told of once, for the first of them.
      content: PROBLEM,
      ...body,
    },
  );
  assert.equal(response.status, 201, JSON.stringify(response.body.error));
  return response.body.data!;
}

async function assigneeOf(ticketId: string) {
  const row = await flow.database
    .selectFrom("support_tickets")
    .select("assignee_id")
    .where("id", "=", ticketId)
    .executeTakeFirstOrThrow();
  return row.assignee_id;
}

async function setStatus(ticketId: string, status: string) {
  const response = await admin.patch(`/v1/support/tickets/${ticketId}`, {
    status,
  });
  assert.equal(response.status, 200, JSON.stringify(response.body.error));
}

/** What the agent wrote to this person about finished tickets. */
async function agentNews(client: FlowClient) {
  const opened = await client.post<{ roomId: string }>(
    "/v1/veo-agent/conversation",
    {},
  );
  assert.equal(opened.status, 200, JSON.stringify(opened.body.error));
  const response = await client.get<{
    messages: Array<{ body: string; sender: { id: string } }>;
  }>(`/v1/chat/rooms/${opened.body.data!.roomId}/messages`);
  return response.body
    .data!.messages.filter(
      (message) =>
        message.sender.id === VEO_AGENT_USER_ID &&
        /resolved|planned/u.test(message.body),
    )
    .map((message) => message.body);
}

await test("only support staff see or set the routes, and only staff can be routed to", async () => {
  assert.equal(
    (await learner.client.get("/v1/support/admin/routes")).status,
    403,
  );
  const denied = await learner.client.put("/v1/support/admin/routes/video", {
    userIds: [helper.userId],
  });
  assert.equal(denied.status, 403);
  const outsider = await admin.put("/v1/support/admin/routes/video", {
    userIds: [learner.userId],
  });
  assert.equal(outsider.status, 400);
  assert.equal(
    (await admin.put("/v1/support/admin/routes/nothing", { userIds: [] }))
      .status,
    400,
  );
});

await test("a ticket from the Support page goes to the person set for its category", async () => {
  const saved = await admin.put("/v1/support/admin/routes/video", {
    userIds: [helper.userId, helper.userId],
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body.error));
  const listed = await admin.get("/v1/support/admin/routes");
  assert.deepEqual(listed.body.data, {
    routes: [{ category: "video", userIds: [helper.userId] }],
  });

  const ticket = await report(learner.client);
  assert.equal(await assigneeOf(ticket.id), helper.userId);
  // They hear of it once: as its assignee, not also as part of the team.
  const events = await flow.database
    .selectFrom("outbox_events")
    .select(["event_type", "payload"])
    .where("event_type", "in", ["support.assigned", "support.ticket_created"])
    .execute();
  const about = events.filter(
    (event) => (event.payload as { ticketId: string }).ticketId === ticket.id,
  );
  const payload = (type: string) =>
    about.find((event) => event.event_type === type)!.payload as {
      recipientUserId?: string;
      recipientUserIds?: string[];
    };
  assert.equal(payload("support.assigned").recipientUserId, helper.userId);
  assert.ok(
    !payload("support.ticket_created").recipientUserIds!.includes(
      helper.userId,
    ),
  );

  // A team member reporting a problem of their own is fine.
  const own = await report(helper.client);
  assert.equal(await assigneeOf(own.id), helper.userId);
});

await test("with no route it stays unassigned", async () => {
  const cleared = await admin.put("/v1/support/admin/routes/video", {
    userIds: [],
  });
  assert.deepEqual(cleared.body.data, { routes: [] });
  const ticket = await report(learner.client);
  assert.equal(await assigneeOf(ticket.id), null);
});

await test("resolving writes to the sender once each time, and their reply reopens", async () => {
  const ticket = await report(learner.client);
  await setStatus(ticket.id, "resolved");
  await setStatus(ticket.id, "resolved");
  const first = await agentNews(learner.client);
  assert.equal(first.length, 1);
  assert.match(
    first[0]!,
    new RegExp(
      `^Hi Lena, your support ticket #${ticket.number} "${PROBLEM}" is resolved\\..*/support/${ticket.id}$`,
      "u",
    ),
  );

  const reply = await learner.client.post<{ status: string }>(
    `/v1/support/tickets/${ticket.id}/messages`,
    { content: "It still stops" },
  );
  assert.equal(reply.body.data!.status, "open");

  // Resolved again, this time with a staff reply.
  const answered = await admin.post(
    `/v1/support/tickets/${ticket.id}/messages?as=staff`,
    { content: "Fixed now", status: "resolved" },
  );
  assert.equal(answered.status, 201, JSON.stringify(answered.body.error));
  assert.equal((await agentNews(learner.client)).length, 2);
});

await test("a reply that resolves a group resolves all of it, and tells the student once", async () => {
  // Students of their own: a student may send ten reports an hour.
  const learner = await signedUpLearner(flow, "saautogroup");
  const other = await signedUpLearner(flow, "saautoother");
  /** What the player's "Report" button writes (videoProblemReport.ts). */
  const send = async (client: FlowClient, message = "The video got stuck.") =>
    (
      await report(client, {
        pageLabel: "Event loop",
        content: [
          "Video error reported by the learner from the player.",
          "",
          "Lesson: Event loop",
          "Page: https://procodrr.test/learn/node/event-loop",
          `Error: 3016 (media): ${message}`,
          "",
          "The screenshot and the full request list are attached (video-report.json).",
        ].join("\n"),
      })
    ).id;
  const first = await send(learner.client);
  const second = await send(learner.client);
  const open = await send(learner.client);
  const otherProblem = await send(learner.client, "The sound got stuck.");
  const otherStudent = await send(other.client);
  const all = [first, second, open, otherProblem, otherStudent];
  /** Its status, how many messages stand in it, and its History of statuses. */
  const read = async (id: string) => {
    const response = await admin.get<{
      status: string;
      messages: unknown[];
      staff: { events: { type: string; from: string; to: string }[] };
    }>(`/v1/support/tickets/${id}?as=staff`);
    const { status, messages, staff } = response.body.data!;
    const steps = staff.events
      .filter(({ type }) => type === "status_changed")
      .map(({ from, to }) => `${from} > ${to}`);
    return [status, messages.length, ...steps];
  };
  const readAll = () => Promise.all(all.map(read));
  /** Everything that went out about these reports since they were sent. */
  const sentOut = async () =>
    (
      await flow.database
        .selectFrom("outbox_events")
        .select(["event_type", "payload"])
        .where("event_type", "!=", "support.ticket_created")
        .execute()
    ).flatMap(({ event_type, payload }) => {
      const about = payload as { ticketId?: string; recipientUserId?: string };
      return all.includes(about.ticketId ?? "")
        ? [[event_type, about.ticketId, about.recipientUserId]]
        : [];
    });
  // The agent's hello says "resolved" too, so both chats are opened first.
  const chat = (await agentNews(learner.client)).length;
  const otherChat = (await agentNews(other.client)).length;
  const answer = (repeatIds: string[]) =>
    admin.post(`/v1/support/tickets/${open}/messages?as=staff`, {
      content: "The video plays again",
      status: "resolved",
      repeatIds,
    });
  const untouched = ["open", 0];

  // One that is not of the group: nothing is saved and nobody is told.
  for (const stranger of [otherStudent, otherProblem]) {
    const refused = await answer([first, second, stranger]);
    assert.equal(refused.status, 409);
    assert.equal(refused.body.error?.code, "SUPPORT_REPEATS_CHANGED");
  }
  assert.deepEqual(
    await readAll(),
    all.map(() => untouched),
  );
  assert.deepEqual(await sentOut(), []);

  const answered = await answer([first, second]);
  assert.equal(answered.status, 201, JSON.stringify(answered.body.error));
  assert.deepEqual(await readAll(), [
    ["resolved", 0, "open > resolved"],
    ["resolved", 0, "open > resolved"],
    ["resolved", 1, "open > resolved"],
    untouched,
    untouched,
  ]);
  // One reply (its email and bell) and one chat message, for the open one.
  assert.deepEqual(await sentOut(), [
    ["support.reply_posted", open, learner.userId],
  ]);
  const news = await agentNews(learner.client);
  assert.equal(news.length, chat + 1);
  assert.ok(news.some((message) => message.endsWith(`/support/${open}`)));
  assert.equal((await agentNews(other.client)).length, otherChat);
});

await test("Undo says whether the sender was told, and writes nothing more", async () => {
  const before = (await agentNews(learner.client)).length;
  const ticket = await report(learner.client);
  const change = async (body: object) => {
    const response = await admin.patch<{ status: string; senderTold: boolean }>(
      `/v1/support/tickets/${ticket.id}`,
      body,
    );
    assert.equal(response.status, 200, JSON.stringify(response.body.error));
    return response.body.data!;
  };
  assert.equal((await change({ priority: "high" })).senderTold, false);
  assert.equal((await change({ status: "resolved" })).senderTold, true);
  assert.equal((await agentNews(learner.client)).length, before + 1);

  const undone = await change({ status: "open", undo: true });
  assert.equal(undone.status, "open");
  assert.equal(undone.senderTold, false);
  assert.equal((await agentNews(learner.client)).length, before + 1);
});

await test("planned feedback is told, unless they asked not to be contacted", async () => {
  const before = (await agentNews(learner.client)).length;
  const quiet = await report(learner.client, {
    kind: "feedback",
    category: "idea",
    content: "Quiet idea",
    contactAllowed: false,
  });
  await setStatus(quiet.id, "planned");
  const idea = await report(learner.client, {
    kind: "feedback",
    category: "idea",
    content: "Dark certificates",
  });
  await setStatus(idea.id, "planned");
  const news = await agentNews(learner.client);
  assert.equal(news.length, before + 1);
  assert.match(news.at(-1)!, /your idea "Dark certificates" is now planned/u);
});

await test("finishing your own ticket, or taking it back, writes nothing", async () => {
  const own = await report(admin, { content: "My own problem" });
  await setStatus(own.id, "resolved");
  assert.equal((await agentNews(admin)).length, 0);

  const told: string[] = [];
  const service = createSupportService({
    database: flow.database,
    services: flow.services,
    onTicketFinished: async (ticket) => void told.push(ticket.id),
  });
  const before = (await agentNews(learner.client)).length;
  const ticket = await report(learner.client);
  await service.withdrawTicket(learner.userId, ticket.id);
  assert.deepEqual(told, []);
  assert.equal((await agentNews(learner.client)).length, before);
});

await test("with nobody set for its category a ticket stays unassigned, and the whole team hears of it", async () => {
  await admin.put("/v1/support/admin/routes/payment", { userIds: [] });
  const ticket = await report(learner.client, { category: "payment" });
  assert.equal(await assigneeOf(ticket.id), null);
  const assigned = await flow.database
    .selectFrom("support_events")
    .select("id")
    .where("ticket_id", "=", ticket.id)
    .where("type", "=", "assigned")
    .execute();
  assert.equal(assigned.length, 0);
  const events = await flow.database
    .selectFrom("outbox_events")
    .select(["event_type", "payload"])
    .where("event_type", "in", ["support.assigned", "support.ticket_created"])
    .execute();
  const about = events.filter(
    (event) => (event.payload as { ticketId: string }).ticketId === ticket.id,
  );
  assert.deepEqual(
    about.map((event) => event.event_type),
    ["support.ticket_created"],
  );
  const told = (about[0]!.payload as { recipientUserIds: string[] })
    .recipientUserIds;
  assert.ok(told.includes(helper.userId), "everyone on the team is told");
});

await flow.close();
