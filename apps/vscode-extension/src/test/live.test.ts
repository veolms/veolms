import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { ApiError } from "../api.ts";
import { createLive, createSseParser, type LiveStatus } from "../live.ts";

const A = "https://a.example.com";
const B = "https://b.example.com";
const COURSE = crypto.randomUUID();
const OTHER_COURSE = crypto.randomUUID();
const settle = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
};

/** A server stream the test writes to by hand. */
function fakeStream(signal: AbortSignal) {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({
    start: (c) => void (controller = c),
  });
  signal.addEventListener("abort", () => {
    try {
      controller.error(new Error("aborted"));
    } catch {
      // already closed
    }
  });
  const encoder = new TextEncoder();
  return {
    body,
    write: (text: string) => controller.enqueue(encoder.encode(text)),
    end: () => controller.close(),
  };
}

type Script = "open" | "hang" | Error;

function setup(script: Script[] = []) {
  const connections: {
    site: string;
    path: string;
    signal: AbortSignal;
    stream: ReturnType<typeof fakeStream>;
  }[] = [];
  const attempts: string[] = [];
  const statuses: LiveStatus[] = [];
  const refreshed: string[] = [];
  const checked: Array<[string, string | null]> = [];
  let readies = 0;
  const gaps: boolean[] = [];
  const timers: { id: number; ms: number; fn: () => void }[] = [];
  let nextId = 0;
  let random = 0;
  let time = 1_000;
  const live = createLive({
    api: {
      stream: async (site: string, path: string, signal: AbortSignal) => {
        attempts.push(site);
        const next = script.shift() ?? "open";
        if (next === "hang")
          return new Promise<never>((_, reject) =>
            signal.addEventListener("abort", () =>
              reject(new Error("aborted")),
            ),
          );
        if (next !== "open") throw next;
        const stream = fakeStream(signal);
        connections.push({ site, path, signal, stream });
        return stream.body;
      },
    },
    onLearningChanged: (courseId) => void refreshed.push(courseId),
    onCodingChecked: (event, site) =>
      void checked.push([site, event.attemptId]),
    onReady: (gap) => void (readies++, gaps.push(gap)),
    onStatus: (status) => void statuses.push(status),
    timers: {
      setTimeout: (fn: () => void, ms: number) => {
        const id = ++nextId;
        timers.push({ id, ms, fn });
        return id;
      },
      clearTimeout: (id: unknown) => {
        const i = timers.findIndex((t) => t.id === id);
        if (i >= 0) timers.splice(i, 1);
      },
    },
    random: () => random,
    now: () => time,
  });
  const states = () => statuses.map((s) => s.state);
  const lastTimer = () => timers.at(-1);
  return {
    live,
    connections,
    attempts,
    statuses,
    states,
    refreshed,
    checked,
    readies: () => readies,
    gaps,
    timers,
    lastTimer,
    setRandom: (v: number) => void (random = v),
    advance: (ms: number) => void (time += ms),
  };
}

