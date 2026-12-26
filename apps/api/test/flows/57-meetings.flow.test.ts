/**
 * Meetings: the team opens a room in one step, invites people or shares
 * the link, and learners choose once whether classes go to their calendar.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { MEETING_OPEN_ENDED_MINUTES } from "@veolms/contracts";
import { sql } from "kysely";
import type {
  CalendarConsent,
  Meeting,
  MeetingPeopleResponse,
  WorkshopAdminListResponse,
  WorkshopPublicListResponse,
} from "@veolms/contracts";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import { whileWorkshopChanges } from "./setup/row-lock.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);
const invited = await signedUpLearner(flow, "meetinvited");
const stranger = await signedUpLearner(flow, "meetstranger");

let meeting: Meeting;

await test("staff start a meeting now: published, one live room, the invitee is in", async () => {
  const created = await admin.post<Meeting>("/v1/meetings", {
    title: "Team sync",
    timeZone: "Asia/Kolkata",
    linkAccess: "invited",
    inviteeUserIds: [invited.userId],
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  meeting = created.body.data!;
  assert.equal(meeting.workshop.kind, "meeting");
  assert.equal(meeting.workshop.status, "published");
  assert.equal(meeting.workshop.sessions.length, 1);
  assert.equal(meeting.workshop.sessions[0]?.delivery, "live");
  assert.ok(
    new Date(meeting.workshop.sessions[0]!.startsAt).getTime() <=
      Date.now() + 60_000,
    "starts now",
  );
  // Started now: no planned end, only the open-ended outer limit.
  const session = meeting.workshop.sessions[0]!;
  assert.equal(
    new Date(session.endsAt).getTime() - new Date(session.startsAt).getTime(),
    MEETING_OPEN_ENDED_MINUTES * 60_000,
  );
  assert.match(meeting.joinPath, /^\/workshops\/.+\/live\//);
  assert.deepEqual(
    meeting.invitees.map((person) => person.userId),
    [invited.userId],
  );

  const me = await invited.client.get<{ registered: boolean }>(
    `/v1/workshops/${meeting.workshop.slug}/me`,
  );
  assert.equal(me.body.data?.registered, true);
});

await test("learners cannot create meetings or search people", async () => {
  const refused = await invited.client.post("/v1/meetings", {
    timeZone: "Asia/Kolkata",
  });
  assert.equal(refused.status, 403);
  const search = await invited.client.get("/v1/meetings/people?search=meet");
  assert.equal(search.status, 403);
});

await test("an invite-only meeting keeps strangers out until the link is opened to all", async () => {
  const me = await stranger.client.get<{ registered: boolean }>(
    `/v1/workshops/${meeting.workshop.slug}/me`,
  );
  assert.equal(me.body.data?.registered, false);

  const opened = await admin.patch<Meeting>(
    `/v1/meetings/${meeting.workshop.id}`,
    { linkAccess: "anyone" },
  );
  assert.equal(opened.status, 200, JSON.stringify(opened.body));
  assert.equal(opened.body.data?.workshop.linkAccess, "anyone");
  const now = await stranger.client.get<{ registered: boolean }>(
    `/v1/workshops/${meeting.workshop.slug}/me`,
  );
  assert.equal(now.body.data?.registered, true);
});

await test("people search finds learners; inviting twice adds them once", async () => {
  const found = await admin.get<MeetingPeopleResponse>(
    `/v1/meetings/people?search=${encodeURIComponent(stranger.learner.email)}`,
  );
  assert.equal(found.status, 200, JSON.stringify(found.body));
  assert.ok(
    found.body.data?.items.some((person) => person.userId === stranger.userId),
  );

  const first = await admin.post<Meeting>(
    `/v1/meetings/${meeting.workshop.id}/invite`,
    { userIds: [stranger.userId] },
  );
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const again = await admin.post<Meeting>(
    `/v1/meetings/${meeting.workshop.id}/invite`,
    { userIds: [stranger.userId, invited.userId] },
  );
  assert.equal(again.status, 200);
  assert.equal(again.body.data?.invitees.length, 2);
});

await test("meetings stay out of public lists and the workshop tabs, and have their own tab", async () => {
  const open =
    await stranger.client.get<WorkshopPublicListResponse>("/v1/workshops");
  assert.equal(open.status, 200);
  const listed = [
    ...(open.body.data?.upcoming ?? []),
    ...(open.body.data?.past ?? []),
  ];
  assert.ok(!listed.some((item) => item.id === meeting.workshop.id));

  const upcoming = await admin.get<WorkshopAdminListResponse>(
    "/v1/workshops/admin?tab=upcoming",
  );
  assert.ok(
    !upcoming.body.data?.items.some((item) => item.id === meeting.workshop.id),
  );
  const meetings = await admin.get<WorkshopAdminListResponse>(
    "/v1/workshops/admin?tab=meetings",
  );
  assert.equal(meetings.status, 200, JSON.stringify(meetings.body));
  assert.ok(
    meetings.body.data?.items.some((item) => item.id === meeting.workshop.id),
  );
  assert.ok((meetings.body.data?.counts.meetings ?? 0) >= 1);
});

await test("calendar consent starts unasked and keeps the learner's answer", async () => {
  const first = await invited.client.get<CalendarConsent>(
    "/v1/workshops/me/calendar",
  );
  assert.equal(first.status, 200);
  assert.equal(first.body.data?.autoAdd, null);

  const saved = await invited.client.put<CalendarConsent>(
    "/v1/workshops/me/calendar",
    { autoAdd: true },
  );
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const after = await invited.client.get<CalendarConsent>(
    "/v1/workshops/me/calendar",
  );
  assert.equal(after.body.data?.autoAdd, true);
});

// --- The host's choices: call size, and how invitees hear of it ---

const { config } = await import("../../src/config.ts");
const { createNotificationProcessor } =
  await import("../../src/modules/notifications/index.ts");
const { createWorkshopInviteBuilder } =
  await import("../../src/modules/workshops/workshop-invites.ts");
const {
  forgetWorkshopReminder,
  isCancelledMeeting,
  isWorkshopReminderCurrent,
  listWorkshopAudienceUserIds,
} = await import("../../src/modules/workshops/workshop-audience.ts");

const quiet = {
  level: "silent",
  fatal() {},
  error() {},
  warn() {},
  info() {},
  debug() {},
  trace() {},
  silent() {},
  child() {
    return quiet;
  },
} as never;

/** Runs once, right after the worker found a waiting reminder out of date. */
let afterStaleReminder: (() => Promise<unknown>) | null = null;

