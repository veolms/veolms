/// <reference types="node" />
/**
 * When a lesson asks for a new playback token: ahead of the old one's end, and
 * after the CDN refused it; not because a piece was asked for twice. The rule
 * is the web app's (it has no unit tests of its own), the news of a refusal is
 * this package's, so both are run together here, as a lesson runs them.
 */
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";

import { createLearningLessonVideoSource } from "../../../../../../apps/web/src/learning/player/lessonVideoSource";
import {
  setEarlyShakaPreloadSessionForTests,
  startEarlyShakaPreload,
} from "../shaka-early-preload";
import {
  createShakaNetworkingFilters,
  registerShakaNetworkingFilters,
  type ShakaEventLike,
  type ShakaNetworkRequestLike,
  type ShakaPlayerLike,
  type ShakaRequestFilterLike,
  type ShakaRuntimeLike,
} from "../shaka-internal";

const SEGMENT = 1;
const BAD_HTTP_STATUS = 1001;
const HTTP_ERROR = 1002;
const TIMEOUT = 1003;
const QUERY_LIFE_SECONDS = 900;

/** `n`th token of a lesson, in the shape a query or a path carries. */
const queryToken = (n: number) => String(n).padStart(40, "a");
const pathToken = (n: number) => `pk_1.${n}.by9vcmdf.abcdef0123`;

/** Lets everything already settled run on. */
const settle = async () => {
  for (let turn = 0; turn < 30; turn += 1) await Promise.resolve();
};
const wait = async (seconds: number) => {
  mock.timers.tick(seconds * 1000);
  await settle();
};
const nowSeconds = () => Date.now() / 1000;

/** What the CDN answers: a status, or how the request failed without one. */
type Answer = number | "no answer" | "timeout";

function openLesson(
  options: {
    path?: boolean;
    lifeSeconds?: number;
    renewalSeconds?: number;
    renew?: (n: number) => string;
  } = {},
) {
  const tokenOf = options.path ? pathToken : queryToken;
  const life = options.lifeSeconds ?? QUERY_LIFE_SECONDS;
  let answer: (token: string) => Answer = () => 200;
  let renewals = 0;
  const source = createLearningLessonVideoSource({
    media: {
      src: options.path
        ? `https://cdn.test/t/${tokenOf(0)}/r1/master.m3u8`
        : "https://cdn.test/videos/x/master.m3u8",
      duration: 3600,
    } as Parameters<typeof createLearningLessonVideoSource>[0]["media"],
    mediaKey: "lesson",
    startTime: 0,
    segmentToken: tokenOf(0),
    segmentTokenExpiresAt: nowSeconds() + life,
    pathToken: options.path,
    refreshSegmentToken: async () => {
      renewals += 1;
      const token = (options.renew ?? tokenOf)(renewals);
      if (options.renewalSeconds) {
        await new Promise((resolve) =>
          setTimeout(resolve, options.renewalSeconds! * 1000),
        );
      }
      return {
        token,
        expiresAt: nowSeconds() + QUERY_LIFE_SECONDS,
        pathToken: options.path,
      };
    },
  });

  // A player as far as its requests go: Shaka runs the filters over the
  // request, sends it, and tells of that same request when it failed.
  const filters: ShakaRequestFilterLike[] = [];
  const listeners: ((event: ShakaEventLike) => void)[] = [];
  const player = {
    getNetworkingEngine: () => ({
      registerRequestFilter: (filter: ShakaRequestFilterLike) =>
        filters.push(filter),
    }),
    addEventListener: (type: string, listener: (event: object) => void) => {
      if (type === "downloadfailed") listeners.push(listener);
    },
    removeEventListener: () => {},
  } as unknown as ShakaPlayerLike;
  const runtime = {
    net: { NetworkingEngine: { RequestType: { SEGMENT } } },
  } as unknown as ShakaRuntimeLike;
  registerShakaNetworkingFilters(
    player,
    createShakaNetworkingFilters(source, runtime),
  );

  return {
    renewals: () => renewals,
    cdnAnswers: (next: typeof answer) => {
      answer = next;
    },
    /** Asks for piece `n`; the token it left with, and what came of it. */
    ask: async (n: number) => {
      const request: ShakaNetworkRequestLike = {
        uris: [
          options.path
            ? `https://cdn.test/t/${tokenOf(0)}/r1/seg-${n}.m4s`
            : `https://cdn.test/videos/x/seg-${n}.m4s`,
        ],
        method: "GET",
        headers: {},
      };
      for (const filter of filters) await filter(SEGMENT, request);
      const uri = request.uris[0]!;
      const token = options.path
        ? uri.split("/")[4]!
        : new URL(uri).searchParams.get("t")!;
      const result = answer(token);
      if (result !== 200) {
        const error =
          typeof result === "number"
            ? { code: BAD_HTTP_STATUS, data: [uri, result] }
            : {
                code: result === "timeout" ? TIMEOUT : HTTP_ERROR,
                data: [uri],
              };
        const event = { request, error } as ShakaEventLike;
        for (const listener of listeners) listener(event);
      }
      await settle();
      return { token, result };
    },
  };
}

