/**
 * Live classes in our own room (live-classes/prd-v2/15): a workshop session
 * with delivery "live" runs on a LiveKit server instead of a meeting link.
 * The API owns the seat cap: people get a live seat (camera, mic) while
 * there is room and a viewer seat (hidden, watching the class stream)
 * after that; the host can let a viewer onto the call, send someone back
 * to watching, remove them, change the cap and end the class.
 *
 * The host can also lock learners' mics, cameras and chat, turn off
 * someone's mic or camera, and choose how watchers get the class (low
 * delay or standard, with or without a replay). Staff can email a
 * workshop's details to its learners again.
 *
 * LiveKit itself is a fake (setup/fake-livekit.ts) that answers the API's
 * calls; "being in the room" is what a test says with `connect`.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";

import type {
  Meeting,
  EmailWorkshopLearnersResponse,
  LiveJoinResponse,
  LiveModerateResponse,
  LiveRoomStatus,
  WorkshopAdmin,
} from "@veolms/contracts";

import { AccessToken } from "livekit-server-sdk";
import { FakeLiveKit } from "./setup/fake-livekit.ts";
import { FLOW_ADMIN } from "./setup/flow-fixtures.ts";

// The API reads LIVE_NODES once, when its config is first imported, so the
// fake server runs (and its address is known) before the app is loaded.
const livekit = new FakeLiveKit();
await livekit.start();
process.env.LIVE_NODES = livekit.nodesEnv();

const { signedInAdmin, signedUpLearner, startFlowApp } =
  await import("./setup/flow-app.ts");
const { createCourse, enrollForFree } = await import("./setup/flow-courses.ts");

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);

const MINUTE = 60_000;

/** A LiveKit webhook delivery, signed as the live server signs it. */
async function liveWebhook(event: Record<string, unknown>) {
  const body = JSON.stringify(event);
  const token = new AccessToken(livekit.apiKey, livekit.apiSecret);
  token.sha256 = createHash("sha256").update(body).digest("base64");
  return await admin.request("POST", "/v1/live/webhook", body, {
    authorization: await token.toJwt(),
    "content-type": "application/webhook+json",
  });
}

/** The grants inside a LiveKit token (read without checking the signature). */
function grantsOf(token: string): {
  canPublish?: boolean;
  canSubscribe?: boolean;
  canPublishData?: boolean;
  hidden?: boolean;
  roomAdmin?: boolean;
  room?: string;
} {
  const payload = JSON.parse(
    Buffer.from(token.split(".")[1]!, "base64url").toString("utf8"),
  ) as { video?: Record<string, unknown> };
  return payload.video ?? {};
}

// A course workshop with one live session that opens for joining now and
// one call seat, so the second learner is a viewer.
const course = await createCourse(flow, {
  title: "Live class course",
  pricing: "free",
});
const created = await admin.post<WorkshopAdmin>("/v1/workshops/admin", {
  title: "Live class",
  summary: "A class in our own room.",
  courseId: course.id,
  sessions: [
    {
      startsAt: new Date(Date.now() + 10 * MINUTE).toISOString(),
      endsAt: new Date(Date.now() + 70 * MINUTE).toISOString(),
      timeZone: "Asia/Kolkata",
      delivery: "live",
      liveSeatCap: 1,
      joinUrl: null,
      passcode: null,
    },
  ],
});
assert.equal(created.status, 201, JSON.stringify(created.body));
const published = await admin.post<WorkshopAdmin>(
  `/v1/workshops/admin/${created.body.data!.id}/publish`,
);
assert.equal(published.status, 200, JSON.stringify(published.body));
const workshop = published.body.data!;
const session = workshop.sessions[0]!;
const live = `/v1/workshops/${workshop.id}/sessions/${session.id}/live`;
const room = `ws-${session.id}`;

const first = await signedUpLearner(flow, "livefirst");
const second = await signedUpLearner(flow, "livesecond");
const outsider = await signedUpLearner(flow, "liveoutsider");
for (const learner of [first, second]) {
  assert.equal((await enrollForFree(learner.client, course)).status, 200);
  const registered = await learner.client.post(
    `/v1/workshops/${workshop.id}/register`,
  );
  assert.equal(registered.status, 201, JSON.stringify(registered.body));
}

async function attendance(userId: string) {
  return await flow.database
    .selectFrom("live_attendance")
    .select(["seat", "role", "left_at"])
    .where("session_id", "=", session.id)
    .where("user_id", "=", userId)
    .orderBy("joined_at", "asc")
    .execute();
}

async function sessionRow() {
  return await flow.database
    .selectFrom("workshop_sessions")
    .select(["live_state", "live_egress_id", "live_seat_cap", "live_node"])
    .where("id", "=", session.id)
    .executeTakeFirstOrThrow();
}