/** The notification worker, as it runs beside the API. */
const worker = createNotificationProcessor({
  database: flow.database,
  email: flow.email,
  logger: quiet,
  config,
  calendarInvites: createWorkshopInviteBuilder({
    database: flow.database,
    from: config.EMAIL_FROM,
  }),
  handlers: {
    listActiveCourseRecipientUserIds: async () => [],
    listWorkshopRegistrantUserIds: (workshopId: string) =>
      listWorkshopAudienceUserIds(flow.database, workshopId, async () => []),
    isWorkshopReminderCurrent: async (
      reminder: Parameters<typeof isWorkshopReminderCurrent>[1],
    ) => {
      const current = await isWorkshopReminderCurrent(flow.database, reminder);
      const then = afterStaleReminder;
      if (!current && then) {
        afterStaleReminder = null;
        await then();
      }
      return current;
    },
    forgetWorkshopReminder: (
      claim: Parameters<typeof forgetWorkshopReminder>[1],
    ) => forgetWorkshopReminder(flow.database, claim),
    isCancelledMeeting: (workshopId: string) =>
      isCancelledMeeting(flow.database, workshopId),
  },
  recipients: {
    findRecipient: async (id: string) => {
      const user = await flow.database
        .selectFrom("users")
        .select(["id", "email", "calendar_invites"])
        .where("id", "=", id)
        .executeTakeFirst();
      return user
        ? {
            id: user.id,
            email: user.email,
            calendarInvites: user.calendar_invites,
          }
        : undefined;
    },
  },
} as never);

async function runWorker() {
  for (let round = 0; round < 50; round += 1) {
    const result = await worker.process();
    if (result.outbox.processed === 0 && result.email.sent === 0) return;
  }
}