describe("a lesson's playback token", () => {
  beforeEach(() => {
    mock.timers.enable({
      apis: ["setTimeout", "Date"],
      now: Date.UTC(2026, 11, 28),
    });
  });
  afterEach(() => mock.timers.reset());

  it("is kept when pieces that came are asked for again (a reload)", async () => {
    const lesson = openLesson();
    for (const piece of [1, 2, 3, 1, 2, 3]) await lesson.ask(piece);
    assert.equal(lesson.renewals(), 0);
  });

  for (const path of [false, true]) {
    for (const status of [401, 403]) {
      it(`is renewed once after a ${status}, and the retry has the new one (${path ? "path" : "query"})`, async () => {
        const tokenOf = path ? pathToken : queryToken;
        const lesson = openLesson({ path, renewalSeconds: 3 });
        lesson.cdnAnswers((token) => (token === tokenOf(0) ? status : 200));

        assert.equal((await lesson.ask(1)).result, status);
        await wait(1);
        // The API takes 3 s to answer; the retry comes after 1 s.
        const retry = lesson.ask(1);
        await settle();
        await wait(1);
        await wait(1);
        assert.deepEqual(await retry, { token: tokenOf(1), result: 200 });
        assert.equal(lesson.renewals(), 1);
      });
    }
  }

  it("is renewed once when many pieces are refused at once", async () => {
    const lesson = openLesson();
    lesson.cdnAnswers((token) => (token === queryToken(0) ? 403 : 200));
    await Promise.all([1, 2, 3, 4, 5, 6].map((piece) => lesson.ask(piece)));
    await wait(1);
    const retries = await Promise.all(
      [1, 2, 3, 4, 5, 6].map((piece) => lesson.ask(piece)),
    );
    assert.ok(retries.every(({ result }) => result === 200));
    assert.equal(lesson.renewals(), 1);
  });

  it("is not renewed over and over when the new one is refused too", async () => {
    const lesson = openLesson();
    lesson.cdnAnswers(() => 403);
    for (let second = 0; second < 10; second += 1) {
      await lesson.ask(1);
      await wait(1);
    }
    assert.equal(lesson.renewals(), 1);
  });

  it("is kept when the CDN fails for another reason", async () => {
    const lesson = openLesson();
    for (const answer of [404, 429, 503, "timeout"] as const) {
      lesson.cdnAnswers(() => answer);
      await lesson.ask(1);
      await wait(2);
      await lesson.ask(1);
      await wait(2);
    }
    assert.equal(lesson.renewals(), 0);
  });

  it("is kept when a download is cut and its retry comes", async () => {
    const lesson = openLesson();
    for (const piece of [1, 2, 3]) {
      lesson.cdnAnswers(() => "no answer");
      await lesson.ask(piece);
      await wait(0.5);
      await lesson.ask(piece);
      await wait(1);
      lesson.cdnAnswers(() => 200);
      await lesson.ask(piece);
    }
    assert.equal(lesson.renewals(), 0);
  });

  it("is kept when the same piece is cut once, and once more minutes later", async () => {
    const lesson = openLesson();
    for (let time = 0; time < 2; time += 1) {
      lesson.cdnAnswers(() => "no answer");
      await lesson.ask(1);
      await wait(1);
      lesson.cdnAnswers(() => 200);
      await lesson.ask(1);
      await wait(300);
    }
    assert.equal(lesson.renewals(), 0);
  });

  it("is renewed when a refusal hides its status, as one without CORS headers does", async () => {
    const lesson = openLesson();
    lesson.cdnAnswers((token) => (token === queryToken(0) ? "no answer" : 200));
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await lesson.ask(1);
      await wait(1);
    }
    assert.deepEqual(await lesson.ask(1), {
      token: queryToken(1),
      result: 200,
    });
    assert.equal(lesson.renewals(), 1);
  });

  it("is renewed once, before its end, while the lesson plays", async () => {
    const lesson = openLesson({ lifeSeconds: 300 });
    const ends = nowSeconds() + 300;
    lesson.cdnAnswers((token) =>
      token === queryToken(0) && nowSeconds() >= ends ? 403 : 200,
    );
    for (let piece = 0; piece < 200; piece += 1) {
      assert.equal((await lesson.ask(piece)).result, 200);
      await wait(2);
    }
    assert.equal(lesson.renewals(), 1);
  });

  it("is renewed once, before anything is sent, after a pause it did not outlive", async () => {
    const lesson = openLesson();
    await lesson.ask(1);
    await wait(2 * 3600);
    lesson.cdnAnswers((token) => (token === queryToken(0) ? 403 : 200));
    const answers = await Promise.all([lesson.ask(2), lesson.ask(3)]);
    assert.deepEqual(
      answers.map(({ result }) => result),
      [200, 200],
    );
    assert.equal(lesson.renewals(), 1);
  });

  it("is renewed once each time it ends in a long lesson, and once more when the CDN refuses it before", async () => {
    const lesson = openLesson();
    const revokedAt = nowSeconds() + 1000;
    let refusals = 0;
    lesson.cdnAnswers((token) => {
      // The second token, taken away 1000 s into the lesson.
      if (token !== queryToken(1) || nowSeconds() < revokedAt) return 200;
      refusals += 1;
      return 401;
    });
    for (let piece = 0; piece < 1350; piece += 1) {
      if ((await lesson.ask(piece)).result === 401) {
        await wait(1);
        assert.equal((await lesson.ask(piece)).result, 200);
      }
      await wait(2);
    }
    // 45 minutes: at 780 s, at 1000 s (refused), at 1780 s and at 2560 s.
    assert.equal(refusals, 1);
    assert.equal(lesson.renewals(), 4);
  });

  it("comes after a long pause also when the line is not back at once", async () => {
    let online = false;
    const lesson = openLesson({
      renew: (n) => {
        if (!online) throw new TypeError("Failed to fetch");
        return queryToken(n);
      },
    });
    await lesson.ask(1);
    await wait(2 * 3600);
    await assert.rejects(lesson.ask(2), /expired/u);
    online = true;
    await wait(3);
    assert.deepEqual(await lesson.ask(2), {
      token: queryToken(2),
      result: 200,
    });
    assert.equal(lesson.renewals(), 2);
  });

  it("comes within 10 s of the API's return after an outage of 40 s", async () => {
    let apiBack = false;
    const lesson = openLesson({
      renew: (n) => {
        if (!apiBack) throw Object.assign(new Error("502"), { status: 502 });
        return queryToken(n);
      },
    });
    await wait(2 * 3600);
    const attempt = () =>
      lesson.ask(1).then(
        ({ result }) => result === 200,
        () => false,
      );
    for (let second = 0; second < 40; second += 1) {
      assert.equal(await attempt(), false);
      await wait(1);
    }
    apiBack = true;
    let waited = 0;
    while (!(await attempt())) {
      await wait(1);
      waited += 1;
      assert.ok(waited <= 10, "still waiting 10 s after the API was back");
    }
  });
});