await test("the session is saved as live with its seat cap, and the meeting-link Join refuses it", async () => {
  assert.equal(session.delivery, "live");
  assert.equal(session.liveSeatCap, 1);
  // Left out when created: low delay, with a replay.
  assert.equal(session.liveStreamMode, "low-delay");
  assert.equal(session.liveRecord, true);

  const join = await first.client.request(
    "GET",
    `/v1/workshops/${workshop.id}/sessions/${session.id}/join`,
  );
  assert.equal(join.status, 409);
  assert.equal(join.body.error?.code, "WORKSHOP_SESSION_IS_LIVE_ROOM");
});

await test("before the host starts, learners wait: no seat, no token, nothing recorded", async () => {
  const peek = await first.client.get<LiveJoinResponse>(live);
  assert.equal(peek.status, 200, JSON.stringify(peek.body));
  assert.equal(peek.body.data?.state, "idle");
  assert.equal(peek.body.data?.seat, null);
  assert.equal(peek.body.data?.token, null);
  assert.equal(peek.body.data?.seatCap, 1);
  assert.equal(peek.body.data?.role, "participant");

  const join = await first.client.post<LiveJoinResponse>(`${live}/join`);
  assert.equal(join.status, 200);
  assert.equal(join.body.data?.state, "idle");
  assert.equal(join.body.data?.token, null);
  assert.deepEqual(await attendance(first.userId), []);
});

await test("only the host and staff start a class; strangers are kept out", async () => {
  const learnerStart = await first.client.post(`${live}/start`);
  assert.equal(learnerStart.status, 403);
  assert.equal(learnerStart.body.error?.code, "LIVE_HOST_ONLY");

  const stranger = await outsider.client.get(live);
  assert.equal(stranger.status, 403);
  assert.equal(stranger.body.error?.code, "WORKSHOP_NOT_REGISTERED");

  const anonymous = await flow.visitor().get(live);
  assert.equal(anonymous.status, 401);
});

await test("the host starts the class: a room on the live server and the class stream", async () => {
  const started = await admin.post<LiveRoomStatus>(`${live}/start`);
  assert.equal(started.status, 200, JSON.stringify(started.body));
  assert.equal(started.body.data?.state, "live");
  assert.equal(started.body.data?.node, "flow");
  assert.equal(started.body.data?.seatCap, 1);
  assert.equal(started.body.data?.streaming, true);
  assert.ok(livekit.rooms.has(room));
  assert.equal(livekit.egresses.size, 1);

  // Starting again while live changes nothing.
  const again = await admin.post<LiveRoomStatus>(`${live}/start`);
  assert.equal(again.status, 200);
  assert.equal(livekit.egresses.size, 1);
});

await test("the first learner gets the live seat; a peek records nothing", async () => {
  const peek = await first.client.get<LiveJoinResponse>(live);
  assert.equal(peek.body.data?.state, "live");
  assert.equal(peek.body.data?.seat, "live");
  assert.equal(peek.body.data?.token, null);
  assert.deepEqual(await attendance(first.userId), []);

  const join = await first.client.post<LiveJoinResponse>(`${live}/join`);
  assert.equal(join.status, 200, JSON.stringify(join.body));
  const data = join.body.data!;
  assert.equal(data.seat, "live");
  assert.equal(data.serverUrl, "wss://live.flow.test");
  assert.equal(data.liveSeatsUsed, 1);
  assert.match(data.stream?.playlistUrl ?? "", /\/live\.m3u8/);
  const grants = grantsOf(data.token!);
  assert.equal(grants.room, room);
  assert.equal(grants.canPublish, true);
  assert.equal(grants.hidden, false);
  assert.equal(grants.roomAdmin, false);
  assert.deepEqual(
    (await attendance(first.userId)).map((row) => row.seat),
    ["live"],
  );
  livekit.connect(room, first.userId, "live");
});

await test("a stream that gave up before anyone spoke is started again when someone joins", async () => {
  const before = await sessionRow();
  livekit.abortStreams();
  // The API checks the stream at most every 15 s per class, and the first
  // learner's join just checked it; the clock moves past that window
  // instead of the test waiting.
  const realNow = Date.now;
  Date.now = () => realNow() + 20_000;
  try {
    const join = await second.client.post<LiveJoinResponse>(`${live}/join`);
    assert.equal(join.status, 200, JSON.stringify(join.body));
  } finally {
    Date.now = realNow;
  }
  const after = await sessionRow();
  assert.notEqual(after.live_egress_id, before.live_egress_id);
  assert.equal(
    livekit.egresses.get(after.live_egress_id!)?.status,
    "EGRESS_STARTING",
  );
  assert.equal(livekit.egresses.size, 2);
});

await test("once the call is full the next learner watches: hidden, data only", async () => {
  const join = await second.client.post<LiveJoinResponse>(`${live}/join`);
  assert.equal(join.status, 200);
  const data = join.body.data!;
  assert.equal(data.seat, "viewer");
  assert.equal(data.liveSeatsUsed, 1);
  assert.match(data.stream?.playlistUrl ?? "", /\/live\.m3u8/);
  const grants = grantsOf(data.token!);
  assert.equal(grants.hidden, true);
  assert.equal(grants.canPublish, false);
  assert.equal(grants.canSubscribe, false);
  assert.equal(grants.canPublishData, true);
  livekit.connect(room, second.userId, "viewer");

  const status = await admin.get<LiveRoomStatus>(`${live}/status`);
  assert.equal(status.body.data?.liveSeatsUsed, 1);
  assert.equal(status.body.data?.viewers, 1);

  const learnerStatus = await first.client.get(`${live}/status`);
  assert.equal(learnerStatus.status, 403);
});

