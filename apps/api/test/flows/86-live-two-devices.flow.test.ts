/**
 * One person on a live class from two devices: the second join must not
 * throw the first one out. LiveKit removes an older participant that has
 * the same identity, so each device gets its own; the seat, the status and
 * the host's controls still treat them as one person.
 *
 * LiveKit itself is a fake (setup/fake-livekit.ts), as in 39-live-classes.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";

import type {
  LiveJoinResponse,
  LiveRoomStatus,
  WorkshopAdmin,
} from "@veolms/contracts";
import { AccessToken } from "livekit-server-sdk";

import { FakeLiveKit } from "./setup/fake-livekit.ts";

const livekit = new FakeLiveKit();
await livekit.start();
process.env.LIVE_NODES = livekit.nodesEnv();

const { signedInAdmin, signedUpLearner, startFlowApp } =
  await import("./setup/flow-app.ts");
const { createCourse, enrollForFree } = await import("./setup/flow-courses.ts");

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);

const course = await createCourse(flow, {
  title: "Two devices course",
  pricing: "free",
});
const created = await admin.post<WorkshopAdmin>("/v1/workshops/admin", {
  title: "Two devices class",
  summary: "A class joined from a laptop and a phone.",
  courseId: course.id,
  sessions: [
    {
      startsAt: new Date(Date.now() + 10 * 60_000).toISOString(),
      endsAt: new Date(Date.now() + 70 * 60_000).toISOString(),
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

async function registeredLearner(name: string) {
  const person = await signedUpLearner(flow, name);
  assert.equal((await enrollForFree(person.client, course)).status, 200);
  assert.equal(
    (await person.client.post(`/v1/workshops/${workshop.id}/register`)).status,
    201,
  );
  return person;
}

const learner = await registeredLearner("twodevices");
assert.equal((await admin.post(`${live}/start`)).status, 200);

function identityOf(token: string): string {
  const payload = JSON.parse(
    Buffer.from(token.split(".")[1]!, "base64url").toString("utf8"),
  ) as { sub: string };
  return payload.sub;
}

async function joinFrom(deviceId: string, person = learner) {
  const join = await person.client.post<LiveJoinResponse>(`${live}/join`, {
    deviceId,
  });
  assert.equal(join.status, 200, JSON.stringify(join.body));
  const data = join.body.data!;
  livekit.connect(room, identityOf(data.token!), data.seat!);
  return data;
}

await test("a second device is another participant on the same seat", async () => {
  const laptop = await joinFrom("laptop0001");
  const phone = await joinFrom("phone00001");

  assert.notEqual(identityOf(phone.token!), identityOf(laptop.token!));
  assert.equal(identityOf(laptop.token!), `${learner.userId}~laptop0001`);
  // The one call seat is theirs on both.
  assert.equal(laptop.seat, "live");
  assert.equal(phone.seat, "live");
  assert.equal(phone.liveSeatsUsed, 1);
  assert.equal(livekit.rooms.get(room)!.size, 2);

  const status = await admin.get<LiveRoomStatus>(`${live}/status`);
  assert.equal(status.body.data?.liveSeatsUsed, 1);
  assert.equal(status.body.data?.viewers, 0);
});

/** A device drops off the call, as the live server reports it. */
async function deviceLeaves(identity: string) {
  livekit.rooms.get(room)!.delete(identity);
  const body = JSON.stringify({
    event: "participant_left",
    room: { name: room },
    participant: { identity },
  });
  const token = new AccessToken(livekit.apiKey, livekit.apiSecret);
  token.sha256 = createHash("sha256").update(body).digest("base64");
  const delivered = await admin.request("POST", "/v1/live/webhook", body, {
    authorization: await token.toJwt(),
    "content-type": "application/webhook+json",
  });
  assert.equal(delivered.status, 200, JSON.stringify(delivered.body));
}

await test("an unreadable room is an error, not a removal that missed", async () => {
  await joinFrom("laptop0001");
  await joinFrom("phone00001");
  // The fake answers every call through `handle`; fail the listing only.
  const fake = livekit as unknown as {
    handle: (call: string, body: unknown) => unknown;
  };
  const answer = fake.handle.bind(livekit);
  fake.handle = (call, body) => {
    if (call === "RoomService/ListParticipants") {
      throw new Error("listing fails");
    }
    return answer(call, body);
  };
  try {
    const removed = await admin.delete(
      `${live}/participants/${learner.userId}`,
    );
    assert.equal(removed.status, 503, JSON.stringify(removed.body));
    const moved = await admin.put(
      `${live}/participants/${learner.userId}/seat`,
      { seat: "viewer" },
    );
    assert.equal(moved.status, 503, JSON.stringify(moved.body));
  } finally {
    fake.handle = answer;
  }
  assert.equal(livekit.rooms.get(room)!.size, 2);
});

