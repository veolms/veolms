import assert from "node:assert/strict";
import { test } from "node:test";

import { liveRoomName, pickLiveNode } from "./live-nodes.ts";
import { workshopPublishIssues } from "../workshops/workshop-rules.ts";

const bare = { id: "bare", seats: 150 };
const small = { id: "procodrr", seats: 50 };

await test("a class gets its full cap on a server with room", () => {
  assert.deepEqual(pickLiveNode([bare], new Map(), 100), {
    id: "bare",
    seatCap: 100,
  });
});

await test("the server with the most free seats is chosen", () => {
  const booked = new Map([["bare", 120]]);
  assert.deepEqual(pickLiveNode([bare, small], booked, 100), {
    id: "procodrr",
    seatCap: 50,
  });
});

await test("a nearly full server gives a smaller cap, never more than is free", () => {
  const booked = new Map([["bare", 100]]);
  assert.deepEqual(pickLiveNode([bare], booked, 100), {
    id: "bare",
    seatCap: 50,
  });
});

await test("no server with a free seat: no room", () => {
  assert.equal(pickLiveNode([bare], new Map([["bare", 150]]), 100), null);
  assert.equal(pickLiveNode([], new Map(), 100), null);
});

await test("room names are per session", () => {
  assert.equal(
    liveRoomName("5b3c3f1e-0000-4000-8000-000000000001"),
    "ws-5b3c3f1e-0000-4000-8000-000000000001",
  );
});

await test("a live-room session needs no meeting link to publish", () => {
  const now = new Date("2026-12-08T10:00:00Z");
  const workshop = {
    title: "Weekend JS class",
    summary: "Live on Saturday",
    priceMinor: null,
    currency: "INR",
  };
  const session = {
    startsAt: "2026-12-12T13:30:00Z",
    endsAt: "2026-12-12T15:30:00Z",
    joinUrl: null,
  };
  assert.deepEqual(
    workshopPublishIssues(workshop, [{ ...session, delivery: "live" }], now),
    [],
  );
  assert.equal(
    workshopPublishIssues(workshop, [{ ...session, delivery: "external" }], now)
      .length,
    1,
  );
});