await test("the host lets the viewer onto the call, and the seat stays theirs on rejoin", async () => {
  const admitted = await admin.put<LiveRoomStatus>(
    `${live}/participants/${second.userId}/seat`,
    { seat: "live" },
  );
  assert.equal(admitted.status, 200, JSON.stringify(admitted.body));
  const inRoom = livekit.rooms.get(room)!.get(second.userId)!;
  assert.equal(inRoom.permission.canPublish, true);
  assert.equal(inRoom.permission.hidden, false);
  assert.equal(admitted.body.data?.liveSeatsUsed, 2);

  // Over the cap now, but a refresh does not send them back to watching.
  const rejoin = await second.client.post<LiveJoinResponse>(`${live}/join`);
  assert.equal(rejoin.body.data?.seat, "live");

  const learnerAdmit = await first.client.put(
    `${live}/participants/${second.userId}/seat`,
    { seat: "live" },
  );
  assert.equal(learnerAdmit.status, 403);

  const nobody = await admin.put(
    `${live}/participants/${outsider.userId}/seat`,
    { seat: "live" },
  );
  assert.equal(nobody.status, 404);
  assert.equal(nobody.body.error?.code, "LIVE_PARTICIPANT_NOT_FOUND");
});

await test("the host sends someone back to watching and changes the cap mid-class", async () => {
  const back = await admin.put<LiveRoomStatus>(
    `${live}/participants/${second.userId}/seat`,
    { seat: "viewer" },
  );
  assert.equal(back.status, 200);
  const inRoom = livekit.rooms.get(room)!.get(second.userId)!;
  assert.equal(inRoom.permission.hidden, true);
  assert.equal(inRoom.permission.canPublish, false);
  assert.equal(back.body.data?.viewers, 1);

  const raised = await admin.put<LiveRoomStatus>(`${live}/seat-cap`, {
    seatCap: 2,
  });
  assert.equal(raised.status, 200, JSON.stringify(raised.body));
  assert.equal(raised.body.data?.seatCap, 2);
  assert.equal((await sessionRow()).live_seat_cap, 2);

  const learnerCap = await first.client.put(`${live}/seat-cap`, {
    seatCap: 150,
  });
  assert.equal(learnerCap.status, 403);
});

await test("the host removes someone from the room", async () => {
  const removed = await admin.delete<LiveRoomStatus>(
    `${live}/participants/${second.userId}`,
  );
  assert.equal(removed.status, 200, JSON.stringify(removed.body));
  assert.equal(livekit.rooms.get(room)!.has(second.userId), false);
});

await test("the host locks learners' mic and chat: kept on the room and applied to those on the call", async () => {
  const locks = { microphone: false, camera: true, chat: false };
  const learnerLocks = await first.client.put(`${live}/locks`, locks);
  assert.equal(learnerLocks.status, 403);
  assert.equal(learnerLocks.body.error?.code, "LIVE_HOST_ONLY");

  const locked = await admin.put<LiveRoomStatus>(`${live}/locks`, locks);
  assert.equal(locked.status, 200, JSON.stringify(locked.body));
  assert.deepEqual(locked.body.data?.locks, locks);

  // The room keeps what was there (which class, the stream run) and adds
  // the locks, so people who join later get them too.
  const metadata = livekit.metadataOf(room);
  assert.deepEqual(metadata.locks, locks);
  assert.equal(metadata.sessionId, session.id);
  assert.equal(typeof metadata.streamRun, "number");

  const sources = livekit.rooms.get(room)!.get(first.userId)!.permission
    .canPublishSources;
  assert.ok(sources?.includes("CAMERA"), JSON.stringify(sources));
  assert.ok(!sources?.includes("MICROPHONE"), JSON.stringify(sources));

  const status = await admin.get<LiveRoomStatus>(`${live}/status`);
  assert.deepEqual(status.body.data?.locks, locks);

  const opened = await admin.put<LiveRoomStatus>(`${live}/locks`, {
    microphone: true,
    camera: true,
    chat: true,
  });
  assert.equal(opened.status, 200);
  const reopened = livekit.rooms.get(room)!.get(first.userId)!.permission
    .canPublishSources;
  assert.ok(reopened?.includes("MICROPHONE"), JSON.stringify(reopened));
});