describe("the live stream", () => {
  it("opens <site>/notifications/stream and shows live once it is open", async () => {
    const t = setup();
    t.live.start(A);
    await settle();
    assert.equal(t.connections.length, 1);
    assert.equal(t.connections[0]!.site, A);
    assert.equal(t.connections[0]!.path, "/notifications/stream");
    assert.deepEqual(t.states(), ["reconnecting", "live"]);
    assert.ok(t.statuses.every((s) => s.site === A));
  });

  it("opens one stream however many times it is started for the same site", async () => {
    const t = setup();
    t.live.start(A);
    t.live.start(A);
    await settle();
    t.live.start(A);
    await settle();
    assert.equal(t.attempts.length, 1);
  });

  it("refreshes only the course a learning.changed names", async () => {
    const t = setup();
    t.live.start(A);
    await settle();
    t.connections[0]!.stream.write(
      `event: learning.changed\ndata: {"courseId":"${COURSE}"}\n\n`,
    );
    await settle();
    assert.deepEqual(t.refreshed, [COURSE]);
    t.connections[0]!.stream.write(
      `event: learning.changed\ndata: {"courseId":"${OTHER_COURSE}"}\n\n`,
    );
    await settle();
    assert.deepEqual(t.refreshed, [COURSE, OTHER_COURSE]);
  });

  it("a coding.checked event for this site names the attempt to fetch; bad data is ignored", async () => {
    const t = setup();
    t.live.start(A);
    await settle();
    const attemptId = crypto.randomUUID();
    const event = {
      assignmentId: crypto.randomUUID(),
      submissionId: crypto.randomUUID(),
      attemptId,
    };
    const s = t.connections[0]!.stream;
    // A field a newer site added does not stop it.
    s.write(
      `event: coding.checked\ndata: ${JSON.stringify({ ...event, added: 1 })}\n\n`,
    );
    s.write("event: coding.checked\ndata: {oops\n\n");
    s.write('event: coding.checked\ndata: {"attemptId":"no"}\n\n');
    await settle();
    assert.deepEqual(t.checked, [[A, attemptId]]);
  });

  it("ignores events it does not know and learning.changed with bad data", async () => {
    const t = setup();
    t.live.start(A);
    await settle();
    const s = t.connections[0]!.stream;
    s.write("event: changed\ndata: {}\n\n");
    s.write("event: something.else\ndata: {}\n\n");
    s.write('event: learning.changed\ndata: {"courseId":"not-an-id"}\n\n');
    s.write("event: learning.changed\ndata: {oops\n\n");
    s.write("event: learning.changed\ndata: {}\n\n");
    s.write(": ping\n\n");
    await settle();
    assert.deepEqual(t.refreshed, []);
    assert.equal(t.readies(), 0);
  });

  it("reads everything again on ready, in case signals were lost while it was away", async () => {
    const t = setup();
    t.live.start(A);
    await settle();
    t.connections[0]!.stream.write("retry: 5000\n\nevent: ready\ndata: {}\n\n");
    await settle();
    assert.equal(t.readies(), 1);
    assert.deepEqual(t.refreshed, []);
  });

  it("says whether a ready follows a gap: not the first after a start, yes after a reconnect", async () => {
    const t = setup();
    const ready = async (at: number) => {
      t.connections[at]!.stream.write("event: ready\ndata: {}\n\n");
      await settle();
    };
    t.live.start(A);
    await settle();
    await ready(0);
    t.connections[0]!.stream.end();
    await settle();
    t.lastTimer()!.fn();
    await settle();
    await ready(1);
    // Another site is a fresh start.
    t.live.start(B);
    await settle();
    await ready(2);
    assert.deepEqual(t.gaps, [false, true, false]);
  });

  it("a ready after a first try that failed follows a gap", async () => {
    const t = setup([new Error("offline")]);
    t.live.start(A);
    await settle();
    t.lastTimer()!.fn();
    await settle();
    t.connections[0]!.stream.write("event: ready\ndata: {}\n\n");
    await settle();
    assert.deepEqual(t.gaps, [true]);
  });

  it("says whether a ready follows a gap: not the first after a start, yes after a reconnect", async () => {
    const t = setup();
    const ready = async (at: number) => {
      t.connections[at]!.stream.write("event: ready\ndata: {}\n\n");
      await settle();
    };
    t.live.start(A);
    await settle();
    await ready(0);
    t.connections[0]!.stream.end();
    await settle();
    t.lastTimer()!.fn();
    await settle();
    await ready(1);
    // Another site is a fresh start.
    t.live.start(B);
    await settle();
    await ready(2);
    assert.deepEqual(t.gaps, [false, true, false]);
  });

  it("a ready after a first try that failed follows a gap", async () => {
    const t = setup([new Error("offline")]);
    t.live.start(A);
    await settle();
    t.lastTimer()!.fn();
    await settle();
    t.connections[0]!.stream.write("event: ready\ndata: {}\n\n");
    await settle();
    assert.deepEqual(t.gaps, [true]);
  });

  it("notes the time of the last sync for the status", async () => {
    const t = setup();
    t.live.start(A);
    await settle();
    assert.equal(t.statuses.at(-1)!.lastSync, undefined);
    t.advance(500);
    t.connections[0]!.stream.write("event: ready\ndata: {}\n\n");
    await settle();
    assert.equal(t.statuses.at(-1)!.state, "live");
    assert.equal(t.statuses.at(-1)!.lastSync, 1_500);
  });

  it("reconnects 1 to 5 seconds after the stream drops", async () => {
    const t = setup();
    t.live.start(A);
    await settle();
    t.connections[0]!.stream.end();
    await settle();
    assert.equal(t.states().at(-1), "reconnecting");
    const first = t.lastTimer()!;
    assert.equal(first.ms, 1_000); // random() is 0

    first.fn();
    await settle();
    assert.equal(t.connections.length, 2);
    assert.equal(t.states().at(-1), "live");

    t.setRandom(0.999);
    t.connections[1]!.stream.end();
    await settle();
    const second = t.lastTimer()!;
    assert.ok(second.ms >= 1_000 && second.ms <= 5_000, String(second.ms));
    assert.ok(second.ms > 4_900);
  });

  it("reports why a try failed, with the cause's code", async () => {
    const t = setup([
      new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } }),
    ]);
    t.live.start(A);
    await settle();
    assert.equal(t.statuses[0]!.reason, undefined);
    assert.equal(t.statuses.at(-1)!.state, "reconnecting");
    assert.equal(t.statuses.at(-1)!.reason, "fetch failed (ECONNREFUSED)");
  });

  it("keeps trying after a failed attempt, at the same pace", async () => {
    const t = setup([new ApiError(0, "no answer"), new ApiError(502, "down")]);
    t.live.start(A);
    await settle();
    assert.equal(t.states().at(-1), "reconnecting");
    for (let i = 0; i < 2; i++) {
      const timer = t.lastTimer()!;
      assert.ok(timer.ms >= 1_000 && timer.ms <= 5_000);
      timer.fn();
      await settle();
    }
    assert.equal(t.attempts.length, 3);
    assert.equal(t.states().at(-1), "live");
  });

  it("waits for the server's retry when it is longer than the jitter", async () => {
    const t = setup();
    t.live.start(A);
    await settle();
    t.connections[0]!.stream.write("retry: 8000\n\n");
    t.connections[0]!.stream.end();
    await settle();
    assert.equal(t.lastTimer()!.ms, 8_000);
  });

  it("spreads clients out on top of the server's own retry of 5000", async () => {
    const waits: number[] = [];
    for (const random of [0, 0.5, 0.999]) {
      const t = setup();
      t.setRandom(random);
      t.live.start(A);
      await settle();
      t.connections[0]!.stream.write("retry: 5000\n\n");
      t.connections[0]!.stream.end();
      await settle();
      waits.push(t.lastTimer()!.ms);
    }
    assert.deepEqual(waits.slice(0, 2), [5_000, 7_000]);
    assert.ok(waits[2]! > 8_900 && waits[2]! <= 9_000, String(waits[2]));
  });

  it("caps a huge server retry at 60 seconds plus the jitter", async () => {
    const t = setup();
    t.setRandom(0.5);
    t.live.start(A);
    await settle();
    t.connections[0]!.stream.write("retry: 99999999999\n\n");
    t.connections[0]!.stream.end();
    await settle();
    assert.equal(t.lastTimer()!.ms, 62_000);
  });

  it("keeps its own pace when the server's retry is shorter", async () => {
    const t = setup();
    t.setRandom(0.5);
    t.live.start(A);
    await settle();
    t.connections[0]!.stream.write("retry: 500\n\n");
    t.connections[0]!.stream.end();
    await settle();
    assert.equal(t.lastTimer()!.ms, 3_000);
  });

  it("stops for good on 401 and says signed out", async () => {
    const t = setup([new ApiError(401, "Signed out")]);
    t.live.start(A);
    await settle();
    assert.equal(t.states().at(-1), "signed-out");
    assert.equal(t.timers.length, 0);
    assert.equal(t.attempts.length, 1);
  });

  it("stops for good when the stream closes after a 401 elsewhere", async () => {
    const t = setup();
    t.live.start(A);
    await settle();
    t.live.signedOut(A);
    await settle();
    assert.equal(t.states().at(-1), "signed-out");
    assert.equal(t.connections[0]!.signal.aborted, true);
    assert.equal(t.timers.length, 0);
    assert.equal(t.attempts.length, 1);
  });

  it("does not stop for a sign-out of another site", async () => {
    const t = setup();
    t.live.start(A);
    await settle();
    t.live.signedOut(B);
    await settle();
    assert.equal(t.states().at(-1), "live");
    assert.equal(t.connections[0]!.signal.aborted, false);
  });

  it("starts again for the same site after a sign-in", async () => {
    const t = setup([new ApiError(401, "Signed out")]);
    t.live.start(A);
    await settle();
    t.live.start(A);
    await settle();
    assert.equal(t.states().at(-1), "live");
    assert.equal(t.attempts.length, 2);
  });

  it("stops the old stream and starts a new one when the site changes", async () => {
    const t = setup();
    t.live.start(A);
    await settle();
    t.live.start(B);
    await settle();
    assert.equal(t.connections[0]!.signal.aborted, true);
    assert.deepEqual(
      t.connections.map((c) => c.site),
      [A, B],
    );
    // Only the new stream's silence watchdog is waiting, no reconnect of A.
    assert.ok(t.timers.every((x) => x.ms === 60_000));
    assert.equal(t.statuses.at(-1)!.site, B);
    assert.equal(t.statuses.at(-1)!.state, "live");
  });

  it("does not carry one site's last sync over to the next", async () => {
    const t = setup();
    t.live.start(A);
    await settle();
    t.connections[0]!.stream.write("event: ready\ndata: {}\n\n");
    await settle();
    t.live.start(B);
    await settle();
    assert.equal(t.statuses.at(-1)!.lastSync, undefined);
  });

  it("stop() closes the stream, cancels a waiting retry and hides the status", async () => {
    const t = setup();
    t.live.start(A);
    await settle();
    t.connections[0]!.stream.end();
    await settle();
    assert.equal(t.timers.length, 1);
    t.live.stop();
    await settle();
    assert.equal(t.timers.length, 0);
    assert.equal(t.states().at(-1), "off");
    assert.equal(t.attempts.length, 1);
  });

  it("start(undefined) is a stop", async () => {
    const t = setup();
    t.live.start(A);
    await settle();
    t.live.start(undefined);
    await settle();
    assert.equal(t.connections[0]!.signal.aborted, true);
    assert.equal(t.states().at(-1), "off");
  });

  it("gives up on a stream that has gone silent and reconnects", async () => {
    const t = setup();
    t.live.start(A);
    await settle();
    const watchdog = t.timers.find((x) => x.ms === 60_000);
    assert.ok(watchdog, "a 60 s watchdog is waiting");
    watchdog.fn();
    await settle();
    assert.equal(t.connections[0]!.signal.aborted, true);
    assert.equal(t.states().at(-1), "reconnecting");
    assert.ok(t.timers.some((x) => x.ms >= 1_000 && x.ms <= 5_000));
  });

  it("gives up on a site that never answers and reconnects", async () => {
    const t = setup(["hang"]);
    t.live.start(A);
    await settle();
    assert.equal(t.states().at(-1), "reconnecting");
    const watchdog = t.timers.find((x) => x.ms === 60_000);
    assert.ok(watchdog, "a 60 s watchdog is waiting");
    watchdog.fn();
    await settle();
    assert.ok(t.timers.some((x) => x.ms >= 1_000 && x.ms <= 5_000));
    t.lastTimer()!.fn();
    await settle();
    assert.equal(t.states().at(-1), "live");
  });

  it("starts the watchdog over whenever bytes arrive", async () => {
    const t = setup();
    t.live.start(A);
    await settle();
    const first = t.timers.find((x) => x.ms === 60_000)!;
    t.connections[0]!.stream.write(": ping\n\n");
    await settle();
    assert.ok(!t.timers.includes(first));
    assert.equal(t.timers.filter((x) => x.ms === 60_000).length, 1);
  });
});

