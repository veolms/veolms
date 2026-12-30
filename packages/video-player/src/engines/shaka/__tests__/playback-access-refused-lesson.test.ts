/// <reference types="node" />
/**
 * What the page keeps of a lesson once the API refuses it a new token: not
 * the answer it was opened with, in memory or in the tab, and nothing at all
 * of a refusal that was meant for the account before this one. The code is
 * the web app's, which has no unit tests of its own.
 */
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { after, afterEach, beforeEach, describe, it, mock } from "node:test";

// What Vite does for these files: its settings object, and pictures as links.
registerHooks({
  load(url, context, nextLoad) {
    if (/\.(?:webp|png|svg|css)(?:\?|$)/u.test(url)) {
      return {
        format: "module",
        source: "export default ''",
        shortCircuit: true,
      };
    }
    const loaded = nextLoad(url, context);
    return url.includes("/apps/web/src/") && loaded.source
      ? {
          ...loaded,
          source: String(loaded.source).replaceAll("import.meta.env", "({})"),
        }
      : loaded;
  },
});

// Typed here: this package's type check does not know the web app's imports.
interface Lesson {
  courseSlug: string;
  lessonNumber: number;
}
interface TabCopy extends Lesson {
  learnerView: boolean;
}
interface WebCode {
  queryClient: { clear(): void };
  getVideoPlaybackBootstrap(lesson: Lesson): Promise<unknown>;
  refreshVideoPlaybackToken(lesson: Lesson): Promise<unknown>;
  getCachedVideoPlaybackBootstrap(lesson: Lesson): unknown;
  getRefusedVideoPlaybackBootstrap(
    lesson: Lesson,
  ): { status: number; code: string } | null;
  keepPlaybackBootstrap(viewer: string, lesson: TabCopy, data: unknown): void;
  readKeptPlaybackBootstrap(viewer: string, lesson: TabCopy): unknown;
  onPlaybackAccessRefused(listener: (lesson: Lesson) => void): () => void;
  authStore: {
    getState(): { user: unknown };
    setUser(user: { id: string; displayName: string } | null): void;
  };
}
// Written out for `pnpm test:changed`, which reads which files a test uses;
// "as string" keeps this package's type check from following them.
const {
  getVideoPlaybackBootstrap,
  refreshVideoPlaybackToken,
  getCachedVideoPlaybackBootstrap,
  getRefusedVideoPlaybackBootstrap,
}: WebCode = await import(
  "../../../../../../apps/web/src/learning/videoPlaybackBootstrap" as string
);
const { keepPlaybackBootstrap, readKeptPlaybackBootstrap }: WebCode =
  await import(
    "../../../../../../apps/web/src/learning/playbackBootstrapHeadStart" as string
  );
const { onPlaybackAccessRefused }: WebCode = await import(
  "../../../../../../apps/web/src/learning/playbackAccessRefused" as string
);
const { authStore }: WebCode = await import(
  "../../../../../../apps/web/src/store/auth.store" as string
);
const { queryClient }: WebCode = await import(
  "../../../../../../apps/web/src/lib/query-client" as string
);

const lesson = { courseSlug: "course", lessonNumber: 2 };
const inTab = { ...lesson, learnerView: false };
const account = (id: string) => ({ id, displayName: id });

// Its timers would keep the test run waiting.
after(() => queryClient.clear());