await test("the host's controls reach every device of the person", async () => {
  await joinFrom("laptop0001");
  await joinFrom("phone00001");
  const back = await admin.put<LiveRoomStatus>(
    `${live}/participants/${learner.userId}/seat`,
    { seat: "viewer" },
  );
  assert.equal(back.status, 200, JSON.stringify(back.body));
  for (const person of livekit.rooms.get(room)!.values()) {
    assert.equal(person.permission.canPublish, false);
  }
  assert.equal(back.body.data?.viewers, 1);

  const removed = await admin.delete<LiveRoomStatus>(
    `${live}/participants/${learner.userId}`,
  );
  assert.equal(removed.status, 200, JSON.stringify(removed.body));
  assert.equal(livekit.rooms.get(room)!.size, 0);
});

await test("rejoining follows the host's last decision, not an older stay", async () => {
  const mover = await registeredLearner("mover");
  const other = await registeredLearner("other");
  const seatPath = (userId: string) => `${live}/participants/${userId}/seat`;
  const laptop = await joinFrom("laptop0002", mover);
  await admin.put(seatPath(mover.userId), { seat: "live" });
  const phone = await joinFrom("phone00002", mover);
  // The phone, which joined last, leaves while it still has a call seat.
  await deviceLeaves(identityOf(phone.token!));
  const moved = await admin.put(seatPath(mover.userId), { seat: "viewer" });
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  // Somebody else now has the only call seat.
  await joinFrom("laptop0003", other);
  const letOn = await admin.put(seatPath(other.userId), { seat: "live" });
  assert.equal(letOn.status, 200, JSON.stringify(letOn.body));

  assert.equal((await joinFrom("phone00002", mover)).seat, "viewer");
  // The same once every device has gone.
  await deviceLeaves(identityOf(phone.token!));
  await deviceLeaves(identityOf(laptop.token!));
  assert.equal((await joinFrom("laptop0002", mover)).seat, "viewer");
});

await test("a device that could not be moved does not undo the others' record", async () => {
  const pair = await registeredLearner("pair");
  await joinFrom("laptop0004", pair);
  await admin.put(`${live}/participants/${pair.userId}/seat`, { seat: "live" });
  const phone = await joinFrom("phone00004", pair);
  const fake = livekit as unknown as {
    handle: (call: string, body: unknown) => unknown;
  };
  const answer = fake.handle.bind(livekit);
  fake.handle = (call, body) => {
    const { identity } = body as { identity?: string };
    if (
      call === "RoomService/UpdateParticipant" &&
      identity === identityOf(phone.token!)
    ) {
      throw new Error("update fails");
    }
    return answer(call, body);
  };
  try {
    const moved = await admin.put(`${live}/participants/${pair.userId}/seat`, {
      seat: "viewer",
    });
    assert.equal(moved.status, 404, JSON.stringify(moved.body));
  } finally {
    fake.handle = answer;
  }
  const rows = await flow.database
    .selectFrom("live_attendance")
    .select(["identity", "seat"])
    .where("user_id", "=", pair.userId)
    .where("left_at", "is", null)
    .orderBy("identity")
    .execute();
  assert.deepEqual(
    rows.map((row) => row.seat),
    ["viewer", "live"],
  );
});

await test("a seat taken on a second device is kept when the host decided nothing", async () => {
  const filler = await registeredLearner("filler");
  const twice = await registeredLearner("twice");
  const capTo = async (seatCap: number) => {
    const set = await admin.put(`${live}/seat-cap`, { seatCap });
    assert.equal(set.status, 200, JSON.stringify(set.body));
  };
  livekit.rooms.get(room)!.clear();
  await capTo(10);
  assert.equal((await joinFrom("laptop0005", filler)).seat, "live");
  await capTo(1);
  // The call is full, so the laptop only watches.
  assert.equal((await joinFrom("laptop0006", twice)).seat, "viewer");
  // A seat frees, the phone takes it, drops, and the call is full again.
  await capTo(10);
  const phone = await joinFrom("phone00006", twice);
  assert.equal(phone.seat, "live");
  await deviceLeaves(identityOf(phone.token!));
  await capTo(1);

  assert.equal((await joinFrom("phone00006", twice)).seat, "live");
});

await flow.close();
await livekit.stop();
