/// <reference types="node" />
/**
 * What the page keeps of a lesson once the API refuses it a new token: not
 * the answer it was opened with, in memory or in the tab, and nothing at all
 * of a refusal that was meant for the account before this one. The code is
 * the web app's, which has no unit tests of its own.
 */
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { after, afterEach, beforeEach, describe, it } from "node:test";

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
  refreshVideoPlaybackToken(lesson: Lesson): Promise<unknown>;
  getRefusedVideoPlaybackBootstrap(
    lesson: Lesson,
  ): { status: number; code: string } | null;
  keepPlaybackBootstrap(viewer: string, lesson: TabCopy, data: unknown): void;
  readKeptPlaybackBootstrap(viewer: string, lesson: TabCopy): unknown;
  onPlaybackAccessRefused(listener: (lesson: Lesson) => void): () => void;
  authStore: {
    getState(): { user: unknown };
    setUser(user: { id: string; displayName: string }): void;
  };
}
// Written out for `pnpm test:changed`, which reads which files a test uses;
// "as string" keeps this package's type check from following them.
const { refreshVideoPlaybackToken, getRefusedVideoPlaybackBootstrap }: WebCode =
  await import(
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

  // Its timers would keep the test run waiting.
  after(() => queryClient.clear());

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
