/**
 * Whether the app can reach the internet, for the whole app.
 *
 * The browser's own `navigator.onLine` only knows whether there is a network
 * at all: on a Wi-Fi without internet, or in a train's tunnel, it says
 * online while nothing answers. So the app's requests are listened to as
 * well (`requestStarted`, from the API client): one that fails, or gets no
 * answer for a second, has the connection tested with a tiny request, and
 * only that test decides. Nothing is sent while requests are answered.
 *
 * - `online`: requests are answered, or nothing says otherwise.
 * - `waiting`: nothing has answered for a second and a half. It may be very slow.
 * - `offline`: the browser says so, or the test failed. It is tested again
 *   from time to time, and at once when the browser reports a network.
 *
 * react-query's `onlineManager` is told the same, so what waits for a
 * connection (saves, handing in a quiz) waits for this one.
 */
import { onlineManager } from "@tanstack/react-query";

import { getApiRequestUrl } from "./api-base-url";

export type ConnectionState = "online" | "waiting" | "offline";

/** A request without an answer for this long has the connection tested. */
const SILENT_MS = 800;
/** The test itself without an answer for this long: `waiting`. */
const TEST_SILENT_MS = 700;
/** And for this long: `offline`. */
const TEST_GIVEN_UP_MS = 8_000;
/** A server that is only slow to answer is not tested every second. */
const LONGEST_SILENCE_MS = 16_000;
const RETRY_MS = [2_000, 4_000, 8_000, 15_000];

let state: ConnectionState = "online";
const listeners = new Set<() => void>();

export const getConnectionState = () => state;
export const isOffline = () => state === "offline";

export function subscribeConnection(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Runs `callback` each time the connection is back. */
export function onBackOnline(callback: () => void): () => void {
  let was = state;
  return subscribeConnection(() => {
    const returned = was === "offline" && state === "online";
    was = state;
    if (returned) callback();
  });
}

let retries = 0;
let retryTimer: number | undefined;

function setState(next: ConnectionState) {
  if (next === "offline") planRetry();
  else window.clearTimeout(retryTimer);
  if (next === "online") retries = 0;
  if (state === next) return;
  state = next;
  onlineManager.setOnline(next !== "offline");
  for (const listener of [...listeners]) listener();
}

function planRetry() {
  window.clearTimeout(retryTimer);
  const wait = RETRY_MS[Math.min(retries, RETRY_MS.length - 1)];
  retries += 1;
  retryTimer = window.setTimeout(() => void testConnection(), wait);
}

/**
 * Any answer will do, also an error: it came over the internet. The site is
 * asked beside the API, so that an API that is down is not taken for a
 * learner who is offline. The service worker must let both through.
 */
const testUrls = () => [getApiRequestUrl("health"), "/robots.txt?connection"];

let lastAnswerAt = 0;
let test: Promise<void> | null = null;

/** Settles once it is known whether anything can be reached. */
export function testConnection(): Promise<void> {
  test ??= runTest().finally(() => {
    test = null;
  });
  return test;
}

async function runTest() {
  const startedAt = Date.now();
  const controller = new AbortController();
  let answered = false;
  const silent = window.setTimeout(() => {
    if (state === "online") setState("waiting");
  }, TEST_SILENT_MS);
  const giveUp = window.setTimeout(() => controller.abort(), TEST_GIVEN_UP_MS);
  await Promise.all(
    testUrls().map((url) =>
      fetch(url, {
        method: "HEAD",
        // Readable or not, an answer is an answer.
        mode: "no-cors",
        cache: "no-store",
        credentials: "omit",
        signal: controller.signal,
      }).then(
        () => {
          if (answered) return;
          answered = true;
          lastAnswerAt = Date.now();
          window.clearTimeout(silent);
          setState("online");
          controller.abort();
        },
        () => undefined,
      ),
    ),
  );
  window.clearTimeout(silent);
  window.clearTimeout(giveUp);
  if (answered) return;
  // Answered in the meantime, only not to the test: leave it at that.
  if (state !== "offline" && lastAnswerAt > startedAt) setState("online");
  else setState("offline");
}

/** Something came over the internet a moment ago. */
export const answeredLately = () => Date.now() - lastAnswerAt < 5_000;

/** The requests on their way, by when they were sent. */
const waitingSince = new Map<symbol, number>();
let silenceMs = SILENT_MS;
let silenceTimer: number | undefined;

function listenForSilence() {
  window.clearTimeout(silenceTimer);
  silenceTimer = window.setTimeout(() => {
    if (waitingSince.size === 0) return;
    const quietSince = Math.max(
      lastAnswerAt,
      Math.min(...waitingSince.values()),
    );
    if (state === "online" && Date.now() - quietSince >= silenceMs) {
      silenceMs = Math.min(silenceMs * 2, LONGEST_SILENCE_MS);
      void testConnection();
    }
    listenForSilence();
  }, silenceMs);
}

/**
 * Tells of a request being sent. The returned function is called once, with
 * how it went: `answered` (whatever the answer), `failed` (none came) or
 * `dropped` (nobody waits for it any more).
 */
export function requestStarted(): (
  outcome: "answered" | "failed" | "dropped",
) => void {
  if (typeof window === "undefined") return () => undefined;
  const id = Symbol();
  waitingSince.set(id, Date.now());
  if (waitingSince.size === 1) listenForSilence();
  return (outcome) => {
    waitingSince.delete(id);
    if (waitingSince.size === 0) {
      window.clearTimeout(silenceTimer);
      silenceMs = SILENT_MS;
    }
    if (outcome === "answered") {
      lastAnswerAt = Date.now();
      // Not taken for the internet by itself: the browser may have answered
      // from its own cache.
      if (state === "offline") void testConnection();
    } else if (outcome === "failed") {
      void testConnection();
    }
  };
}

if (typeof window !== "undefined") {
  // This module says when; react-query no longer listens by itself.
  onlineManager.setEventListener(() => () => undefined);
  window.addEventListener("offline", () => setState("offline"));
  window.addEventListener("online", () => void testConnection());
  document.addEventListener("visibilitychange", () => {
    if (state !== "online" && document.visibilityState === "visible") {
      void testConnection();
    }
  });
  if (navigator.onLine === false) setState("offline");
}