describe("the event stream parser", () => {
  function parse(chunks: string[]) {
    const events: { event: string; data: string }[] = [];
    const retries: number[] = [];
    const push = createSseParser(
      (e) => void events.push(e),
      (ms) => void retries.push(ms),
    );
    for (const chunk of chunks) push(chunk);
    return { events, retries };
  }

  it("reads events split across chunks", () => {
    const { events } = parse([
      "event: lear",
      "ning.changed\nda",
      'ta: {"a":1}\n',
      "\n",
    ]);
    assert.deepEqual(events, [{ event: "learning.changed", data: '{"a":1}' }]);
  });

  it("reads CRLF line ends, comments, retry and multi-line data", () => {
    const { events, retries } = parse([
      ": hello\r\nretry: 3000\r\n\r\nevent: x\r\ndata: one\r\ndata: two\r\n\r\n",
    ]);
    assert.deepEqual(retries, [3000]);
    assert.deepEqual(events, [{ event: "x", data: "one\ntwo" }]);
  });

  it("gives an event with no name the name message, and skips one with no data", () => {
    const { events } = parse(["data: a\n\n", "event: b\n\n"]);
    assert.deepEqual(events, [{ event: "message", data: "a" }]);
  });

  it("ignores a retry that is not a number", () => {
    const { retries } = parse(["retry: soon\n\nretry: -5\n\n"]);
    assert.deepEqual(retries, []);
  });

  it("refuses an endless line", () => {
    assert.throws(() => parse(["x".repeat(2_000_000)]));
  });
});
