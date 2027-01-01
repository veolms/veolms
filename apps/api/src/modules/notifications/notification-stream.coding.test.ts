import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";

import {
  CODING_CHECKED_EVENT,
  type CodingCheckedEvent,
} from "@veolms/contracts";
import type { FastifyReply, FastifyRequest } from "fastify";

import {
  decodeCodingSignal,
  encodeCodingSignal,
} from "./notification-signal.ts";
import {
  createNotificationStreamHandler,
  formatServerSentEvent,
  type NotificationStreamHub,
} from "./notification-stream.ts";

const learnerA = "3f2a9c1e-8b7d-4e6f-a5c4-1b2d3e4f5a6b";
const learnerB = "9d1c7e52-0a4b-4c3d-8e2f-6a5b4c3d2e1f";
const event: CodingCheckedEvent = {
  assignmentId: "5b8f2d6a-1c3e-4a7b-9d0e-2f4a6c8e0b1d",
  submissionId: "7c1e3a5b-2d4f-4b6a-8c0e-1a3b5d7f9e2c",
  attemptId: "2e4a6c8b-0d1f-4a3c-9b5e-7d9f1b3a5c7e",
};

type Subscriber = {
  changed(): void;
  learningChanged(courseId: string): void;
  codingChecked(event: CodingCheckedEvent): void;
  close(): void;
};

/** A hub without a database: tests send the signals themselves. */
function fakeHub() {
  const subscribers = new Map<string, Set<Subscriber>>();
  const hub = {
    subscribe(id: string, subscriber: Subscriber) {
      const set = subscribers.get(id) ?? new Set();
      set.add(subscriber);
      subscribers.set(id, set);
      return () => set.delete(subscriber);
    },
    countFor: (id: string) => subscribers.get(id)?.size ?? 0,
    isListening: () => true,
    async stop() {},
  } as unknown as NotificationStreamHub;
  const coding = (id: string, checked: CodingCheckedEvent) => {
    for (const subscriber of subscribers.get(id) ?? []) {
      subscriber.codingChecked(checked);
    }
  };
  return { hub, coding };
}

function fakeReply() {
  const raw = new EventEmitter() as EventEmitter & { chunks: string[] };
  raw.chunks = [];
  Object.assign(raw, {
    writeHead: () => {},
    write: (chunk: string) => {
      raw.chunks.push(chunk);
      return true;
    },
    end: () => raw.emit("close"),
  });
  const reply = {
    raw,
    getHeader: () => undefined,
    hijack: () => {},
  } as unknown as FastifyReply;
  return { reply, raw };
}

const request = (id: string) =>
  ({ user: { id }, editorBearer: null }) as unknown as FastifyRequest;

await test("a coding.checked signal reaches only that learner's open streams, as an event with the assignment and submission ids", async () => {
  const { hub, coding } = fakeHub();
  const handler = createNotificationStreamHandler({
    hub,
    enabled: true,
    maxStreamsPerUser: 3,
  });
  const a = fakeReply();
  const b = fakeReply();
  await handler(request(learnerA), a.reply);
  await handler(request(learnerB), b.reply);

  coding(learnerA, event);

  const sent = formatServerSentEvent(CODING_CHECKED_EVENT, event);
  assert.equal(a.raw.chunks.at(-1), sent);
  assert.ok(
    sent.includes(event.assignmentId) && sent.includes(event.submissionId),
  );
  assert.equal(b.raw.chunks.includes(sent), false);
  a.raw.emit("close");
  b.raw.emit("close");
});

await test("a coding signal round-trips one learner and the event ids, and stays small", () => {
  const payload = encodeCodingSignal(learnerA, event);
  assert.ok(Buffer.byteLength(payload) < 7_500);
  assert.deepEqual(decodeCodingSignal(payload), { userId: learnerA, event });
  const noAttempt = { ...event, attemptId: null };
  assert.deepEqual(
    decodeCodingSignal(encodeCodingSignal(learnerA, noAttempt)),
    {
      userId: learnerA,
      event: noAttempt,
    },
  );
});

await test("a malformed coding signal is ignored", () => {
  assert.equal(decodeCodingSignal("not json"), null);
  assert.equal(decodeCodingSignal(undefined), null);
  assert.equal(decodeCodingSignal('{"v":1,"u":"x"}'), null);
  assert.equal(
    decodeCodingSignal('{"v":2,"u":"x","a":"a","s":"s","t":null}'),
    null,
  );
  assert.equal(
    decodeCodingSignal('{"v":1,"u":"x","a":"a","s":"s","t":5}'),
    null,
  );
  assert.equal(
    decodeCodingSignal(
      JSON.stringify({
        v: 1,
        u: "x",
        a: "a",
        s: "s",
        t: null,
        z: "y".repeat(8000),
      }),
    ),
    null,
  );
});