describe("a lesson the API refuses a new token", () => {
  const page = globalThis as { sessionStorage?: unknown; fetch: typeof fetch };
  const realFetch = page.fetch;
  let answer: (status: number, code: string) => void;
  let told: unknown[];
  let leave: () => void;

  beforeEach(() => {
    const kept = new Map<string, string>();
    page.sessionStorage = {
      get length() {
        return kept.size;
      },
      key: (index: number) => [...kept.keys()][index] ?? null,
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => kept.set(key, value),
      removeItem: (key: string) => kept.delete(key),
    };
    page.fetch = () =>
      new Promise((resolve) => {
        answer = (status, code) =>
          resolve(
            Response.json({ error: { code, message: code } }, { status }),
          );
      });
    told = [];
    leave = onPlaybackAccessRefused((refused) => told.push(refused));
    authStore.setUser(account("learner"));
    keepPlaybackBootstrap("learner", inTab, { segmentToken: "old" });
  });
  afterEach(() => {
    leave();
    page.fetch = realFetch;
    delete page.sessionStorage;
  });

  it("is refused after a reload too, not opened from the tab's copy", async () => {
    assert.ok(readKeptPlaybackBootstrap("learner", inTab));
    const renewal = refreshVideoPlaybackToken(lesson);
    answer(403, "COURSE_ACCESS_DENIED");
    await assert.rejects(renewal);
    assert.equal(readKeptPlaybackBootstrap("learner", inTab), null);
    assert.equal(
      getRefusedVideoPlaybackBootstrap(lesson)?.code,
      "COURSE_ACCESS_DENIED",
    );
    assert.equal(told.length, 1);
  });

  it("is not refused to the account that signed in meanwhile", async () => {
    const renewal = refreshVideoPlaybackToken(lesson);
    authStore.setUser(account("someone else"));
    answer(403, "COURSE_ACCESS_DENIED");
    await assert.rejects(renewal);
    assert.equal(getRefusedVideoPlaybackBootstrap(lesson), null);
    assert.deepEqual(told, []);
  });

  it("does not sign out the account that signed in meanwhile", async () => {
    const renewal = refreshVideoPlaybackToken(lesson);
    const next = account("someone else");
    authStore.setUser(next);
    answer(401, "UNAUTHORIZED");
    await assert.rejects(renewal);
    assert.equal(authStore.getState().user, next);
    assert.deepEqual(told, []);
  });

  it("asks to log in when the refusal itself ends the session", async () => {
    const renewal = refreshVideoPlaybackToken(lesson);
    answer(401, "UNAUTHORIZED");
    await assert.rejects(renewal);
    assert.equal(authStore.getState().user, null);
    assert.equal(getRefusedVideoPlaybackBootstrap(lesson)?.status, 401);
    assert.equal(told.length, 1);
  });
});

describe("a lesson the API refuses to open", () => {
  const page = globalThis as {
    sessionStorage?: unknown;
    window?: unknown;
    fetch: typeof fetch;
  };
  const realFetch = page.fetch;
  const refusal = (code: string) => ({ error: { code, message: code } });
  /** The two ways the answer comes: to the page, or to the document's head. */
  const ways = {
    "asked by the page": () => {
      let answer = (_status: number, _code: string) => {};
      page.fetch = () =>
        new Promise((resolve) => {
          answer = (status, code) =>
            resolve(Response.json(refusal(code), { status }));
        });
      return (status: number, code: string) => answer(status, code);
    },
    "asked from the document's head": () => {
      let answer = (_status: number, _code: string) => {};
      const promise = new Promise((resolve) => {
        answer = (status, code) =>
          resolve({ status, payload: refusal(code), kept: false });
      });
      page.window = {
        __VEO_PLAYBACK_BOOTSTRAP_HEAD__: { ...inTab, promise },
      };
      return answer;
    },
  };

  beforeEach(() => {
    page.sessionStorage = {
      length: 0,
      key: () => null,
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    };
    // Signing out drops what the test before this one was refused.
    authStore.setUser(null);
    authStore.setUser(account("learner"));
  });
  afterEach(() => {
    page.fetch = realFetch;
    delete page.sessionStorage;
  });

  /** The lesson's request, once it is on its way. */
  const open = async () => {
    const opening = getVideoPlaybackBootstrap(lesson);
    await new Promise((resolve) => setTimeout(resolve));
    // Only the head's request is read from it.
    delete page.window;
    return { opening };
  };

  for (const [way, ask] of Object.entries(ways)) {
    for (const [status, code] of [
      [401, "UNAUTHORIZED"],
      [403, "COURSE_ACCESS_DENIED"],
    ] as const) {
      it(`${way}: a late ${status} is not the next account's`, async () => {
        const answer = ask();
        const { opening } = await open();
        const next = account("someone else");
        authStore.setUser(next);
        answer(status, code);
        await assert.rejects(opening);
        assert.equal(authStore.getState().user, next);
        assert.equal(getRefusedVideoPlaybackBootstrap(lesson), null);
      });
    }

    it(`${way}: a 403 stands once the session check names the account`, async () => {
      authStore.setUser(null);
      const answer = ask();
      const { opening } = await open();
      authStore.setUser(account("learner"));
      answer(403, "COURSE_ACCESS_DENIED");
      await assert.rejects(opening);
      assert.equal(getRefusedVideoPlaybackBootstrap(lesson)?.status, 403);
    });

    it(`${way}: a 401 for the account still here ends its session`, async () => {
      const answer = ask();
      const { opening } = await open();
      answer(401, "UNAUTHORIZED");
      await assert.rejects(opening);
      assert.equal(authStore.getState().user, null);
      assert.equal(getRefusedVideoPlaybackBootstrap(lesson)?.status, 401);
    });
  }
});

