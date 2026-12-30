/**
 * Support as the team's queue, through the real API: assigning reports
 * (and the notice the assignee gets), the status, priority and category
 * pickers, the Activity log, the list's filters, and internal notes edited,
 * pinned and deleted by their author or an admin. The learner never sees
 * any of it.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { sql } from "kysely";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
  type FlowClient,
} from "./setup/flow-app.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);
const learner = await signedUpLearner(flow, "reporter");

// A team member who can answer reports but is not an admin.
const helper = await signedUpLearner(flow, "helper");
const supportRoleId = crypto.randomUUID();
await flow.database
  .insertInto("roles")
  .values({ id: supportRoleId, name: `support_${Date.now()}` })
  .execute();
for (const key of ["support.read", "support.manage"]) {
  const permission = await flow.database
    .selectFrom("permissions")
    .select("id")
    .where("permission_key", "=", key)
    .executeTakeFirstOrThrow();
  await flow.database
    .insertInto("role_permissions")
    .values({
      role_id: supportRoleId,
      permission_id: permission.id,
      effect: "allow",
    })
    .execute();
}
await flow.database
  .insertInto("user_roles")
  .values({ user_id: helper.userId, role_id: supportRoleId })
  .execute();

interface Person {
  id: string | null;
  name: string;
}
interface Detail {
  id: string;
  status: string;
  category: string;
  messages: {
    id: string;
    internal: boolean;
    content: string;
    editedAt: string | null;
    pinned: boolean;
  }[];
  staff: {
    assignee: Person | null;
    priority: string | null;
    repeats: { id: string; number: number }[];
    canModerateNotes: boolean;
    events: {
      type: string;
      actor: Person;
      from: string | null;
      to: string | null;
      assignee: Person | null;
      messageId: string | null;
    }[];
  } | null;
}
interface Summary {
  id: string;
  snippet: string;
  unread: boolean;
  assignee: Person | null;
  priority: string | null;
}

function ok<T>(
  response: { status: number; body: { data?: T; error?: unknown } },
  status = 200,
): T {
  assert.equal(
    response.status,
    status,
    `answered ${response.status}: ${JSON.stringify(response.body.error)}`,
  );
  return response.body.data as T;
}

function refused(
  response: { status: number; body: { error?: { code?: string } } },
  status: number,
  code: string,
) {
  assert.equal(response.status, status, JSON.stringify(response.body.error));
  assert.equal(response.body.error?.code, code);
}

async function report(content: string, by = learner) {
  return ok<{ id: string; number: number }>(
    await by.client.post("/v1/support/tickets", {
      kind: "problem",
      category: "video",
      content,
    }),
    201,
  );
}

async function list(client: FlowClient, query: string) {
  return ok<{ tickets: Summary[]; totalCount: number }>(
    await client.get(`/v1/support/admin/tickets?kind=problem&${query}`),
  ).tickets;
}

const first = await report("The video lags even on a good connection");
const second = await report("Certificate shows my email");
// New tickets are assigned by themselves (85-support-auto-assign covers that);
// these tests start from ones nobody has.
const ids = [first.id, second.id];
await flow.database
  .updateTable("support_tickets")
  .set({ assignee_id: null, assigned_at: null })
  .where("id", "in", ids)
  .execute();
await flow.database
  .deleteFrom("support_events")
  .where("ticket_id", "in", ids)
  .execute();
await flow.database
  .deleteFrom("outbox_events")
  .where("event_type", "=", "support.assigned")
  .execute();
const adminId = ok<{ id: string }>(await admin.get("/v1/auth/me")).id;

test.after(async () => {
  await flow.close();
});

test("the team list names everyone who can answer, the caller first", async () => {
  const team = ok<{ members: { id: string; roleLabel: string }[] }>(
    await admin.get("/v1/support/admin/team"),
  );
  assert.equal(team.members[0]?.id, adminId);
  assert.ok(team.members.some((member) => member.id === helper.userId));
  assert.ok(!team.members.some((member) => member.id === learner.userId));
  refused(
    await learner.client.get("/v1/support/admin/team"),
    403,
    "PERMISSION_DENIED",
  );
});

test("assigning a report logs it and tells the assignee; the learner sees none of it", async () => {
  const detail = ok<Detail>(
    await admin.patch(`/v1/support/tickets/${first.id}`, {
      assigneeId: helper.userId,
      priority: "high",
    }),
  );
  assert.equal(detail.staff?.assignee?.id, helper.userId);
  assert.equal(detail.staff?.priority, "high");
  assert.deepEqual(
    detail.staff?.events.map((event) => event.type),
    ["assigned", "priority_changed"],
  );
  assert.equal(detail.staff?.events[0]?.assignee?.id, helper.userId);

  const notice = await flow.database
    .selectFrom("outbox_events")
    .select("payload")
    .where("event_type", "=", "support.assigned")
    .where(
      "dedupe_key",
      "like",
      `support.assigned:${first.id}:${helper.userId}:%`,
    )
    .executeTakeFirst();
  assert.ok(notice, "the assignee is told");

  // Taking one yourself sends nothing.
  ok(
    await admin.patch(`/v1/support/tickets/${second.id}`, {
      assigneeId: adminId,
    }),
  );
  const selfNotice = await flow.database
    .selectFrom("outbox_events")
    .select("id")
    .where("dedupe_key", "like", `support.assigned:${second.id}:%`)
    .executeTakeFirst();
  assert.equal(selfNotice, undefined);

  const asLearner = ok<Detail>(
    await learner.client.get(`/v1/support/tickets/${first.id}`),
  );
  assert.equal(asLearner.staff, null);
});

test("only team members can be assigned", async () => {
  refused(
    await admin.patch(`/v1/support/tickets/${first.id}`, {
      assigneeId: learner.userId,
    }),
    400,
    "INVALID_ASSIGNEE",
  );
});

test("status and category changes are logged with what they were", async () => {
  const detail = ok<Detail>(
    await helper.client.patch(`/v1/support/tickets/${first.id}`, {
      status: "in_progress",
      category: "bug",
    }),
  );
  assert.equal(detail.status, "in_progress");
  assert.equal(detail.category, "bug");
  const status = detail.staff?.events.find(
    (event) => event.type === "status_changed",
  );
  assert.deepEqual([status?.from, status?.to], ["open", "in_progress"]);
  refused(
    await helper.client.patch(`/v1/support/tickets/${first.id}`, {
      status: "planned",
    }),
    400,
    "INVALID_STATUS",
  );
  refused(
    await helper.client.patch(`/v1/support/tickets/${first.id}`, {
      category: "idea",
    }),
    400,
    "INVALID_CATEGORY",
  );
  // Nothing asked is refused before anything is done.
  assert.equal(
    (await helper.client.patch(`/v1/support/tickets/${first.id}`, {})).status,
    400,
  );
});

test("a status changed by a reply is in the History too, by whoever wrote it", async () => {
  // A student of its own: a student may send ten reports an hour.
  const learner = await signedUpLearner(flow, "answered");
  const { id } = await report("The answer closes this one", learner);
  const opened = async () =>
    ok<Detail>(await helper.client.get(`/v1/support/tickets/${id}?as=staff`));
  const changes = async () =>
    (await opened()).staff?.events
      .filter((event) => event.type === "status_changed")
      .map(({ from, to, actor }) => [from, to, actor.id]);
  const write = async (client: FlowClient, body: Record<string, unknown>) =>
    ok(
      await client.post(
        `/v1/support/tickets/${id}/messages${client === helper.client ? "?as=staff" : ""}`,
        body,
      ),
      201,
    );

  await write(helper.client, { content: "It is fixed", status: "resolved" });
  assert.deepEqual(await changes(), [["open", "resolved", helper.userId]]);

  await write(learner.client, { content: "It still happens" });
  assert.equal((await opened()).status, "open");
  const both = [
    ["open", "resolved", helper.userId],
    ["resolved", "open", learner.userId],
  ];
  assert.deepEqual(await changes(), both);

  // Words alone, or the status it already has, are no step.
  await write(helper.client, { content: "Looking again", status: "open" });
  await write(learner.client, { content: "Thank you" });
  assert.deepEqual(await changes(), both);

  // Feedback answered and marked read in one step.
  const idea = ok<{ id: string }>(
    await learner.client.post("/v1/support/tickets", {
      kind: "feedback",
      category: "idea",
      content: "A dark theme for certificates",
    }),
    201,
  );
  const read = ok<Detail>(
    await helper.client.post(
      `/v1/support/tickets/${idea.id}/messages?as=staff`,
      { content: "Good idea", status: "reviewed" },
    ),
    201,
  );
  const step = read.staff?.events.filter(
    (event) => event.type === "status_changed",
  );
  assert.deepEqual(
    step?.map(({ from, to, actor }) => [from, to, actor.id]),
    [["new", "reviewed", helper.userId]],
  );

  // Only the team reads the steps.
  const own = ok<Detail>(await learner.client.get(`/v1/support/tickets/${id}`));
  assert.equal(own.staff, null);

  // Nothing is left open for the tests that count.
  ok(
    await helper.client.patch(`/v1/support/tickets/${id}`, {
      status: "resolved",
    }),
  );
});

test("the list filters by assignee and leaves out what is done", async () => {
  const mine = await list(helper.client, "assignee=me");
  assert.deepEqual(
    mine.map((ticket) => ticket.id),
    [first.id],
  );
  assert.equal(mine[0]?.assignee?.id, helper.userId);
  assert.equal(mine[0]?.priority, "high");
  const unassigned = await list(admin, "assignee=none");
  assert.ok(!unassigned.some((ticket) => ticket.id === first.id));

  ok(
    await admin.patch(`/v1/support/tickets/${second.id}`, {
      status: "resolved",
    }),
  );
  const active = await list(admin, "active=true");
  assert.ok(active.some((ticket) => ticket.id === first.id));
  assert.ok(!active.some((ticket) => ticket.id === second.id));

  const stats = ok<{ problems: { assignedToMe: number } }>(
    await helper.client.get("/v1/support/admin/stats"),
  );
  assert.equal(stats.problems.assignedToMe, 1);
});

test("the list takes several choices at once, or everything but those", async () => {
  const working = await report("The player shows a black screen");
  const done = await report("Subtitles are missing in the last lesson");
  const third = await report("Coupon code is refused at checkout");
  for (const [{ id }, values] of [
    [
      working,
      { status: "in_progress", category: "bug", assigneeId: helper.userId },
    ],
    [done, { status: "resolved", assigneeId: adminId }],
    [third, { category: "payment", assigneeId: null }],
  ] as const)
    ok(await admin.patch(`/v1/support/tickets/${id}`, values));
  const found = async (query: string) => {
    const all = await list(admin, `limit=100&${query}`);
    return [working.id, done.id, third.id].map((id) =>
      all.some((ticket) => ticket.id === id),
    );
  };
  assert.deepEqual(await found("statuses=open,in_progress"), [
    true,
    false,
    true,
  ]);
  assert.deepEqual(await found("statuses=open&statusMode=exclude"), [
    true,
    true,
    false,
  ]);
  assert.deepEqual(await found("categories=bug,payment"), [true, false, true]);
  assert.deepEqual(await found("categories=bug&categoryMode=exclude"), [
    false,
    true,
    true,
  ]);
  assert.deepEqual(await found("assignees=me,none"), [false, true, true]);
  assert.deepEqual(await found(`assignees=${helper.userId}`), [
    true,
    false,
    false,
  ]);
  // Everyone but the caller: a report nobody has is not the caller's.
  assert.deepEqual(await found("assignees=me&assigneeMode=exclude"), [
    true,
    false,
    true,
  ]);
  assert.deepEqual(await found("assignees=none&assigneeMode=exclude"), [
    true,
    true,
    false,
  ]);
  assert.equal(
    (await admin.get("/v1/support/admin/tickets?kind=problem&statuses=lost"))
      .status,
    400,
  );
});

test("feedback is filtered by several ratings, and Exclude keeps what has none", async () => {
  const send = async (rating: number | null) =>
    ok<{ id: string }>(
      await learner.client.post("/v1/support/tickets", {
        kind: "feedback",
        category: "idea",
        rating,
        content: `Rated ${rating}`,
      }),
      201,
    ).id;
  const sent = [await send(1), await send(4), await send(null)];
  const found = async (query: string) => {
    const { tickets } = ok<{ tickets: Summary[] }>(
      await admin.get(`/v1/support/admin/tickets?kind=feedback&${query}`),
    );
    return sent.map((id) => tickets.some((ticket) => ticket.id === id));
  };
  assert.deepEqual(await found("ratings=1,4"), [true, true, false]);
  assert.deepEqual(await found("ratings=1&ratingMode=exclude"), [
    false,
    true,
    true,
  ]);
});

test("a row shows the whole message, and changing it from there leaves it unread", async () => {
  const words = "The payment went through but the course is still locked. ";
  const long = await report(words.repeat(12));
  const row = async () =>
    (await list(admin, "limit=100")).find((ticket) => ticket.id === long.id);
  assert.equal((await row())?.snippet, words.repeat(12).trim());
  assert.equal((await row())?.unread, true);

  ok(await admin.patch(`/v1/support/tickets/${long.id}`, { priority: "high" }));
  assert.equal((await row())?.priority, "high");
  assert.equal((await row())?.unread, true);

  ok(await admin.get(`/v1/support/tickets/${long.id}?as=staff`));
  assert.equal((await row())?.unread, false);
});

/** What the player's "Report" button writes (videoProblemReport.ts). */
function playerReport(
  second: number,
  lesson = "Event loop",
  code = "3016",
  message = "The video got stuck.",
) {
  return [
    "Video error reported by the learner from the player.",
    "",
    `Lesson: ${lesson}`,
    "Page: https://procodrr.test/learn/node/event-loop",
    `Error: ${code} (media): ${message}`,
    `Reported at: 2026-12-24T10:00:${String(second).padStart(2, "0")}.000Z`,
    "Requests in the last minutes: 4, failed: 0",
    "",
    "The screenshot and the full request list are attached (video-report.json).",
  ].join("\n");
}