await test("the host turns off everyone's mic, or one person's camera", async () => {
  const mic = livekit.publish(room, first.userId, "MICROPHONE");
  const camera = livekit.publish(room, first.userId, "CAMERA");

  const learnerMute = await first.client.post(`${live}/moderate`, {
    action: "mute",
  });
  assert.equal(learnerMute.status, 403);

  const muted = await admin.post<LiveModerateResponse>(`${live}/moderate`, {
    action: "mute",
  });
  assert.equal(muted.status, 200, JSON.stringify(muted.body));
  assert.equal(muted.body.data?.affected, 1);
  assert.equal(mic.muted, true);
  assert.equal(camera.muted, false);

  // Already off: nothing more to turn off.
  const again = await admin.post<LiveModerateResponse>(`${live}/moderate`, {
    action: "mute",
  });
  assert.equal(again.body.data?.affected, 0);

  const cameraOff = await admin.post<LiveModerateResponse>(`${live}/moderate`, {
    action: "camera-off",
    userId: first.userId,
  });
  assert.equal(cameraOff.status, 200, JSON.stringify(cameraOff.body));
  assert.equal(cameraOff.body.data?.affected, 1);
  assert.equal(camera.muted, true);

  const nobody = await admin.post(`${live}/moderate`, {
    action: "mute",
    userId: outsider.userId,
  });
  assert.equal(nobody.status, 404);
  assert.equal(nobody.body.error?.code, "LIVE_PARTICIPANT_NOT_FOUND");
});

await test("the host keeps one learner's mic off for the rest of the meeting", async () => {
  const mic = livekit.publish(room, first.userId, "MICROPHONE");
  const sourcesOf = () =>
    livekit.rooms.get(room)!.get(first.userId)!.permission.canPublishSources ??
    [];

  const learnerBlock = await second.client.post(`${live}/moderate`, {
    action: "block-mic",
    userId: first.userId,
  });
  assert.equal(learnerBlock.status, 403);

  const noTarget = await admin.post(`${live}/moderate`, {
    action: "block-mic",
  });
  assert.equal(noTarget.status, 400);

  const self = await admin.post(`${live}/moderate`, {
    action: "block-mic",
    userId: FLOW_ADMIN.id,
  });
  assert.equal(self.status, 400);
  assert.equal(self.body.error?.code, "LIVE_BLOCK_SELF");

  const blocked = await admin.post<LiveModerateResponse>(`${live}/moderate`, {
    action: "block-mic",
    userId: first.userId,
  });
  assert.equal(blocked.status, 200, JSON.stringify(blocked.body));
  assert.equal(mic.muted, true);
  assert.ok(!sourcesOf().includes("MICROPHONE"), JSON.stringify(sourcesOf()));
  assert.ok(sourcesOf().includes("CAMERA"), JSON.stringify(sourcesOf()));
  assert.deepEqual(livekit.metadataOf(room).micBlocked, [first.userId]);

  // Coming back in doesn't give the mic back.
  const rejoin = await first.client.post<LiveJoinResponse>(`${live}/join`);
  assert.equal(rejoin.status, 200);
  const sources = (
    grantsOf(rejoin.body.data!.token!) as { canPublishSources?: string[] }
  ).canPublishSources;
  assert.ok(
    sources && !sources.map(String).some((source) => /micro/i.test(source)),
    JSON.stringify(sources),
  );

  // Nor does the host changing the room's locks.
  const locked = await admin.put(`${live}/locks`, {
    microphone: true,
    camera: true,
    chat: true,
  });
  assert.equal(locked.status, 200);
  assert.ok(!sourcesOf().includes("MICROPHONE"), JSON.stringify(sourcesOf()));

  const allowed = await admin.post<LiveModerateResponse>(`${live}/moderate`, {
    action: "allow-mic",
    userId: first.userId,
  });
  assert.equal(allowed.status, 200, JSON.stringify(allowed.body));
  assert.ok(sourcesOf().includes("MICROPHONE"), JSON.stringify(sourcesOf()));
  assert.deepEqual(livekit.metadataOf(room).micBlocked, []);
});

await test("lowering the cap sends the quietest, latest learners to watching", async () => {
  // Both learners on the call; the first has their camera on.
  const back = await second.client.post<LiveJoinResponse>(`${live}/join`);
  assert.equal(back.body.data?.seat, "live", JSON.stringify(back.body));
  livekit.connect(room, second.userId, "live");
  livekit.publish(room, first.userId, "CAMERA");

  const lowered = await admin.put<LiveRoomStatus>(`${live}/seat-cap`, {
    seatCap: 1,
  });
  assert.equal(lowered.status, 200, JSON.stringify(lowered.body));
  const people = livekit.rooms.get(room)!;
  assert.equal(people.get(second.userId)!.permission.hidden, true);
  assert.equal(people.get(second.userId)!.permission.canPublish, false);
  assert.equal(people.get(first.userId)!.permission.hidden, false);
  assert.equal(lowered.body.data?.liveSeatsUsed, 1);
  assert.equal(lowered.body.data?.viewers, 1);

  // Reloading doesn't win the seat back: their latest join was watching.
  const reload = await second.client.post<LiveJoinResponse>(`${live}/join`);
  assert.equal(reload.body.data?.seat, "viewer", JSON.stringify(reload.body));

  const restored = await admin.put(`${live}/seat-cap`, { seatCap: 2 });
  assert.equal(restored.status, 200);
  // Out again, so the tests below start with nobody watching.
  const removed = await admin.delete(`${live}/participants/${second.userId}`);
  assert.equal(removed.status, 200);
});

