/**
 * Live classes in our own room (live-classes/prd-v2/15): a workshop session
 * with delivery "live" runs on a LiveKit server instead of a meeting link.
 * The API owns the seat cap: people get a live seat (camera, mic) while
 * there is room and a viewer seat (hidden, watching the class stream)
 * after that; the host can let a viewer onto the call, send someone back
 * to watching, remove them, change the cap and end the class.
 *
 * LiveKit itself is a fake (setup/fake-livekit.ts) that answers the API's
 * calls; "being in the room" is what a test says with `connect`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type {
  LiveJoinResponse,
  LiveRoomStatus,
  WorkshopAdmin,
} from "@veolms/contracts";

import { FakeLiveKit } from "./setup/fake-livekit.ts";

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

await flow.close();
await livekit.stop();
