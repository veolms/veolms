import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { ApiError } from "../api.ts";
import {
  createLive,
  createSseParser,
  describeStatus,
  type LiveStatus,
} from "../live.ts";

const A = "https://a.example.com";
const settle = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
};

type Script = "open" | ApiError;

function setup(script: Script[] = []) {
  const attempts: string[] = [];
  const statuses: LiveStatus[] = [];
  const timers: { id: number; ms: number; fn: () => void }[] = [];
  const streams: ReadableStreamDefaultController<Uint8Array>[] = [];
  let nextId = 0;
  let random = 0;
  const live = createLive({
    api: {
      stream: async (site: string) => {
        attempts.push(site);
        const next = script.shift() ?? "open";
        if (next !== "open") throw next;
        return new ReadableStream<Uint8Array>({
          start: (c) => void streams.push(c),
        });
      },
    },
    onLearningChanged: () => {},
    onCodingChecked: () => {},
    onReady: () => {},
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
    now: () => 1_000,
  });
  /** The wait before the next try (no connection is open then, so no watchdog is). */
  const retryTimer = () => timers.at(-1);
  return {
    live,
    attempts,
    timers,
    retryTimer,
    state: () => statuses.at(-1)!.state,
    setRandom: (v: number) => void (random = v),
    /** Fire the waiting retry and let the next attempt run. */
    async retry() {
      const timer = retryTimer()!;
      timers.splice(timers.indexOf(timer), 1);
      timer.fn();
      await settle();
    },
    send: (text: string) =>
      streams.at(-1)!.enqueue(new TextEncoder().encode(text)),
    drop: () => streams.at(-1)!.close(),
  };
}

describe("a site that has the live stream switched off (503)", () => {
  it("stops trying and says live updates are off", async () => {
    const t = setup([new ApiError(503, "off")]);
    t.live.start(A);
    await settle();
    assert.equal(t.state(), "unavailable");
    assert.equal(t.attempts.length, 1);
    assert.equal(t.retryTimer(), undefined, "no retry is waiting");
    assert.equal(t.timers.length, 0, "no watchdog either");
  });

  it("tries once more when the learner starts it again", async () => {
    const t = setup([new ApiError(503, "off")]);
    t.live.start(A);
    await settle();
    t.live.start(A);
    await settle();
    assert.equal(t.attempts.length, 2);
    assert.equal(t.state(), "live");
  });

  it("shows live updates off in the status bar", () => {
    const view = describeStatus({
      state: "unavailable",
      site: A,
      lastSync: undefined,
    })!;
    assert.equal(view.text, "● VeoLMS live updates off");
    assert.ok(view.tooltip.includes(A));
    assert.match(view.tooltip, /refresh/i);
  });
});

describe("a site that refuses the stream for now (429 and other 4xx)", () => {
  it("doubles the wait after each refusal, up to 60 seconds", async () => {
    const t = setup(Array.from({ length: 9 }, () => new ApiError(429, "busy")));
    t.live.start(A);
    await settle();
    const waits: number[] = [];
    for (let i = 0; i < 8; i++) {
      waits.push(t.retryTimer()!.ms);
      await t.retry();
    }
    assert.deepEqual(
      waits,
      [1_000, 2_000, 4_000, 8_000, 16_000, 32_000, 60_000, 60_000],
    );
    assert.equal(t.state(), "reconnecting");
  });

  it("adds the jitter on top, and still backs off at the cap", async () => {
    const t = setup(Array.from({ length: 8 }, () => new ApiError(429, "busy")));
    t.setRandom(0.5);
    t.live.start(A);
    await settle();
    assert.equal(t.retryTimer()!.ms, 1_000 + 2_000);
    await t.retry();
    assert.equal(t.retryTimer()!.ms, 2_000 + 2_000);
    for (let i = 0; i < 6; i++) await t.retry();
    assert.equal(t.retryTimer()!.ms, 60_000 + 2_000);
  });

  it("treats any other 4xx the same way", async () => {
    const t = setup([new ApiError(403, "no"), new ApiError(404, "gone")]);
    t.live.start(A);
    await settle();
    assert.equal(t.retryTimer()!.ms, 1_000);
    await t.retry();
    assert.equal(t.retryTimer()!.ms, 2_000);
  });

  it("starts from the beginning after a successful ready", async () => {
    const t = setup([
      new ApiError(429, "busy"),
      new ApiError(429, "busy"),
      "open",
    ]);
    t.live.start(A);
    await settle();
    await t.retry();
    assert.equal(t.retryTimer()!.ms, 2_000);
    await t.retry();
    assert.equal(t.state(), "live");
    t.send("event: ready\ndata: {}\n\n");
    await settle();
    t.drop();
    await settle();
    assert.equal(t.retryTimer()!.ms, 1_000, "first wait again");
  });

  it("keeps a plain network failure or a 5xx at the usual 1 to 5 seconds", async () => {
    const t = setup([
      new ApiError(0, "none"),
      new ApiError(502, "bad"),
      new ApiError(500, "bad"),
    ]);
    t.live.start(A);
    await settle();
    for (let i = 0; i < 3; i++) {
      assert.equal(t.retryTimer()!.ms, 1_000);
      await t.retry();
    }
  });

  it("a 401 still stops for good", async () => {
    const t = setup([new ApiError(429, "busy"), new ApiError(401, "out")]);
    t.live.start(A);
    await settle();
    await t.retry();
    assert.equal(t.state(), "signed-out");
    assert.equal(t.retryTimer(), undefined);
  });
});

describe("an event that never ends", () => {
  it("is refused once its data passes 64 KB without a blank line", () => {
    const push = createSseParser(
      () => {},
      () => {},
    );
    const line = `data: ${"x".repeat(1_000)}\n`;
    assert.throws(() => {
      for (let i = 0; i < 70; i++) push(line);
    }, /too long/);
  });

  it("lets a big event that is under the limit through, and counts each event on its own", () => {
    const seen: number[] = [];
    const push = createSseParser(
      (e) => void seen.push(e.data.length),
      () => {},
    );
    const big = `data: ${"x".repeat(30_000)}\n`;
    for (let i = 0; i < 5; i++) push(`${big}\n`);
    assert.deepEqual(seen, [30_000, 30_000, 30_000, 30_000, 30_000]);
  });

  it("drops the connection and reconnects", async () => {
    const t = setup();
    t.live.start(A);
    await settle();
    t.send(`data: ${"x".repeat(70_000)}\n`);
    await settle();
    assert.equal(t.state(), "reconnecting");
    assert.ok(t.retryTimer(), "a retry is waiting");
    await t.retry();
    assert.equal(t.attempts.length, 2);
  });
});
