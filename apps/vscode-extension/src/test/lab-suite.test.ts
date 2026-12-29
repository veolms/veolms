import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

import { ApiError } from "../api.ts";
import {
  NOT_DOWNLOADED,
  createSuiteStore,
  loadSealingKey,
  loadSuite,
  prefetchSuite,
  type SuiteStore,
} from "../lab-suite.ts";

const SITE = "https://learn.example.com";
const ID = crypto.randomUUID();

const lesson = (versionId: string, kind = "function") => ({
  assignment: {},
  exercise: {
    id: crypto.randomUUID(),
    versionId,
    title: "Sum",
    kind,
    statement: "Add.",
    starterFiles: [
      { path: "index.js", content: "x" },
      { path: "spec.md", content: "r", readOnly: true },
    ],
    supportFiles: [{ path: "helper.js", content: "h", hidden: true }],
    entry: { file: "index.js", export: "sum" },
    tests: { cases: [] },
    hints: [],
    settings: {},
    suiteHash: `hash-${versionId}`,
  },
});

// The fake skips schema parsing: it hands back the shape the contract describes.
const apiReturning = (data: unknown) => ({
  get: async () => data as never,
});
// The suite asks for the sealing key in the background, unawaited: refusing it keeps that
// write from racing the test's folder cleanup.
const lessonOnly = (path: string, data: unknown): never => {
  if (path.endsWith("/sealing-key")) throw new Error("no key in this test");
  return data as never;
};
const apiFailing = (error: unknown) => ({
  get: async () => {
    throw error;
  },
});

describe("loadSuite", () => {
  let dir: string;
  let store: SuiteStore;
  before(async () => {
    dir = await mkdtemp(join(tmpdir(), "procodrr-suite-"));
    store = createSuiteStore(dir);
  });
  after(async () => rm(dir, { recursive: true, force: true }));

  it("returns the online suite and caches it", async () => {
    const suite = await loadSuite(
      { api: apiReturning(lesson("v1")), store },
      SITE,
      ID,
    );
    assert.equal(suite.versionId, "v1");
    assert.deepEqual(
      suite.supportFiles.map((f) => f.path),
      ["helper.js"],
    );
    assert.deepEqual(
      suite.readOnlyFiles.map((f) => f.path),
      ["spec.md"],
    );
    assert.equal((await store.read(`${SITE}|${ID}`))?.versionId, "v1");
  });

  it("two asks at the same time are one request; a later one asks again", async () => {
    let asked = 0;
    const api = {
      account: async () => "u",
      get: async (_s: string, path: string) => {
        const answer = lessonOnly(path, lesson("v1"));
        asked++;
        await new Promise((r) => setTimeout(r, 10));
        return answer;
      },
    };
    await Promise.all([
      loadSuite({ api, store }, SITE, ID),
      prefetchSuite({ api, store }, SITE, ID),
    ]);
    assert.equal(asked, 1);
    await loadSuite({ api, store }, SITE, ID);
    assert.equal(asked, 2);
  });

  it("uses the cached suite when the request fails", async () => {
    for (const error of [
      new ApiError(0, "Could not reach https://learn.example.com."),
      new TypeError("fetch failed"),
      new ApiError(503, "down"),
    ]) {
      const suite = await loadSuite(
        { api: apiFailing(error), store },
        SITE,
        ID,
      );
      assert.equal(suite.versionId, "v1");
    }
  });

  it("signed out (a 401) the cached suite stands in: the lab still runs on this computer", async () => {
    const suite = await loadSuite(
      { api: apiFailing(new ApiError(401, "Not signed in")), store },
      SITE,
      ID,
    );
    assert.equal(suite.versionId, "v1");
    await assert.rejects(
      loadSuite(
        { api: apiFailing(new ApiError(401, "Not signed in")), store },
        SITE,
        crypto.randomUUID(),
      ),
      { message: NOT_DOWNLOADED },
    );
  });

  it("does not hide a 403 or 404 behind the cache", async () => {
    for (const status of [403, 404]) {
      const error = new ApiError(status, "no");
      await assert.rejects(
        loadSuite({ api: apiFailing(error), store }, SITE, ID),
        error,
      );
    }
  });

  it("throws NOT_DOWNLOADED when offline with no cache", async () => {
    await assert.rejects(
      loadSuite(
        {
          api: apiFailing(
            new ApiError(0, "Could not reach https://learn.example.com."),
          ),
          store,
        },
        SITE,
        crypto.randomUUID(),
      ),
      { message: NOT_DOWNLOADED },
    );
  });

  it("refreshes the cache when the version changes", async () => {
    await loadSuite({ api: apiReturning(lesson("v2")), store }, SITE, ID);
    assert.equal((await store.read(`${SITE}|${ID}`))?.versionId, "v2");
  });

  it("says a web lab runs on the website", async () => {
    await assert.rejects(
      loadSuite({ api: apiReturning(lesson("v3", "web")), store }, SITE, ID),
      { message: "This lab runs on the website." },
    );
  });
});