await test("class pages report what went wrong for the server log", async () => {
  const reported = await first.client.post<{ ok: true }>(`${live}/events`, {
    events: [
      { kind: "reconnecting", detail: "signal lost" },
      { kind: "reconnected", ms: 1200 },
    ],
  });
  assert.equal(reported.status, 200, JSON.stringify(reported.body));
  assert.equal(reported.body.data?.ok, true);

  const empty = await first.client.post(`${live}/events`, { events: [] });
  assert.equal(empty.status, 400);

  const anonymous = await flow
    .visitor()
    .post(`${live}/events`, { events: [{ kind: "rejoin" }] });
  assert.equal(anonymous.status, 401);
});

await test("the host changes how watchers get the class: the stream starts over", async () => {
  const learnerChange = await first.client.put(`${live}/stream`, {
    mode: "standard",
  });
  assert.equal(learnerChange.status, 403);

  const nothing = await admin.put(`${live}/stream`, {});
  assert.equal(nothing.status, 400);

  const before = await sessionRow();
  const runBefore = livekit.metadataOf(room).streamRun;
  const standard = await admin.put<LiveRoomStatus>(`${live}/stream`, {
    mode: "standard",
  });
  assert.equal(standard.status, 200, JSON.stringify(standard.body));
  assert.equal(standard.body.data?.streamMode, "standard");
  assert.equal(standard.body.data?.record, true);
  assert.equal(standard.body.data?.streaming, true);
  const after = await sessionRow();
  assert.notEqual(after.live_egress_id, before.live_egress_id);
  assert.equal(
    livekit.egresses.get(before.live_egress_id!)?.status,
    "EGRESS_COMPLETE",
  );
  // Watchers' players see a new run and load the new playlist; the locks
  // set before stay on the room.
  assert.notEqual(livekit.metadataOf(room).streamRun, runBefore);
  assert.deepEqual(livekit.metadataOf(room).locks, {
    microphone: true,
    camera: true,
    chat: true,
  });
});

await test("without a replay the stream runs only while someone watches", async () => {
  // Nobody is watching (the one on the call has a live seat).
  const running = (await sessionRow()).live_egress_id;
  const off = await admin.put<LiveRoomStatus>(`${live}/stream`, {
    record: false,
  });
  assert.equal(off.status, 200, JSON.stringify(off.body));
  assert.equal(off.body.data?.record, false);
  assert.equal(off.body.data?.streaming, false);
  assert.equal(livekit.egresses.get(running!)?.status, "EGRESS_COMPLETE");
  assert.equal((await sessionRow()).live_egress_id, null);

  // Back on, and back to low delay: the stream runs again for the replay.
  const on = await admin.put<LiveRoomStatus>(`${live}/stream`, {
    mode: "low-delay",
    record: true,
  });
  assert.equal(on.status, 200, JSON.stringify(on.body));
  assert.equal(on.body.data?.streamMode, "low-delay");
  assert.equal(on.body.data?.record, true);
  assert.equal(on.body.data?.streaming, true);
  const restarted = (await sessionRow()).live_egress_id;
  assert.ok(restarted);
  assert.equal(livekit.egresses.get(restarted)?.status, "EGRESS_STARTING");
});

await test("the stream restarts for watchers only, and when the recorder fails", async () => {
  // No replay, nobody watching: a learner on the call asking for the
  // stream does not start a recorder nobody needs.
  const off = await admin.put<LiveRoomStatus>(`${live}/stream`, {
    record: false,
  });
  assert.equal(off.status, 200, JSON.stringify(off.body));
  assert.equal((await sessionRow()).live_egress_id, null);
  const asked = await first.client.get(`${live}/stream-token`);
  assert.equal(asked.status, 200, JSON.stringify(asked.body));
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal((await sessionRow()).live_egress_id, null);

  // With the replay kept the recorder runs; when it fails mid-class the
  // webhook (which names the room only in egressInfo) starts a new one.
  // (A new delay too, so it starts now rather than at the next check.)
  const on = await admin.put<LiveRoomStatus>(`${live}/stream`, {
    record: true,
    mode: "standard",
  });
  assert.equal(on.status, 200, JSON.stringify(on.body));
  const broken = (await sessionRow()).live_egress_id!;
  assert.ok(broken);

  // Stopped on purpose (COMPLETE): nothing restarts.
  const done = await liveWebhook({
    event: "egress_ended",
    egressInfo: { egressId: broken, roomName: room, status: "EGRESS_COMPLETE" },
  });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal((await sessionRow()).live_egress_id, broken);

  const failed = await liveWebhook({
    event: "egress_ended",
    egressInfo: { egressId: broken, roomName: room, status: "EGRESS_FAILED" },
  });
  assert.equal(failed.status, 200, JSON.stringify(failed.body));
  const healed = (await sessionRow()).live_egress_id;
  assert.ok(healed && healed !== broken, `healed: ${healed}`);
  assert.equal(livekit.egresses.get(healed)?.status, "EGRESS_STARTING");

  // A forged delivery is refused.
  const forged = await admin.request(
    "POST",
    "/v1/live/webhook",
    JSON.stringify({ event: "egress_ended", egressInfo: { roomName: room } }),
    {
      authorization: "Bearer nope",
      "content-type": "application/webhook+json",
    },
  );
  assert.equal(forged.status, 401);
});

