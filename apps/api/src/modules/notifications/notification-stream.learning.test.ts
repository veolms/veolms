import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";

import type { FastifyReply, FastifyRequest } from "fastify";

import {
  decodeLearningSignal,
  encodeLearningSignal,
} from "./notification-signal.ts";
import {
  createNotificationStreamHandler,
  formatServerSentEvent,
  type NotificationStreamHub,
} from "./notification-stream.ts";

const learnerA = "3f2a9c1e-8b7d-4e6f-a5c4-1b2d3e4f5a6b";
const learnerB = "9d1c7e52-0a4b-4c3d-8e2f-6a5b4c3d2e1f";
const courseId = "5b8f2d6a-1c3e-4a7b-9d0e-2f4a6c8e0b1d";
const FIVE_MINUTES = 5 * 60 * 1000;

type Subscriber = {
  changed(): void;
  learningChanged(courseId: string): void;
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
  const learning = (id: string, course: string) => {
    for (const subscriber of subscribers.get(id) ?? []) {
      subscriber.learningChanged(course);
    }
  };
  return { hub, learning };
}

function fakeReply() {
  const raw = new EventEmitter() as EventEmitter & {
    chunks: string[];
    ended: boolean;
    writeHead(status: number, headers: Record<string, string>): void;
    write(chunk: string): boolean;
    end(): void;
  };
  raw.chunks = [];
  raw.ended = false;
  raw.writeHead = () => {};
  raw.write = (chunk) => {
    raw.chunks.push(chunk);
    return true;
  };
  raw.end = () => {
    raw.ended = true;
    raw.emit("close");
  };
  const reply = {
    raw,
    getHeader: () => undefined,
    hijack: () => {},
  } as unknown as FastifyReply;
  return { reply, raw };
}

const cookieRequest = (id: string) =>
  ({ user: { id }, editorBearer: null }) as unknown as FastifyRequest;
const bearerRequest = (id: string) =>
  ({
    user: { id },
    editorBearer: { user: { id }, tokenId: "token-1" },
  }) as unknown as FastifyRequest;

const learningEvent = formatServerSentEvent("learning.changed", { courseId });

await test("learning.changed goes to that learner's streams only", async () => {
  const { hub, learning } = fakeHub();
  const handler = createNotificationStreamHandler({
    hub,
    enabled: true,
    maxStreamsPerUser: 3,
  });
  const a = fakeReply();
  const b = fakeReply();
  await handler(cookieRequest(learnerA), a.reply);
  await handler(bearerRequest(learnerB), b.reply);

  learning(learnerA, courseId);

  assert.equal(a.raw.chunks.at(-1), learningEvent);
  assert.equal(b.raw.chunks.includes(learningEvent), false);
  assert.equal(
    a.raw.chunks.includes(formatServerSentEvent("changed", {})),
    false,
    "it is its own event, not a notification change",
  );
  a.raw.emit("close");
  b.raw.emit("close");
});

await test("a learning signal round-trips one learner and one course", () => {
  const payload = encodeLearningSignal(learnerA, courseId);
  assert.deepEqual(decodeLearningSignal(payload), {
    userId: learnerA,
    courseId,
  });
  assert.equal(decodeLearningSignal("not json"), null);
  assert.equal(decodeLearningSignal('{"v":1,"u":["x"]}'), null);
  assert.equal(decodeLearningSignal(undefined), null);
});

await test("a stream opened with an editor token ends when the token is revoked at the next check", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
  const { hub } = fakeHub();
  let tokenLives = true;
  const handler = createNotificationStreamHandler({
    hub,
    enabled: true,
    maxStreamsPerUser: 3,
    editorStillSignedIn: async () => tokenLives,
  });
  const { reply, raw } = fakeReply();
  await handler(bearerRequest(learnerA), reply);

  t.mock.timers.tick(FIVE_MINUTES);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(raw.ended, false, "a token still good keeps the stream");

  tokenLives = false;
  t.mock.timers.tick(FIVE_MINUTES);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(raw.ended, true, "a revoked token ends it");
  assert.equal(hub.countFor(learnerA), 0);
});

await test("a stream that cannot tell if the token is good is kept, and a cookie stream is never re-checked", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
  const { hub } = fakeHub();
  let checks = 0;
  const handler = createNotificationStreamHandler({
    hub,
    enabled: true,
    maxStreamsPerUser: 3,
    editorStillSignedIn: async () => {
      checks += 1;
      throw new Error("database busy");
    },
  });
  const editor = fakeReply();
  const browser = fakeReply();
  await handler(bearerRequest(learnerA), editor.reply);
  await handler(cookieRequest(learnerB), browser.reply);

  t.mock.timers.tick(FIVE_MINUTES);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(checks, 1, "only the editor's stream was checked");
  assert.equal(editor.raw.ended, false);
  assert.equal(browser.raw.ended, false);
  editor.raw.emit("close");
  browser.raw.emit("close");
});