/** The emails a person got for the meeting with this title. */
function mailsFor(email: string, title: string) {
  return flow.email.sent.filter(
    (mail) => mail.to === email.toLowerCase() && mail.text.includes(title),
  );
}

await test("the host picks how many can be on the call: 25 unless changed, at most 300", async () => {
  const usual = await admin.post<Meeting>("/v1/meetings", {
    title: "Usual size",
    timeZone: "Asia/Kolkata",
  });
  assert.equal(usual.status, 201, JSON.stringify(usual.body));
  assert.equal(usual.body.data?.workshop.sessions[0]?.liveSeatCap, 25);

  const small = await admin.post<Meeting>("/v1/meetings", {
    title: "Small size",
    timeZone: "Asia/Kolkata",
    seatCap: 10,
  });
  assert.equal(small.status, 201, JSON.stringify(small.body));
  assert.equal(small.body.data?.workshop.sessions[0]?.liveSeatCap, 10);

  const tooBig = await admin.post("/v1/meetings", {
    title: "Too big",
    timeZone: "Asia/Kolkata",
    seatCap: 301,
  });
  assert.equal(tooBig.status, 400);
});

await test("a calendar invite reaches everyone invited, even those who never turned on auto-add", async () => {
  // The invitee said no to adding classes on their own.
  const saved = await invited.client.put<CalendarConsent>(
    "/v1/workshops/me/calendar",
    { autoAdd: false },
  );
  assert.equal(saved.status, 200);
  await runWorker();

  const created = await admin.post<Meeting>("/v1/meetings", {
    title: "Calendar invite meeting",
    timeZone: "Asia/Kolkata",
    inviteeUserIds: [invited.userId],
    notify: "calendar",
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  await runWorker();
  const mails = mailsFor(invited.learner.email, "Calendar invite meeting");
  assert.equal(mails.length, 1, "one email");
  assert.ok(mails[0]!.calendar, "it carries the calendar invitation");
});

await test("'Email' sends the link without a calendar entry; 'In app' sends no email", async () => {
  const byEmail = await admin.post<Meeting>("/v1/meetings", {
    title: "Email only meeting",
    timeZone: "Asia/Kolkata",
    inviteeUserIds: [invited.userId],
    notify: "email",
  });
  assert.equal(byEmail.status, 201, JSON.stringify(byEmail.body));
  const inApp = await admin.post<Meeting>("/v1/meetings", {
    title: "In app meeting",
    timeZone: "Asia/Kolkata",
    inviteeUserIds: [invited.userId],
    notify: "app",
  });
  assert.equal(inApp.status, 201, JSON.stringify(inApp.body));
  await runWorker();

  const emailed = mailsFor(invited.learner.email, "Email only meeting");
  assert.equal(emailed.length, 1, "one email");
  assert.equal(emailed[0]!.calendar, undefined, "no calendar entry");
  assert.equal(
    mailsFor(invited.learner.email, "In app meeting").length,
    0,
    "no email",
  );
  const notice = await flow.database
    .selectFrom("notifications")
    .select("id")
    .where("recipient_user_id", "=", invited.userId)
    .where("type", "=", "workshop.registered")
    .where("deep_link", "=", inApp.body.data!.joinPath)
    .execute();
  assert.equal(notice.length, 1, "a notice in the app");
});

await test("'my meetings' lists the ones a person hosts or is invited to, nobody else's", async () => {
  const mine = await invited.client.get<WorkshopPublicListResponse>(
    "/v1/workshops/me/meetings",
  );
  assert.equal(mine.status, 200, JSON.stringify(mine.body));
  const titles = [...mine.body.data!.upcoming, ...mine.body.data!.past].map(
    (item) => item.title,
  );
  assert.ok(titles.includes("Calendar invite meeting"));
  assert.ok(!titles.includes("Usual size"), "not invited to that one");
  assert.ok(
    [...mine.body.data!.upcoming, ...mine.body.data!.past].every(
      (item) => item.kind === "meeting",
    ),
  );

  const outsider = await signedUpLearner(flow, "meetoutsider");
  const none = await outsider.client.get<WorkshopPublicListResponse>(
    "/v1/workshops/me/meetings",
  );
  assert.equal(none.body.data?.upcoming.length, 0);
  assert.equal(none.body.data?.past.length, 0);

  const anonymous = await flow.visitor().get("/v1/workshops/me/meetings");
  assert.equal(anonymous.status, 401);
});

await test("a meeting's notices and reminders go to the people invited, not every learner", async () => {
  const { WorkshopReminderWorker } =
    await import("../../src/modules/workshops/workshop-reminder.worker.ts");
  const startsAt = new Date(Date.now() + 2 * 24 * 60 * 60_000);
  const created = await admin.post<Meeting>("/v1/meetings", {
    title: "Reminder audience meeting",
    timeZone: "Asia/Kolkata",
    startsAt: startsAt.toISOString(),
    inviteeUserIds: [invited.userId],
    notify: "app",
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const workshopId = created.body.data!.workshop.id;

  const audience = await listWorkshopAudienceUserIds(
    flow.database,
    workshopId,
    async () => [],
  );
  assert.ok(audience.includes(invited.userId), "the invitee hears of it");
  assert.ok(
    !audience.includes(stranger.userId),
    "a learner not invited does not",
  );

  const reminders = new WorkshopReminderWorker({ database: flow.database });
  await reminders.publishDue(new Date(startsAt.getTime() - 23 * 60 * 60_000));
  const queued = (
    await flow.database
      .selectFrom("outbox_events")
      .select("payload")
      .where("event_type", "=", "workshop.reminder")
      .execute()
  )
    .map((event) => event.payload as { workshopId: string; audience: string })
    .filter((payload) => payload.workshopId === workshopId);
  assert.equal(queued.length, 1, "the day-before reminder");
  assert.equal(queued[0]!.audience, "invited");
});

// --- Changing and cancelling a meeting ---

const laterToday = (days: number) =>
  new Date(Math.floor(Date.now() / 60_000) * 60_000 + days * 24 * 60 * 60_000);

/** A meeting in two days, with these guests told by calendar invitation. */
async function scheduled(title: string, inviteeUserIds: string[]) {
  const created = await admin.post<Meeting>("/v1/meetings", {
    title,
    timeZone: "Asia/Kolkata",
    startsAt: laterToday(2).toISOString(),
    inviteeUserIds,
    notify: "calendar",
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  await runWorker();
  return created.body.data!;
}

/** The in-app notices of one kind a person has for this meeting. */
async function notices(userId: string, meeting: Meeting) {
  return await flow.database
    .selectFrom("notifications")
    .select(["title", "body"])
    .where("recipient_user_id", "=", userId)
    .where("type", "=", "workshop.updated")
    .where("deep_link", "like", `%${meeting.workshop.slug}%`)
    .execute();
}

const methodOf = (mail: { calendar?: unknown }) =>
  (mail.calendar as { method?: string } | undefined)?.method;

await test("one save moves the time and takes a guest out: who stays is told once, who left nothing", async () => {
  const stays = await signedUpLearner(flow, "meetstays");
  const leaves = await signedUpLearner(flow, "meetleaves");
  const declines = await signedUpLearner(flow, "meetdeclines");
  const before = await scheduled("Planning", [
    stays.userId,
    leaves.userId,
    declines.userId,
  ]);
  assert.equal(before.canChange, true);
  const no = await declines.client.delete(
    `/v1/workshops/${before.workshop.id}/register`,
  );
  assert.equal(no.status, 200, JSON.stringify(no.body));
  const read = await admin.get<Meeting>(`/v1/meetings/${before.workshop.id}`);
  assert.equal(read.body.data?.invitees.length, 3);
  assert.deepEqual(
    read.body.data?.invitees
      .filter((person) => person.declined)
      .map((person) => person.userId),
    [declines.userId],
  );
  // Invited together, yet always in the same order.
  assert.deepEqual(
    read.body.data?.invitees.map((person) => person.userId),
    before.invitees.map((person) => person.userId),
  );

  const change = {
    title: "Planning, moved",
    startsAt: laterToday(3).toISOString(),
    removeUserIds: [leaves.userId],
  };
  const saved = await admin.patch<Meeting>(
    `/v1/meetings/${before.workshop.id}`,
    change,
  );
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(saved.body.data?.workshop.title, "Planning, moved");
  assert.equal(
    saved.body.data?.workshop.sessions[0]?.startsAt,
    change.startsAt,
  );
  assert.equal(saved.body.data?.invitees.length, 2);
  // Saving the same again tells nobody a second time.
  await admin.patch(`/v1/meetings/${before.workshop.id}`, change);
  await runWorker();

  const told = await notices(stays.userId, before);
  assert.equal(told.length, 1, "one notice");
  assert.equal(told[0]!.title, "Meeting time changed");
  assert.match(told[0]!.body, /^Planning, moved now starts .* 60 minutes/);
  const mails = mailsFor(stays.learner.email, "Planning, moved");
  assert.equal(mails.length, 1, "one email");
  // Their calendar entry came with the invitation, so it is moved too.
  assert.equal(methodOf(mails[0]!), "REQUEST");

  for (const person of [leaves, declines]) {
    assert.equal((await notices(person.userId, before)).length, 0);
    assert.equal(
      mailsFor(person.learner.email, "Planning, moved").length,
      0,
      "no email",
    );
  }
  const joining = await leaves.client.post(
    `/v1/workshops/${before.workshop.id}/sessions/${before.sessionId}/live/join`,
  );
  assert.equal(joining.status, 403, JSON.stringify(joining.body));
  assert.equal(joining.body.error?.code, "MEETING_INVITE_REQUIRED");

  // A new name alone is nobody's message.
  await admin.patch(`/v1/meetings/${before.workshop.id}`, {
    title: "Planning again",
  });
  await runWorker();
  assert.equal((await notices(stays.userId, before)).length, 1);
});

await test("a time in the past, or a new time for a meeting that has started, is refused", async () => {
  const meeting = await scheduled("No past", []);
  const past = await admin.patch(`/v1/meetings/${meeting.workshop.id}`, {
    startsAt: laterToday(-1).toISOString(),
  });
  assert.equal(past.status, 400, JSON.stringify(past.body));
  assert.equal(past.body.error?.message, "Pick a time from now on.");

  const running = await admin.post<Meeting>("/v1/meetings", {
    title: "Running",
    timeZone: "Asia/Kolkata",
  });
  const moved = await admin.patch(
    `/v1/meetings/${running.body.data!.workshop.id}`,
    { startsAt: laterToday(1).toISOString() },
  );
  assert.equal(moved.status, 409, JSON.stringify(moved.body));
  assert.equal(moved.body.error?.code, "MEETING_STARTED");
  const renamed = await admin.patch(
    `/v1/meetings/${running.body.data!.workshop.id}`,
    { title: "Still running" },
  );
  assert.equal(renamed.status, 200, JSON.stringify(renamed.body));

  // Once it is over, nothing about it changes.
  await flow.database
    .updateTable("workshop_sessions")
    .set({
      starts_at: new Date(Date.now() - 2 * 60 * 60_000),
      ends_at: new Date(Date.now() - 60 * 60_000),
    })
    .where("workshop_id", "=", meeting.workshop.id)
    .execute();
  for (const response of [
    await admin.patch(`/v1/meetings/${meeting.workshop.id}`, { title: "Late" }),
    await admin.post(`/v1/meetings/${meeting.workshop.id}/cancel`),
  ]) {
    assert.equal(response.status, 409, JSON.stringify(response.body));
    assert.equal(response.body.error?.code, "MEETING_ENDED");
  }
});

await test("only the person who made a meeting changes or cancels it; other staff keep link access", async () => {
  const meeting = await scheduled("Someone else's", [invited.userId]);
  await flow.database
    .updateTable("workshops")
    .set({ host_user_id: stranger.userId, created_by: stranger.userId })
    .where("id", "=", meeting.workshop.id)
    .execute();
  const read = await admin.get<Meeting>(`/v1/meetings/${meeting.workshop.id}`);
  assert.equal(read.body.data?.canChange, false);

  const path = `/v1/meetings/${meeting.workshop.id}`;
  for (const response of [
    await admin.patch(path, { title: "Mine now" }),
    await admin.patch(path, { startsAt: laterToday(4).toISOString() }),
    await admin.patch(path, { durationMinutes: 30 }),
    await admin.patch(path, { removeUserIds: [invited.userId] }),
    await admin.post(`${path}/cancel`),
  ]) {
    assert.equal(response.status, 403, JSON.stringify(response.body));
    assert.equal(response.body.error?.code, "MEETING_NOT_YOURS");
  }
  // The workshop screens' own endpoints are not a way around it.
  const workshops = `/v1/workshops/admin/${meeting.workshop.id}`;
  for (const response of [
    await admin.patch(workshops, { title: "Mine now" }),
    await admin.post(`${workshops}/cancel`, { reason: "Not happening" }),
    await admin.post(`${workshops}/unpublish`),
    await admin.delete(`${workshops}/registrants/${invited.userId}`),
    await admin.delete(workshops),
  ]) {
    assert.equal(response.status, 409, JSON.stringify(response.body));
    assert.equal(response.body.error?.code, "WORKSHOP_IS_MEETING");
  }
  const opened = await admin.patch(path, { linkAccess: "anyone" });
  assert.equal(opened.status, 200, JSON.stringify(opened.body));
});

await test("a moved meeting is reminded before its new time, even if the old one was reminded", async () => {
  const { WorkshopReminderWorker } =
    await import("../../src/modules/workshops/workshop-reminder.worker.ts");
  const reminders = new WorkshopReminderWorker({ database: flow.database });
  const meeting = await scheduled("Reminded twice", [invited.userId]);
  const session = meeting.workshop.sessions[0]!;
  const sent = async () =>
    (
      await flow.database
        .selectFrom("outbox_events")
        .select("payload")
        .where("event_type", "=", "workshop.reminder")
        .execute()
    )
      .map((event) => event.payload as { sessionId: string; startsAt: string })
      .filter((payload) => payload.sessionId === session.id)
      .map((payload) => payload.startsAt);
  const dayBefore = (startsAt: string) =>
    new Date(new Date(startsAt).getTime() - 23 * 60 * 60_000);

  await reminders.publishDue(dayBefore(session.startsAt));
  assert.deepEqual(await sent(), [session.startsAt]);

  const newStart = laterToday(3).toISOString();
  await admin.patch(`/v1/meetings/${meeting.workshop.id}`, {
    startsAt: newStart,
  });
  await reminders.publishDue(dayBefore(newStart));
  await reminders.publishDue(dayBefore(newStart));
  assert.deepEqual((await sent()).sort(), [session.startsAt, newStart].sort());
});

await test("cancelling tells the guests once, takes it from their calendar and shuts the link", async () => {
  const guest = await signedUpLearner(flow, "meetcancelled");
  const meeting = await scheduled("Called off", [guest.userId]);
  const path = `/v1/meetings/${meeting.workshop.id}/cancel`;
  const first = await admin.post<Meeting>(path);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(first.body.data?.workshop.status, "cancelled");
  const second = await admin.post<Meeting>(path);
  assert.equal(second.status, 200, JSON.stringify(second.body));
  await runWorker();

  const told = await notices(guest.userId, meeting);
  assert.equal(told.length, 1, "told once");
  assert.equal(told[0]!.title, "Meeting cancelled");
  assert.equal(told[0]!.body, "Called off was cancelled.");
  const mails = mailsFor(guest.learner.email, "Called off");
  assert.deepEqual(mails.map(methodOf), ["REQUEST", "CANCEL"]);

  for (const person of [guest, stranger]) {
    const joining = await person.client.post(
      `/v1/workshops/${meeting.workshop.id}/sessions/${meeting.sessionId}/live/join`,
    );
    assert.equal(joining.status, 409, JSON.stringify(joining.body));
    assert.equal(joining.body.error?.message, "This meeting was cancelled.");
  }
  const mine = await guest.client.get<WorkshopPublicListResponse>(
    "/v1/workshops/me/meetings",
  );
  assert.equal(mine.body.data?.upcoming.length, 0);
  const listed = await admin.get<WorkshopAdminListResponse>(
    "/v1/workshops/admin?tab=meetings",
  );
  assert.ok(
    !listed.body.data?.items.some((item) => item.id === meeting.workshop.id),
  );
  const edit = await admin.patch(`/v1/meetings/${meeting.workshop.id}`, {
    title: "Back again",
  });
  assert.equal(edit.status, 409, JSON.stringify(edit.body));
});

await test("a reminder still waiting when its meeting is moved or cancelled is not sent", async () => {
  const { WorkshopReminderWorker } =
    await import("../../src/modules/workshops/workshop-reminder.worker.ts");
  const reminders = new WorkshopReminderWorker({ database: flow.database });
  const guest = await signedUpLearner(flow, "meetstale");
  const kept = await scheduled("Reminder kept", [guest.userId]);
  const moved = await scheduled("Reminder moved", [guest.userId]);
  const off = await scheduled("Reminder called off", [guest.userId]);
  await reminders.publishDue(
    new Date(laterToday(2).getTime() - 23 * 60 * 60_000),
  );
  const change = await admin.patch(`/v1/meetings/${moved.workshop.id}`, {
    startsAt: laterToday(3).toISOString(),
  });
  assert.equal(change.status, 200, JSON.stringify(change.body));
  const cancelled = await admin.post(`/v1/meetings/${off.workshop.id}/cancel`);
  assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
  await runWorker();

  const reminded = async () =>
    (
      await flow.database
        .selectFrom("notifications")
        .select("deep_link")
        .where("recipient_user_id", "=", guest.userId)
        .where("type", "=", "workshop.reminder")
        .execute()
    )
      .map((notice) => notice.deep_link)
      .sort();
  const keptLink = `/workshops/${kept.workshop.slug}`;
  assert.deepEqual(await reminded(), [keptLink]);

  // Back at the old time: reminded now, and nobody a second time.
  const back = await admin.patch(`/v1/meetings/${moved.workshop.id}`, {
    startsAt: moved.workshop.sessions[0]!.startsAt,
  });
  assert.equal(back.status, 200, JSON.stringify(back.body));
  for (let round = 0; round < 2; round += 1) {
    await reminders.publishDue(
      new Date(laterToday(2).getTime() - 23 * 60 * 60_000),
    );
    await runWorker();
  }
  assert.deepEqual(
    await reminded(),
    [keptLink, `/workshops/${moved.workshop.slug}`].sort(),
  );
});

/** A meeting whose reminder waits, and then moves an hour on. */
async function reminderMovedAway(name: string) {
  const { WorkshopReminderWorker } =
    await import("../../src/modules/workshops/workshop-reminder.worker.ts");
  const reminders = new WorkshopReminderWorker({ database: flow.database });
  const guest = await signedUpLearner(flow, name);
  const meeting = await scheduled(`Moved on ${name}`, [guest.userId]);
  const { id, startsAt } = meeting.workshop.sessions[0]!;
  await reminders.publishDue(
    new Date(new Date(startsAt).getTime() - 23 * 60 * 60_000),
  );
  const moveTo = async (to: string) => {
    const moved = await admin.patch(`/v1/meetings/${meeting.workshop.id}`, {
      startsAt: to,
    });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
  };
  await moveTo(laterToday(3).toISOString());
  return {
    moveBack: () => moveTo(startsAt),
    waiting: () =>
      flow.database
        .selectFrom("outbox_events")
        .select(["id", "status"])
        .where("event_type", "=", "workshop.reminder")
        .where(sql<string>`payload->>'sessionId'`, "=", id)
        .execute(),
    reminded: async () =>
      (
        await flow.database
          .selectFrom("notifications")
          .select("id")
          .where("recipient_user_id", "=", guest.userId)
          .where("type", "=", "workshop.reminder")
          .where("deep_link", "=", `/workshops/${meeting.workshop.slug}`)
          .execute()
      ).length,
  };
}

await test("a stale reminder another worker has taken over is left to that worker", async () => {
  // This one took too long.
  const taken = await reminderMovedAway("meetlease");
  const [row] = await taken.waiting();
  afterStaleReminder = () =>
    flow.database
      .updateTable("outbox_events")
      .set({ locked_until: new Date(Date.now() + 60 * 60_000) })
      .where("id", "=", row!.id)
      .execute();
  await runWorker();
  assert.deepEqual(await taken.waiting(), [
    { id: row!.id, status: "processing" },
  ]);
});

await test("a reminder whose old time is back the moment it is dropped is sent, once", async () => {
  const back = await reminderMovedAway("meetback");
  afterStaleReminder = back.moveBack;
  await runWorker();
  assert.equal(await back.reminded(), 1);
});

await test("only a calendar entry that was really sent is moved or taken away", async () => {
  // The invitation could not be delivered: there is nothing to move.
  const bounced = await signedUpLearner(flow, "meetbounced");
  const meeting = await scheduled("Never arrived", [bounced.userId]);
  await flow.database
    .updateTable("notification_deliveries")
    .set({ status: "failed" })
    .where("channel", "=", "email")
    .where("destination", "=", bounced.learner.email.toLowerCase())
    .execute();
  await admin.patch(`/v1/meetings/${meeting.workshop.id}`, {
    startsAt: laterToday(3).toISOString(),
  });
  await runWorker();
  assert.deepEqual(
    mailsFor(bounced.learner.email, "Never arrived now starts").map(methodOf),
    [undefined],
  );

  // Cancelled before the invitation went out: only the cancellation is told.
  const early = await signedUpLearner(flow, "meetearly");
  const created = await admin.post<Meeting>("/v1/meetings", {
    title: "Off at once",
    timeZone: "Asia/Kolkata",
    startsAt: laterToday(2).toISOString(),
    inviteeUserIds: [early.userId],
    notify: "calendar",
  });
  await admin.post(`/v1/meetings/${created.body.data!.workshop.id}/cancel`);
  await runWorker();
  const told = mailsFor(early.learner.email, "Off at once");
  assert.deepEqual(told.map(methodOf), [undefined]);
  assert.match(told[0]!.text, /was cancelled/);
  const inApp = await flow.database
    .selectFrom("notifications")
    .select("type")
    .where("recipient_user_id", "=", early.userId)
    .where("type", "like", "workshop.%")
    .execute();
  assert.deepEqual(
    inApp.map((notice) => notice.type),
    ["workshop.updated"],
  );
});

await test("nobody is invited to a meeting that is cancelled in the same moment", async () => {
  const late = await signedUpLearner(flow, "meetlate");
  const ways = [
    (id: string) =>
      admin.post(`/v1/meetings/${id}/invite`, { userIds: [late.userId] }),
    (id: string) =>
      admin.post(`/v1/workshops/admin/${id}/registrants`, {
        email: late.learner.email,
      }),
    (id: string) =>
      admin.post(`/v1/workshops/admin/${id}/registrants/import`, {
        rows: [{ email: late.learner.email }],
      }),
  ];
  for (const [index, invite] of ways.entries()) {
    const meeting = await scheduled(`Too late ${index}`, []);
    const answer = await whileWorkshopChanges(
      flow.database,
      meeting.workshop.id,
      (trx) =>
        trx
          .updateTable("workshops")
          .set({ status: "cancelled", cancelled_at: new Date() })
          .where("id", "=", meeting.workshop.id)
          .execute(),
      () => invite(meeting.workshop.id),
    );
    assert.equal(answer.status, 409, JSON.stringify(answer.body));
    const registered = await flow.database
      .selectFrom("workshop_registrations")
      .select("id")
      .where("workshop_id", "=", meeting.workshop.id)
      .execute();
    assert.equal(registered.length, 0);
    const queued = await flow.database
      .selectFrom("outbox_events")
      .select("payload")
      .where("event_type", "=", "workshop.registered")
      .execute();
    assert.ok(
      !queued.some(
        (event) =>
          (event.payload as { workshopId: string }).workshopId ===
          meeting.workshop.id,
      ),
      "no invitation queued",
    );
  }
});

await test("a meeting that starts while its move waits for another save is not moved", async () => {
  const meeting = await scheduled("Started meanwhile", []);
  const id = meeting.workshop.id;
  const answer = await whileWorkshopChanges(
    flow.database,
    id,
    (trx) =>
      trx
        .updateTable("workshop_sessions")
        .set({ starts_at: new Date() })
        .where("workshop_id", "=", id)
        .execute(),
    () =>
      admin.patch<Meeting>(`/v1/meetings/${id}`, {
        startsAt: laterToday(3).toISOString(),
      }),
  );
  assert.equal(answer.status, 409, JSON.stringify(answer.body));
  assert.equal(answer.body.error?.code, "MEETING_STARTED");
});

await flow.close();