await test("ending the class closes the room, stops the stream and offers the replay", async () => {
  const learnerEnd = await first.client.post(`${live}/end`);
  assert.equal(learnerEnd.status, 403);

  const ended = await admin.post<LiveRoomStatus>(`${live}/end`);
  assert.equal(ended.status, 200, JSON.stringify(ended.body));
  assert.equal(ended.body.data?.state, "ended");
  assert.equal(livekit.rooms.has(room), false);
  const { live_egress_id: egressId } = await sessionRow();
  assert.equal(livekit.egresses.get(egressId!)?.status, "EGRESS_COMPLETE");
  for (const row of await attendance(first.userId)) {
    assert.ok(row.left_at, "attendance is closed");
  }

  const peek = await first.client.get<LiveJoinResponse>(live);
  assert.equal(peek.body.data?.state, "ended");
  assert.equal(peek.body.data?.token, null);
  assert.match(peek.body.data?.stream?.playlistUrl ?? "", /\/index\.m3u8/);
});

await test("an ended class kept without a replay offers no stream", async () => {
  const off = await admin.put<LiveRoomStatus>(`${live}/stream`, {
    record: false,
  });
  assert.equal(off.status, 200, JSON.stringify(off.body));
  const peek = await first.client.get<LiveJoinResponse>(live);
  assert.equal(peek.body.data?.state, "ended");
  assert.equal(peek.body.data?.stream, null);
});

await test("staff email a workshop's details again, at most once in 10 minutes", async () => {
  const email = `/v1/workshops/admin/${workshop.id}/email-learners`;
  const learnerEmail = await first.client.post(email, {
    audience: "registered",
  });
  assert.equal(learnerEmail.status, 403);

  const sent = await admin.post<EmailWorkshopLearnersResponse>(email, {
    audience: "registered",
  });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.equal(sent.body.data?.queued, true);

  // A second click within 10 minutes sends nothing more.
  const again = await admin.post<EmailWorkshopLearnersResponse>(email, {
    audience: "registered",
  });
  assert.equal(again.status, 200);
  assert.equal(again.body.data?.queued, false);

  // A course workshop goes to the course's learners, marked as sent again.
  const events = await flow.database
    .selectFrom("outbox_events")
    .select(["dedupe_key", "payload"])
    .where("event_type", "=", "workshop.announced")
    .where("dedupe_key", "like", `workshop.announced:${workshop.id}:%`)
    .execute();
  assert.equal(events.length, 1);
  const payload = events[0]!.payload as { audience: string; resend: boolean };
  assert.equal(payload.audience, "course");
  assert.equal(payload.resend, true);

  // Every learner is a different email, so it goes out.
  const everyone = await admin.post<EmailWorkshopLearnersResponse>(email, {
    audience: "all",
  });
  assert.equal(everyone.body.data?.queued, true);

  const bad = await admin.post(email, { audience: "nobody" });
  assert.equal(bad.status, 400);
});

await test("a draft keeps its watcher settings and can't be emailed yet", async () => {
  const draft = await admin.post<WorkshopAdmin>("/v1/workshops/admin", {
    title: "Live class draft",
    summary: "Not published yet.",
    courseId: course.id,
    sessions: [
      {
        startsAt: new Date(Date.now() + 60 * MINUTE).toISOString(),
        endsAt: new Date(Date.now() + 120 * MINUTE).toISOString(),
        timeZone: "Asia/Kolkata",
        delivery: "live",
        liveSeatCap: 100,
        liveStreamMode: "standard",
        liveRecord: false,
        joinUrl: null,
        passcode: null,
      },
    ],
  });
  assert.equal(draft.status, 201, JSON.stringify(draft.body));
  const saved = draft.body.data!.sessions[0]!;
  assert.equal(saved.liveSeatCap, 100);
  assert.equal(saved.liveStreamMode, "standard");
  assert.equal(saved.liveRecord, false);

  const email = await admin.post(
    `/v1/workshops/admin/${draft.body.data!.id}/email-learners`,
    { audience: "all" },
  );
  assert.equal(email.status, 409);
  assert.equal(email.body.error?.code, "WORKSHOP_NOT_PUBLISHED");
});