describe("a preload no player has taken over", () => {
  it("tells of its refused pieces too", async () => {
    // Shaka gives a preload an event target of its own until then.
    const listeners: ((event: ShakaEventLike) => void)[] = [];
    let filter: ShakaRequestFilterLike | undefined;
    const noOps = <T extends object>(target: T): T =>
      new Proxy(target, {
        get: (object, key) =>
          key in object
            ? Reflect.get(object, key)
            : key === "then" || key === "default"
              ? undefined
              : () => ({}),
      });
    class Player {
      static isBrowserSupported = () => true;
      constructor() {
        return noOps(this);
      }
      configure = () => true;
      getNetworkingEngine = () => ({
        registerRequestFilter: (added: ShakaRequestFilterLike) => {
          filter = added;
        },
      });
      preload = async () => ({
        addEventListener: (
          _type: string,
          listener: (event: ShakaEventLike) => void,
        ) => listeners.push(listener),
        destroy: async () => undefined,
      });
    }
    const failures: unknown[] = [];
    const page = globalThis as { document?: unknown };
    page.document = {};
    try {
      const session = await startEarlyShakaPreload(
        {
          src: "https://cdn.test/videos/x/manifest.mpd",
          networking: {
            onRequestFailed: (failure) => failures.push(failure),
          },
        },
        {
          runtimeLoader: async () =>
            noOps({
              Player,
              polyfill: { installAll: () => undefined },
              net: { NetworkingEngine: { RequestType: { SEGMENT } } },
            }),
        },
      );
      await session?.preloadPromise;

      const uris = ["https://cdn.test/videos/x/seg-1.m4s"];
      const request = { uris, method: "GET", headers: {} };
      await filter?.(SEGMENT, request);
      const error = { code: BAD_HTTP_STATUS, data: [uris[0], 401] };
      for (const listener of listeners) {
        listener({ request, error } as ShakaEventLike);
      }
      assert.deepEqual(failures, [{ type: "segment", uris, status: 401 }]);
    } finally {
      setEarlyShakaPreloadSessionForTests(null);
      delete page.document;
    }
  });
});