test("the player's repeated error is one row; what a person wrote never is", async () => {
  const viewer = await signedUpLearner(flow, "viewer");
  const send = async (content: string, pageLabel = "Event loop") => {
    const { id } = ok<{ id: string }>(
      await viewer.client.post("/v1/support/tickets", {
        kind: "problem",
        category: "video",
        content,
        pagePath: "/learn/node/event-loop",
        pageLabel,
      }),
      201,
    );
    // Auto-assign shares them out; here nobody has them.
    ok(await admin.patch(`/v1/support/tickets/${id}`, { assigneeId: null }));
    return id;
  };
  const oldest = await send(playerReport(1));
  const middle = await send(playerReport(2));
  const newest = await send(playerReport(3));
  const otherLesson = await send(playerReport(4, "Streams"), "Streams");
  const otherError = await send(playerReport(5, "Event loop", "1001"));
  // The same code, but another message.
  const otherWords = await send(
    playerReport(5, "Event loop", "3016", "The sound got stuck."),
  );
  // The same page, but another lesson by the report's own words.
  const nextLesson = await send(playerReport(6, "Timers"));
  const written = await send("The video got stuck");
  const writtenAgain = await send("The video got stuck");
  const mine = [
    ...[oldest, middle, newest, otherLesson, otherError, otherWords],
    ...[nextLesson, written, writtenAgain],
  ];
  const page = async (query: string) =>
    ok<{
      tickets: Row[];
      totalCount: number;
      moreRows: number;
      nextCursor: string | null;
    }>(
      await admin.get(
        `/v1/support/admin/tickets?kind=problem&search=got%20stuck&${query}`,
      ),
    );
  interface Row extends Summary {
    status: string;
    repeats: { id: string; number: number }[];
  }
  const rows = async () => (await page("limit=100")).tickets;

  assert.deepEqual(
    (await rows()).map((row) => row.id),
    [
      ...[writtenAgain, written, nextLesson, otherWords],
      ...[otherError, otherLesson, newest],
    ],
  );
  const folded = (await rows()).find((row) => row.id === newest)!;
  assert.deepEqual(
    folded.repeats.map((repeat) => repeat.id),
    [newest, middle, oldest],
  );
  assert.equal(folded.snippet, "Video player: The video got stuck.");
  assert.deepEqual((await rows())[0]?.repeats, []);

  // Each report by itself names the same row, for the team alone.
  const opened = async (client: FlowClient, id: string, query = "") =>
    ok<Detail>(await client.get(`/v1/support/tickets/${id}${query}`));
  for (const id of [newest, middle, oldest])
    assert.deepEqual(
      (await opened(admin, id, "?as=staff")).staff?.repeats,
      folded.repeats,
    );
  assert.deepEqual(
    (await opened(admin, written, "?as=staff")).staff?.repeats,
    [],
  );
  assert.equal((await opened(viewer.client, newest)).staff, null);
  assert.equal((await opened(viewer.client, newest, "?as=staff")).staff, null);
  // Read by that; for what follows nobody has seen them.
  await flow.database
    .updateTable("support_tickets")
    .set({ staff_unread: true })
    .where("id", "in", mine)
    .execute();

  // Pages hold rows, and say how many follow; the total counts every report.
  const rowCount = (await rows()).length;
  const seen: string[] = [];
  let cursor: string | null = "";
  while (cursor !== null) {
    const next = await page(`limit=2${cursor ? `&cursor=${cursor}` : ""}`);
    assert.equal(next.totalCount, mine.length);
    seen.push(...next.tickets.map((row) => row.id));
    assert.equal(next.moreRows, rowCount - seen.length);
    cursor = next.nextCursor;
  }
  assert.deepEqual(
    seen,
    (await rows()).map((row) => row.id),
  );

  // Only true repeats change together, and only for who may change them.
  const change = (client: FlowClient, body: Record<string, unknown>) =>
    client.patch(`/v1/support/tickets/${newest}`, body);
  refused(
    await change(viewer.client, {
      status: "resolved",
      repeatIds: [middle, oldest],
    }),
    403,
    "PERMISSION_DENIED",
  );
  refused(
    await change(admin, { priority: "high", repeatIds: [middle, written] }),
    409,
    "SUPPORT_REPEATS_CHANGED",
  );
  refused(
    await change(admin, { priority: "high", repeatIds: [otherLesson] }),
    409,
    "SUPPORT_REPEATS_CHANGED",
  );
  assert.ok((await rows()).every((row) => row.priority === null));

  // Given to the helper: all three, one notice, still new to everyone.
  ok(
    await change(admin, {
      assigneeId: helper.userId,
      repeatIds: [middle, oldest],
    }),
  );
  const given = (await rows()).find((row) => row.id === newest)!;
  assert.equal(given.repeats.length, 3);
  assert.equal(given.assignee?.id, helper.userId);
  assert.equal(given.unread, true);
  const notices = async () =>
    (
      await flow.database
        .selectFrom("outbox_events")
        .select("id")
        .where("event_type", "=", "support.assigned")
        .where((eb) =>
          eb.or(
            [newest, middle, oldest].map((id) =>
              eb("dedupe_key", "like", `support.assigned:${id}:%`),
            ),
          ),
        )
        .execute()
    ).length;
  const told = await notices();

  // Taken back and undone: it is the helper's again, and no second notice.
  ok(await change(admin, { assigneeId: null, repeatIds: [middle, oldest] }));
  ok(
    await change(admin, {
      assigneeId: helper.userId,
      repeatIds: [middle, oldest],
      undo: true,
    }),
  );
  assert.equal(await notices(), told);

  // A list from before the helper got them changes nothing, nor does an Undo
  // of something that somebody changed again; one that is right still does.
  for (const stale of [
    { assigneeId: adminId, seen: { assigneeId: null } },
    { status: "open", seen: { status: "resolved" }, undo: true },
  ])
    refused(
      await change(admin, { ...stale, repeatIds: [middle, oldest] }),
      409,
      "SUPPORT_TICKET_CHANGED",
    );
  assert.equal(
    (await rows()).find((row) => row.id === newest)?.assignee?.id,
    helper.userId,
  );
  ok(
    await change(admin, {
      priority: "high",
      seen: { priority: null },
      repeatIds: [middle, oldest],
    }),
  );

  // An answer that also closes them, written before somebody else changed the
  // status: nothing is sent. Ids in capitals are the same ids.
  const answer = (seen: string) =>
    admin.post(`/v1/support/tickets/${newest}/messages?as=staff`, {
      content: "It plays again",
      status: "resolved",
      seen: { status: seen },
      repeatIds: [middle, oldest],
    });
  const changeAll = (status: string) =>
    admin.patch(`/v1/support/tickets/${newest.toUpperCase()}`, {
      status,
      repeatIds: [middle.toUpperCase(), oldest],
    });
  ok(await changeAll("waiting"));
  refused(await answer("open"), 409, "SUPPORT_TICKET_CHANGED");
  const unanswered = (await rows()).find((row) => row.id === newest)!;
  assert.equal(unanswered.repeats.length, 3);
  assert.equal(unanswered.status, "waiting");
  ok(await changeAll("open"));

  // Someone takes one: it leaves the row, and the old row changes nothing.
  ok(
    await admin.patch(`/v1/support/tickets/${oldest}`, { assigneeId: adminId }),
  );
  refused(
    await change(admin, { priority: "low", repeatIds: [middle, oldest] }),
    409,
    "SUPPORT_REPEATS_CHANGED",
  );

  // Opening the row reads the reports in it, not the one that left it.
  ok(await admin.get(`/v1/support/tickets/${newest}?as=staff`));
  const unread = new Map((await rows()).map((row) => [row.id, row.unread]));
  assert.equal(unread.get(newest), false);
  assert.equal(unread.get(oldest), true);

  // An answer written in one while its row is being opened stays new.
  await flow.database
    .updateTable("support_tickets")
    .set({ staff_unread: true })
    .where("id", "in", [newest, middle])
    .execute();
  let opening: Promise<{ status: number }> | undefined;
  await flow.database.transaction().execute(async (trx) => {
    await trx
      .updateTable("support_tickets")
      .set({ staff_unread: true })
      .where("id", "=", middle)
      .execute();
    await trx
      .insertInto("support_messages")
      .values({
        id: crypto.randomUUID(),
        ticket_id: middle,
        author_id: viewer.userId,
        author_role: "user",
        content: "It is still so",
        plain_text: "It is still so",
      })
      .execute();
    opening = admin.get(`/v1/support/tickets/${newest}?as=staff`);
    // Until the opening waits for this answer.
    for (let tries = 0; ; tries += 1) {
      const { rows: waiting } = await sql`
        select 1 from pg_stat_activity
        where datname = current_database() and wait_event_type = 'Lock'
      `.execute(flow.database);
      if (waiting.length > 0) break;
      assert.ok(tries < 100, "opening the row waits for the answer");
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  });
  assert.equal((await opening)?.status, 200);
  const after = new Map((await rows()).map((row) => [row.id, row.unread]));
  assert.equal(after.get(newest), false);
  assert.equal(after.get(middle), true);

  // Once somebody writes in one, it stands alone.
  ok(
    await viewer.client.post(`/v1/support/tickets/${middle}/messages`, {
      content: "It happens every evening",
    }),
    201,
  );
  assert.ok((await rows()).every((row) => row.repeats.length === 0));
});

test("more repeats than one change can take are several rows", async () => {
  const viewer = await signedUpLearner(flow, "stuck");
  const { id } = ok<{ id: string }>(
    await viewer.client.post("/v1/support/tickets", {
      kind: "problem",
      category: "video",
      content: playerReport(1, "Endless", "3016", "The endless video stopped."),
      pageLabel: "Endless",
    }),
    201,
  );
  const sent = await flow.database
    .selectFrom("support_tickets")
    .selectAll()
    .where("id", "=", id)
    .executeTakeFirstOrThrow();
  const { number: _number, technical, ...copied } = sent;
  await flow.database
    .insertInto("support_tickets")
    .values(
      Array.from({ length: 501 }, (_, index) => ({
        ...copied,
        technical: technical === null ? null : JSON.stringify(technical),
        id: crypto.randomUUID(),
        created_at: new Date(sent.created_at.getTime() + index + 1),
      })),
    )
    .execute();
  const rows = ok<{
    tickets: { id: string; repeats: { id: string }[] }[];
  }>(
    await admin.get(
      "/v1/support/admin/tickets?kind=problem&search=endless%20video",
    ),
  ).tickets;
  assert.deepEqual(
    rows.map((row) => row.repeats.length),
    [2, 500],
  );
  for (const row of rows)
    assert.deepEqual(
      ok<Detail>(await admin.get(`/v1/support/tickets/${row.id}?as=staff`))
        .staff?.repeats,
      row.repeats,
    );
  const [, large] = rows;
  ok(
    await admin.patch(`/v1/support/tickets/${large!.id}`, {
      priority: "low",
      repeatIds: large!.repeats
        .map((repeat) => repeat.id)
        .filter((repeat) => repeat !== large!.id),
    }),
  );
});

test("reading reports is not enough to change one from the list", async () => {
  const reader = await signedUpLearner(flow, "reader");
  const roleId = crypto.randomUUID();
  await flow.database
    .insertInto("roles")
    .values({ id: roleId, name: `support_reader_${Date.now()}` })
    .execute();
  const permission = await flow.database
    .selectFrom("permissions")
    .select("id")
    .where("permission_key", "=", "support.read")
    .executeTakeFirstOrThrow();
  await flow.database
    .insertInto("role_permissions")
    .values({ role_id: roleId, permission_id: permission.id, effect: "allow" })
    .execute();
  await flow.database
    .insertInto("user_roles")
    .values({ user_id: reader.userId, role_id: roleId })
    .execute();
  assert.ok((await list(reader.client, "limit=100")).length > 0);
  refused(
    await reader.client.patch(`/v1/support/tickets/${first.id}`, {
      priority: "low",
    }),
    403,
    "PERMISSION_DENIED",
  );
});

test("a note is edited, pinned and deleted by its author or an admin", async () => {
  const withNote = ok<Detail>(
    await helper.client.post(`/v1/support/tickets/${first.id}/messages`, {
      content: "Reproduced at 1.5x speed",
      internal: true,
    }),
    201,
  );
  const note = withNote.messages.find((message) => message.internal)!;
  const notePath = `/v1/support/tickets/${first.id}/messages/${note.id}`;

  const edited = ok<Detail>(
    await helper.client.patch(notePath, {
      content: "Reproduced at 1.5x speed on 1080p",
    }),
  );
  const editedNote = edited.messages.find((message) => message.id === note.id);
  assert.equal(editedNote?.content, "Reproduced at 1.5x speed on 1080p");
  assert.ok(editedNote?.editedAt);

  const pinned = ok<Detail>(
    await admin.put(`/v1/support/tickets/${first.id}/notes/${note.id}/pin`, {
      pinned: true,
    }),
  );
  assert.equal(
    pinned.messages.find((message) => message.id === note.id)?.pinned,
    true,
  );
  assert.equal(pinned.staff?.events.at(-1)?.type, "note_pinned");

  // The admin's own note: the helper may not change it.
  const adminNote = ok<Detail>(
    await admin.post(`/v1/support/tickets/${first.id}/messages`, {
      content: "Checking the player config",
      internal: true,
    }),
    201,
  ).messages.findLast((message) => message.internal)!;
  const adminNotePath = `/v1/support/tickets/${first.id}/messages/${adminNote.id}`;
  refused(
    await helper.client.patch(adminNotePath, { content: "Mine now" }),
    403,
    "FORBIDDEN",
  );
  refused(await helper.client.delete(adminNotePath), 403, "FORBIDDEN");

  // An admin may delete anyone's note; it is gone from the Activity.
  const afterDelete = ok<Detail>(await admin.delete(notePath));
  assert.ok(!afterDelete.messages.some((message) => message.id === note.id));
  assert.equal(afterDelete.staff?.events.at(-1)?.type, "note_deleted");
  assert.equal(afterDelete.staff?.canModerateNotes, true);
  refused(await admin.delete(notePath), 404, "SUPPORT_NOTE_NOT_FOUND");

  // A reply to the learner is not a note: it cannot be pinned.
  const withReply = ok<Detail>(
    await admin.post(`/v1/support/tickets/${first.id}/messages`, {
      content: "Which speed were you on?",
    }),
    201,
  );
  const reply = withReply.messages.findLast((message) => !message.internal)!;
  refused(
    await admin.put(`/v1/support/tickets/${first.id}/notes/${reply.id}/pin`, {
      pinned: true,
    }),
    404,
    "SUPPORT_NOTE_NOT_FOUND",
  );
});