await test("a meeting ended for everyone stays ended: Join doesn't open it again", async () => {
  const created = await admin.post<Meeting>("/v1/meetings", {
    title: "Ends for all",
    timeZone: "Asia/Kolkata",
    linkAccess: "anyone",
    inviteeUserIds: [],
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const meeting = created.body.data!;
  const meetingSession = meeting.workshop.sessions[0]!;
  const meetingLive = `/v1/workshops/${meeting.workshop.id}/sessions/${meetingSession.id}/live`;

  // The first person in opens it.
  const opened = await first.client.post<LiveJoinResponse>(
    `${meetingLive}/join`,
  );
  assert.equal(opened.status, 200, JSON.stringify(opened.body));
  assert.equal(opened.body.data?.state, "live");

  const ended = await admin.post<LiveRoomStatus>(`${meetingLive}/end`);
  assert.equal(ended.status, 200, JSON.stringify(ended.body));

  // Joining again doesn't bring the room back.
  const again = await first.client.post<LiveJoinResponse>(
    `${meetingLive}/join`,
  );
  assert.equal(again.status, 409, JSON.stringify(again.body));
  assert.equal(again.body.error?.code, "WORKSHOP_SESSION_ENDED");

  // And the meeting's page says it's over, not "Join now".
  const page = await first.client.get<{
    sessions: { id: string; state: string }[];
  }>(`/v1/workshops/${meeting.workshop.slug}`);
  assert.equal(page.status, 200, JSON.stringify(page.body));
  assert.equal(
    page.body.data?.sessions.find((item) => item.id === meetingSession.id)
      ?.state,
    "ended",
  );
});

await test("cancelling a meeting closes its running room", async () => {
  const created = await admin.post<Meeting>("/v1/meetings", {
    title: "Called off mid-way",
    timeZone: "Asia/Kolkata",
    linkAccess: "anyone",
  });
  const meeting = created.body.data!;
  const meetingLive = `/v1/workshops/${meeting.workshop.id}/sessions/${meeting.sessionId}/live`;
  const opened = await first.client.post<LiveJoinResponse>(
    `${meetingLive}/join`,
  );
  assert.equal(opened.status, 200, JSON.stringify(opened.body));
  assert.ok(livekit.rooms.has(`ws-${meeting.sessionId}`));

  const cancelled = await admin.post<Meeting>(
    `/v1/meetings/${meeting.workshop.id}/cancel`,
  );
  assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
  assert.ok(!livekit.rooms.has(`ws-${meeting.sessionId}`));
  assert.equal(cancelled.body.data?.workshop.sessions[0]?.liveState, "ended");
});

let guests = 0;
/**
 * A meeting anyone may join (or `inviteOnly`), and a guest for it (joins are
 * rate limited).
 */
async function openMeeting(title: string, inviteOnly = false) {
  guests += 1;
  const guest = await signedUpLearner(flow, `liveguest${guests}`);
  const created = await admin.post<Meeting>("/v1/meetings", {
    title,
    timeZone: "Asia/Kolkata",
    linkAccess: inviteOnly ? "invited" : "anyone",
    inviteeUserIds: inviteOnly ? [guest.userId] : [],
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const { sessionId, workshop } = created.body.data!;
  const base = `/v1/workshops/${workshop.id}/sessions/${sessionId}/live`;
  return {
    sessionId,
    room: `ws-${sessionId}`,
    guest,
    join: () => guest.client.post<LiveJoinResponse>(`${base}/join`),
    end: () => admin.post<LiveRoomStatus>(`${base}/end`),
    cancel: () => admin.post<Meeting>(`/v1/meetings/${workshop.id}/cancel`),
    removeGuest: () =>
      admin.patch<Meeting>(`/v1/meetings/${workshop.id}`, {
        removeUserIds: [guest.userId],
      }),
    state: async () =>
      (
        await flow.database
          .selectFrom("workshop_sessions")
          .select("live_state")
          .where("id", "=", sessionId)
          .executeTakeFirstOrThrow()
      ).live_state,
  };
}

/** One round of the reminder worker, which closes cancelled meetings' rooms. */
async function closeLeftRooms() {
  const { liveServiceFor } =
    await import("../../src/modules/live/live.factory.ts");
  const { WorkshopReminderWorker } =
    await import("../../src/modules/workshops/workshop-reminder.worker.ts");
  const service = liveServiceFor(flow.app, flow);
  await new WorkshopReminderWorker({
    database: flow.database,
    closeCancelledRooms: () => service.closeCancelledRooms(),
  }).runCycle();
}

await test("a room the live server would not close is closed by the next Cancel, or by the reminder worker", async () => {
  const again = await openMeeting("Cancelled twice");
  const left = await openMeeting("Cancelled once");
  for (const meeting of [again, left]) {
    assert.equal((await meeting.join()).status, 200);
  }
  livekit.failing.add("RoomService/DeleteRoom");
  for (const meeting of [again, left]) {
    // Called off and told, whether or not the live server answers.
    const cancelled = await meeting.cancel();
    assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
    assert.equal(cancelled.body.data?.workshop.status, "cancelled");
    assert.ok(livekit.rooms.has(meeting.room));
  }
  livekit.failing.clear();

  assert.equal((await again.cancel()).status, 200);
  assert.ok(!livekit.rooms.has(again.room), "closed by the second Cancel");
  assert.equal(await again.state(), "ended");

  assert.ok(livekit.rooms.has(left.room));
  await closeLeftRooms();
  assert.ok(!livekit.rooms.has(left.room), "closed by the worker");
  assert.equal(await left.state(), "ended");
});

await test("ending a class works for the teacher while the live server is away", async () => {
  const meeting = await openMeeting("Ended while away");
  assert.equal((await meeting.join()).status, 200);
  livekit.failing.add("RoomService/DeleteRoom");
  const ended = await meeting.end();
  livekit.failing.clear();
  assert.equal(ended.status, 200, JSON.stringify(ended.body));
  assert.equal(ended.body.data?.state, "ended");
});

await test("a meeting cancelled while someone joins ends with no room and no token", async () => {
  // In the middle of opening the room, and once the room is already open.
  for (const call of [
    "RoomService/CreateRoom",
    "RoomService/ListParticipants",
  ]) {
    const meeting = await openMeeting(`Cancelled during ${call}`);
    livekit.before = async (current) => {
      if (current !== call) return;
      livekit.before = null;
      assert.equal((await meeting.cancel()).status, 200);
    };
    const joined = await meeting.join();
    livekit.before = null;
    assert.equal(joined.status, 409, `${call}: ${JSON.stringify(joined.body)}`);
    assert.equal(joined.body.error?.code, "WORKSHOP_CANCELLED");
    assert.ok(!livekit.rooms.has(meeting.room), `${call}: no room`);
    assert.equal(await meeting.state(), "ended");
    const inside = await flow.database
      .selectFrom("live_attendance")
      .select("id")
      .where("session_id", "=", meeting.sessionId)
      .where("left_at", "is", null)
      .execute();
    assert.equal(inside.length, 0, `${call}: nobody noted as inside`);
  }
});

await test("a guest taken off an invite-only meeting while joining gets no token", async () => {
  const stays = await openMeeting("Guest stays", true);
  const letIn = await stays.join();
  assert.equal(letIn.status, 200, JSON.stringify(letIn.body));
  assert.ok(letIn.body.data?.token);

  const meeting = await openMeeting("Guest removed", true);
  livekit.before = async (current) => {
    if (current !== "RoomService/ListParticipants") return;
    livekit.before = null;
    const removed = await meeting.removeGuest();
    assert.equal(removed.status, 200, JSON.stringify(removed.body));
  };
  const joined = await meeting.join();
  livekit.before = null;
  assert.equal(joined.status, 403, JSON.stringify(joined.body));
  assert.equal(joined.body.error?.code, "MEETING_INVITE_REQUIRED");
  const inside = await flow.database
    .selectFrom("live_attendance")
    .select("id")
    .where("session_id", "=", meeting.sessionId)
    .where("left_at", "is", null)
    .execute();
  assert.equal(inside.length, 0, "not noted as inside");
});

await test("a token from before the cancellation doesn't bring the room back", async () => {
  const meeting = await openMeeting("Old token");
  assert.equal((await meeting.join()).status, 200);
  assert.equal((await meeting.cancel()).status, 200);
  // The live server opens a room by itself for a token that is still valid.
  livekit.rooms.set(meeting.room, new Map());
  livekit.connect(meeting.room, meeting.guest.userId, "live");
  const told = await liveWebhook({
    event: "participant_joined",
    room: { name: meeting.room, numParticipants: 1 },
    participant: { identity: meeting.guest.userId },
  });
  assert.equal(told.status, 200, JSON.stringify(told.body));
  assert.ok(!livekit.rooms.has(meeting.room));

  // Again, and this time the live server does not close it when asked.
  livekit.rooms.set(meeting.room, new Map());
  livekit.connect(meeting.room, meeting.guest.userId, "live");
  livekit.failing.add("RoomService/DeleteRoom");
  await liveWebhook({
    event: "participant_joined",
    room: { name: meeting.room, numParticipants: 1 },
    participant: { identity: meeting.guest.userId },
  });
  livekit.failing.clear();
  assert.ok(livekit.rooms.has(meeting.room));
  await closeLeftRooms();
  assert.ok(!livekit.rooms.has(meeting.room), "closed by the worker");
  assert.equal(await meeting.state(), "ended");
});

await test("Join doesn't open a new room while a meeting is being ended", async () => {
  const meeting = await openMeeting("Ending");
  assert.equal((await meeting.join()).status, 200);
  const { storage } = flow.services;
  const remove = storage.deletePrefix;
  let during: Awaited<ReturnType<typeof meeting.join>> | undefined;
  storage.deletePrefix = async () => {
    during = await meeting.join();
  };
  try {
    assert.equal((await meeting.end()).status, 200);
  } finally {
    storage.deletePrefix = remove;
  }
  assert.equal(during?.status, 409, JSON.stringify(during?.body));
  assert.ok(!livekit.rooms.has(meeting.room));
});

await flow.close();
await livekit.stop();