describe("a lesson whose start answer is slow", () => {
  const page = globalThis as { sessionStorage?: unknown; fetch: typeof fetch };
  const realFetch = page.fetch;
  let asks: ((status: number, body: unknown) => void)[];
  const refused = { error: { code: "REFUSED", message: "REFUSED" } };
  const good = {
    data: {
      version: 1,
      courseSlug: "course",
      lessonId: "lesson-id",
      mediaKey: "media",
      manifestUrl: "/media/master.mpd",
      source: "paid-bootstrap-api",
    },
  };
  /** Lets `ms` pass, and what was waiting for them go on. */
  const pass = async (ms: number) => {
    const settle = async () => {
      for (let turn = 0; turn < 20; turn += 1) {
        await new Promise((resolve) => setImmediate(resolve));
      }
    };
    await settle();
    mock.timers.tick(ms);
    await settle();
  };
  const open = () => {
    const opening = getVideoPlaybackBootstrap(lesson) as Promise<{
      lessonId: string;
    }>;
    opening.catch(() => undefined);
    return opening;
  };

  beforeEach(() => {
    const kept = new Map<string, string>();
    page.sessionStorage = {
      get length() {
        return kept.size;
      },
      key: (index: number) => [...kept.keys()][index] ?? null,
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => kept.set(key, value),
      removeItem: (key: string) => kept.delete(key),
    };
    asks = [];
    page.fetch = () =>
      new Promise((resolve) => {
        asks.push((status, body) => resolve(Response.json(body, { status })));
      });
    authStore.setUser(null);
    authStore.setUser(account("learner"));
    mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  });
  afterEach(() => {
    mock.timers.reset();
    page.fetch = realFetch;
    delete page.sessionStorage;
  });

  it("is asked for once more after two seconds, and the first answer counts", async () => {
    const opening = open();
    await pass(1_900);
    assert.equal(asks.length, 1);
    await pass(200);
    assert.equal(asks.length, 2);
    asks[1]?.(200, good);
    assert.equal((await opening).lessonId, "lesson-id");
    await pass(30_000);
    assert.equal(asks.length, 2);
  });

  it("does not open with an old answer after a newer refusal", async () => {
    const opening = open();
    await pass(30_000);
    assert.equal(asks.length, 2);
    await assert.rejects(opening, { code: "PLAYBACK_BOOTSTRAP_TIMEOUT" });
    // "Try again" is refused; then the answer to the first ask comes.
    const again = open();
    await pass(0);
    asks[2]?.(403, refused);
    await assert.rejects(again, { status: 403 });
    asks[0]?.(200, good);
    await pass(0);
    assert.equal(getCachedVideoPlaybackBootstrap(lesson), null);
    assert.equal(getRefusedVideoPlaybackBootstrap(lesson)?.status, 403);
  });

  it("does not open with an old answer after a refusal that came late itself", async () => {
    const opening = open();
    await pass(30_000);
    await assert.rejects(opening, { code: "PLAYBACK_BOOTSTRAP_TIMEOUT" });
    // "Try again" takes too long as well, and is refused only then.
    const again = open();
    await pass(30_000);
    const told = await again.catch(
      (error: { late?: Promise<unknown> }) => error,
    );
    assert.ok("late" in told && told.late);
    const late = assert.rejects(told.late, { status: 403 });
    asks[2]?.(403, refused);
    asks[3]?.(403, refused);
    await pass(0);
    asks[0]?.(200, good);
    await late;
    await pass(0);
    assert.equal(getCachedVideoPlaybackBootstrap(lesson), null);
    assert.equal(readKeptPlaybackBootstrap("learner", inTab), null);
    assert.equal(getRefusedVideoPlaybackBootstrap(lesson)?.status, 403);
  });

  /** A renewal refused with `status` while the lesson is asked for. */
  const refuseRenewalMeanwhile = async (status: number) => {
    const renewal = assert.rejects(refreshVideoPlaybackToken(lesson));
    const opening = open();
    await pass(0);
    asks[0]?.(status, refused);
    await renewal;
    return opening;
  };

  it("does not open with an answer asked for before a new token was refused", async () => {
    const renewal = refuseRenewalMeanwhile(403);
    await pass(0);
    asks[1]?.(200, good);
    await assert.rejects(renewal, { status: 403 });
    assert.equal(getCachedVideoPlaybackBootstrap(lesson), null);
    assert.equal(readKeptPlaybackBootstrap("learner", inTab), null);
    assert.equal(getRefusedVideoPlaybackBootstrap(lesson)?.status, 403);
  });

  it("asks afresh once that refusal is over, and does not make it last longer", async () => {
    const opening = refuseRenewalMeanwhile(403);
    await pass(0);
    assert.equal(getRefusedVideoPlaybackBootstrap(lesson)?.status, 403);
    await pass(5_500);
    const before = asks.length;
    asks[1]?.(200, good);
    await pass(0);
    assert.equal(asks.length, before + 1);
    assert.equal(getRefusedVideoPlaybackBootstrap(lesson), null);
    asks[before]?.(200, good);
    assert.equal((await opening).lessonId, "lesson-id");
  });

  it("does not hold a visitor's refusal against the account that logged in since", async () => {
    authStore.setUser(null);
    const opening = refuseRenewalMeanwhile(401);
    await pass(0);
    authStore.setUser(account("learner"));
    asks[1]?.(200, good);
    await pass(0);
    assert.equal(getRefusedVideoPlaybackBootstrap(lesson), null);
    asks[2]?.(200, good);
    assert.equal((await opening).lessonId, "lesson-id");
  });

  it('still opens with the first answer after "Try again" failed', async () => {
    const opening = open();
    await pass(30_000);
    await assert.rejects(opening, { code: "PLAYBACK_BOOTSTRAP_TIMEOUT" });
    const again = open();
    await pass(0);
    asks[2]?.(503, refused);
    const failed = await again.catch(
      (error: { status: number; late?: Promise<{ lessonId: string }> }) =>
        error,
    );
    assert.ok("status" in failed && failed.status === 503);
    assert.ok(failed.late);
    asks[0]?.(200, good);
    assert.equal((await failed.late).lessonId, "lesson-id");
  });

  it("does not take the refusal of a visitor for the account that logged in", async () => {
    authStore.setUser(null);
    const opening = open();
    await pass(0);
    authStore.setUser(account("learner"));
    await pass(2_000);
    assert.equal(asks.length, 2);
    asks[0]?.(401, refused);
    await pass(0);
    asks[1]?.(200, good);
    assert.equal((await opening).lessonId, "lesson-id");
  });
});
