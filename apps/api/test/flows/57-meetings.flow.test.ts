/**
 * Meetings: the team opens a room in one step, invites people or shares
 * the link, and learners choose once whether classes go to their calendar.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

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

await flow.close();