describe("loadSuite: what opens the answer", () => {
  const withHelp = (versionId: string) => {
    const l = lesson(versionId) as any;
    l.assignment = {
      solutionPolicy: "after_failed_submits",
      solutionAfterFailedSubmits: 3,
    };
    l.exercise.hasEditorial = true;
    l.state = {
      attempts: 4,
      failedAttempts: 2,
      passed: false,
      solutionAvailable: false,
    };
    return l;
  };
  it("keeps the policy and, per account, the server's counts", async () => {
    const dir = await mkdtemp(join(tmpdir(), "procodrr-help-"));
    try {
      const store = createSuiteStore(dir);
      const api = {
        get: async (_site: string, path: string) =>
          lessonOnly(path, withHelp("v1")),
        account: async () => "A",
      };
      const suite = await loadSuite({ api, store }, SITE, ID);
      assert.deepEqual(suite.help, {
        policy: "after_failed_submits",
        after: 3,
        hasEditorial: true,
      });
      const key = `${SITE}|${ID}`;
      assert.deepEqual(await store.readState("A", key), {
        failedAttempts: 2,
        passed: false,
        solutionAvailable: false,
      });
      assert.equal(await store.readState("B", key), undefined);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
  it("A's counts are never filed under B when the account changes before the reply", async () => {
    const dir = await mkdtemp(join(tmpdir(), "procodrr-help-"));
    try {
      const store = createSuiteStore(dir);
      const asked: unknown[] = [];
      let calls = 0;
      const api = {
        get: async (...a: unknown[]) => {
          asked.push(a[3]);
          return lessonOnly(a[1] as string, withHelp("v1"));
        },
        // A when the lab is asked for, B when the reply lands.
        account: async () => (calls++ === 0 ? "A" : "B"),
      };
      await loadSuite({ api, store }, SITE, ID);
      const key = `${SITE}|${ID}`;
      assert.equal(asked[0], "A");
      assert.equal(await store.readState("A", key), undefined);
      assert.equal(await store.readState("B", key), undefined);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
  it("rewrites a saved suite that has no policy yet, and stores no counts for nobody", async () => {
    const dir = await mkdtemp(join(tmpdir(), "procodrr-help-"));
    try {
      const store = createSuiteStore(dir);
      const key = `${SITE}|${ID}`;
      const old = await loadSuite(
        { api: apiReturning(lesson("v1")), store },
        SITE,
        ID,
      );
      await store.write(key, { ...old, help: undefined });
      const api = {
        get: async () => withHelp("v1") as never,
        account: async () => undefined,
      };
      await loadSuite({ api, store }, SITE, ID);
      assert.equal((await store.read(key))?.help?.after, 3);
      assert.equal(await store.readState("undefined", key), undefined);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("loadSuite and the sealing key", () => {
  it("a stalled key request does not hold up the suite", async () => {
    const dir = await mkdtemp(join(tmpdir(), "procodrr-keystall-"));
    try {
      const store = createSuiteStore(dir);
      const api = {
        get: async (_s: string, path: string) =>
          path.endsWith("/sealing-key")
            ? new Promise<never>(() => {}) // never answers
            : (lesson("v1") as never),
      };
      const suite = await Promise.race([
        loadSuite({ api, store }, SITE, crypto.randomUUID()),
        new Promise<"stuck">((r) => setTimeout(() => r("stuck"), 2000)),
      ]);
      assert.notEqual(suite, "stuck");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("prefetchSuite (a lab opened online)", () => {
  it("downloads and caches the checks, so a later offline run has them", async () => {
    const dir = await mkdtemp(join(tmpdir(), "procodrr-prefetch-"));
    try {
      const store = createSuiteStore(dir);
      const id = crypto.randomUUID();
      assert.equal(
        await prefetchSuite(
          { api: apiReturning(lesson("v9")), store },
          SITE,
          id,
        ),
        true,
      );
      const offline = apiFailing(new ApiError(0, "offline"));
      assert.equal(
        (await loadSuite({ api: offline, store }, SITE, id)).title,
        "Sum",
      );
      assert.equal(
        await prefetchSuite({ api: offline, store }, SITE, id),
        true,
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("a failed download is quiet: false, no throw, nothing cached", async () => {
    const dir = await mkdtemp(join(tmpdir(), "procodrr-prefetch-"));
    try {
      const store = createSuiteStore(dir);
      const id = crypto.randomUUID();
      for (const error of [
        new ApiError(0, "offline"),
        new ApiError(403, "no"),
        new TypeError("x"),
      ])
        assert.equal(
          await prefetchSuite({ api: apiFailing(error), store }, SITE, id),
          false,
        );
      assert.equal(await store.read(`${SITE}|${id}`), undefined);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("loadSealingKey", () => {
  const KEY = { kid: "k1", publicKey: "pk" };
  const keyApi = (get: () => Promise<unknown>) => ({ get: get as never });

  it("keeps the key it was given and uses the kept copy when the site cannot be reached", async () => {
    const dir = await mkdtemp(join(tmpdir(), "procodrr-key-"));
    try {
      const store = createSuiteStore(dir);
      assert.equal(
        await loadSealingKey(
          {
            api: keyApi(async () => {
              throw new ApiError(503, "no key");
            }),
            store,
          },
          SITE,
        ),
        undefined,
      );
      assert.deepEqual(
        await loadSealingKey({ api: keyApi(async () => KEY), store }, SITE),
        KEY,
      );
      const offline = keyApi(async () => {
        throw new ApiError(0, "offline");
      });
      // Another window, offline: the kept copy stands in.
      assert.deepEqual(
        await loadSealingKey(
          { api: offline, store: createSuiteStore(dir) },
          SITE,
        ),
        KEY,
      );
      // This window asked a moment ago, so it does not ask again until ten minutes have passed.
      let asked = 0;
      const api = keyApi(async () => {
        asked++;
        return KEY;
      });
      await loadSealingKey({ api, store }, SITE);
      assert.equal(asked, 0);
      await loadSealingKey({ api, store }, SITE, Date.now() + 11 * 60_000);
      assert.equal(asked, 1);
      await loadSealingKey({ api, store }, "https://other.example.com");
      assert.equal(asked, 2);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("returns the fresh key even when it cannot be kept", async () => {
    const store = {
      writeKey: async () => {
        throw new Error("disk full");
      },
      readKey: async () => undefined,
    } as unknown as SuiteStore;
    assert.deepEqual(
      await loadSealingKey({ api: keyApi(async () => KEY), store }, SITE),
      KEY,
    );
  });
});
