/**
 * Meetings: the team opens a room in one step, invites people or shares
 * the link, and learners choose once whether classes go to their calendar.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { MEETING_OPEN_ENDED_MINUTES } from "@veolms/contracts";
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
  handlers: { listActiveCourseRecipientUserIds: async () => [] },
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
  const { listWorkshopAudienceUserIds } =
    await import("../../src/modules/workshops/workshop-audience.ts");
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

await flow.close();
