import assert from "node:assert/strict";
import { describe, it } from "node:test";

// The editor cache is a classic script for the service worker's
// importScripts; importing it here installs the same API on globalThis.
await import("./editor-cache.js");

const {
  cacheNameFor,
  expiredEntries,
  isExpired,
  quotaVictims,
  createEditorCache,
} = globalThis.VeoEditorCache;

const SCOPE = "https://academy.test/";
const MANIFEST = `${SCOPE}editor-assets.json`;
const DAY = 24 * 60 * 60 * 1000;

function responseFor(url, body = `// ${url}`) {
  return new Response(body, {
    status: 200,
    headers: { "content-type": "text/javascript" },
  });
}

class FakeCache {
  constructor() {
    this.entries = new Map();
    this.failPuts = 0;
    this.failPutCounts = new Map();
    this.failDeletes = 0;
    this.puts = 0;
  }
  key(input) {
    return typeof input === "string" ? input : input.url;
  }
  async match(input) {
    // Browser Cache Storage returns a separate readable response per match;
    // mirror that so two hits can each read the body.
    const stored = this.entries.get(this.key(input));
    return stored ? stored.clone() : stored;
  }
  async put(input, response) {
    this.puts += 1;
    const url = this.key(input);
    // Cache Storage consumes the response body before a write can fail.
    const body = await response.arrayBuffer();
    const remaining = this.failPutCounts.get(url) || 0;
    if (remaining > 0) {
      this.failPutCounts.set(url, remaining - 1);
      const error = new Error("The quota has been exceeded.");
      error.name = "QuotaExceededError";
      throw error;
    }
    if (this.failPuts > 0) {
      this.failPuts -= 1;
      const error = new Error("The quota has been exceeded.");
      error.name = "QuotaExceededError";
      throw error;
    }
    this.entries.set(
      url,
      new Response(body, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
      }),
    );
  }
  async delete(input) {
    if (this.failDeletes > 0) {
      this.failDeletes -= 1;
      throw new Error("cache delete failed");
    }
    return this.entries.delete(this.key(input));
  }
}

class FakeCacheStorage {
  constructor() {
    this.caches = new Map();
  }
  async open(name) {
    if (!this.caches.has(name)) this.caches.set(name, new FakeCache());
    return this.caches.get(name);
  }
  async delete(name) {
    return this.caches.delete(name);
  }
  async keys() {
    return [...this.caches.keys()];
  }
  async match(input) {
    for (const cache of this.caches.values()) {
      const hit = await cache.match(input);
      if (hit) return hit;
    }
    return undefined;
  }
  cacheFor(name) {
    return this.caches.get(name);
  }
}

function memoryMetaStore() {
  const rows = new Map();
  return {
    rows,
    async all() {
      return [...rows.values()].map((entry) => ({ ...entry }));
    },
    async get(key) {
      return rows.get(key);
    },
    async put(entry) {
      rows.set(entry.key, { ...entry });
    },
    async delete(key) {
      rows.delete(key);
    },
    async deleteCache(cache) {
      for (const [key, entry] of rows) {
        if (entry.cache === cache) rows.delete(key);
      }
    },
  };
}

function createHarness({
  assets = ["/assets/editor.js", "/assets/json.worker.js", "/assets/app.css"],
  version = "build-one",
  now = 1_000_000_000,
  clock,
  metaStore = memoryMetaStore(),
  caches = new FakeCacheStorage(),
} = {}) {
  const network = new Map();
  let fetches = 0;
  const manifest = { version, assets };
  let manifestFails = false;
  const fetchImpl = async (input, init) => {
    const url = typeof input === "string" ? input : input.url;
    if (url === MANIFEST) {
      if (manifestFails) throw new Error("offline");
      if (init?.cache === "no-store") {
        return new Response(JSON.stringify(manifest), { status: 200 });
      }
    }
    fetches += 1;
    if (!network.has(url)) network.set(url, responseFor(url));
    const value = network.get(url);
    if (value instanceof Error) throw value;
    return value.clone();
  };
  const runtime = createEditorCache({
    caches,
    metaStore,
    fetchImpl,
    now: clock ?? (() => now),
    scopeUrl: SCOPE,
    manifestUrl: MANIFEST,
  });
  return {
    runtime,
    caches,
    metaStore,
    manifest,
    fetchImpl,
    network,
    get fetches() {
      return fetches;
    },
    get manifestFails() {
      return manifestFails;
    },
    set manifestFails(value) {
      manifestFails = value;
    },
    set offline(value) {
      for (const url of assets) {
        network.set(
          new URL(url, SCOPE).href,
          value ? new Error("offline") : responseFor(url),
        );
      }
    },
  };
}

function fetchEvent(url) {
  const waits = [];
  return {
    request: new Request(new URL(url, SCOPE).href),
    response: undefined,
    waits,
    respondWith(value) {
      this.response = value;
    },
    waitUntil(value) {
      waits.push(value);
    },
  };
}

async function settle(event) {
  if (event.response) await event.response;
  await Promise.all(event.waits);
}

describe("expiry decisions", () => {
  it("treats seven days as the line, and missing times as not expired", () => {
    const now = 10 * DAY;
    const cutoff = 7 * DAY;
    assert.equal(isExpired({ lastAccessedAt: now - cutoff }, now), true);
    assert.equal(isExpired({ lastAccessedAt: now - cutoff + 1 }, now), false);
    assert.equal(isExpired({ lastAccessedAt: undefined }, now), false);
    assert.equal(isExpired(null, now), false);
  });

  it("leaves resources with an operation in progress alone", () => {
    const now = 10 * DAY;
    const entries = [
      { url: "a", cache: "c", lastAccessedAt: now - 8 * DAY },
      { url: "b", cache: "c", lastAccessedAt: now - 8 * DAY },
    ];
    const expired = expiredEntries(entries, now, new Set(["a"]));
    assert.deepEqual(
      expired.map((entry) => entry.url),
      ["b"],
    );
  });

  it("evicts the least recently used first when making room", () => {
    const entries = [
      { url: "new", lastAccessedAt: 30 },
      { url: "old", lastAccessedAt: 10 },
      { url: "middle", lastAccessedAt: 20 },
    ];
    assert.deepEqual(
      quotaVictims(entries, new Set(), 2).map((entry) => entry.url),
      ["old", "middle"],
    );
  });

  it("keeps cache names one safe token", () => {
    assert.equal(cacheNameFor("abc123"), "veolms-editor-abc123");
    assert.equal(cacheNameFor("a/b c"), "veolms-editor-a-b-c");
  });
});

describe("the editor cache", () => {
  it("caches an asset on its first load and serves the next from cache", async () => {
    const harness = createHarness();
    await harness.runtime.init();
    const first = fetchEvent("/assets/editor.js");
    assert.equal(harness.runtime.handleFetch(first), true);
    await settle(first);
    assert.equal((await first.response).status, 200);
    assert.equal(harness.fetches, 1);

    const second = fetchEvent("/assets/editor.js");
    assert.equal(harness.runtime.handleFetch(second), true);
    await settle(second);
    assert.equal(harness.fetches, 1, "the second load came from the cache");
    assert.equal((await second.response).status, 200);
    // Both hits must deliver readable bodies, like real Cache Storage.
    assert.equal(
      await (await first.response).clone().text(),
      `// ${SCOPE}assets/editor.js`,
    );
    assert.equal(
      await (await second.response).clone().text(),
      `// ${SCOPE}assets/editor.js`,
    );

    const cache = harness.caches.cacheFor("veolms-editor-build-one");
    assert.ok(cache.entries.has(`${SCOPE}assets/editor.js`));
    const rows = await harness.metaStore.all();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].url, `${SCOPE}assets/editor.js`);
    assert.equal(rows[0].cache, "veolms-editor-build-one");
    assert.equal(rows[0].version, "build-one");
  });

  it("does not touch API, navigation or other pages", async () => {
    const harness = createHarness();
    await harness.runtime.init();
    assert.equal(
      harness.runtime.matches(
        new Request(`${SCOPE}v1/settings`, { method: "GET" }),
      ),
      false,
    );
    assert.equal(
      harness.runtime.matches(new Request(SCOPE, { method: "GET" })),
      false,
    );
    assert.equal(
      harness.runtime.matches(new Request(`${SCOPE}assets/editor.js`)),
      true,
    );
    assert.equal(
      harness.runtime.matches({
        method: "GET",
        mode: "navigate",
        url: `${SCOPE}assets/editor.js`,
      }),
      false,
    );
    assert.equal(
      harness.runtime.matches(
        new Request(`${SCOPE}assets/editor.js`, { method: "POST" }),
      ),
      false,
    );
  });

  it("warms every asset once, even for overlapping requests", async () => {
    const harness = createHarness();
    await harness.runtime.init();
    const [first, second] = await Promise.all([
      harness.runtime.warm(),
      harness.runtime.warm(),
    ]);
    assert.equal(first.cached, 3);
    assert.equal(second.cached, 3);
    assert.equal(harness.fetches, 3, "no asset was downloaded twice");
  });

  it("serves the editor with the network gone", async () => {
    const harness = createHarness();
    await harness.runtime.init();
    await harness.runtime.warm();
    harness.offline = true;

    for (const url of harness.manifest.assets) {
      const event = fetchEvent(url);
      assert.equal(harness.runtime.handleFetch(event), true);
      await settle(event);
      assert.equal((await event.response).status, 200);
    }
  });

  it("drops resources unused for seven days, and keeps the rest", async () => {
    let now = 10 * DAY;
    const harness = createHarness({ now });
    await harness.runtime.init();
    await harness.runtime.warm();
    const cache = harness.caches.cacheFor("veolms-editor-build-one");
    const urls = harness.manifest.assets.map((url) => new URL(url, SCOPE).href);

    const expiredUrl = new URL("/assets/editor.js", SCOPE).href;
    const rows = await harness.metaStore.all();
    const expiredRow = rows.find((row) => row.url === expiredUrl);
    assert.ok(expiredRow);
    await harness.metaStore.put({
      ...expiredRow,
      key: expiredRow.key,
      lastAccessedAt: now - 8 * DAY,
    });

    now += 1;
    const result = await harness.runtime.cleanup();
    assert.equal(result.expired, 1);
    assert.equal(cache.entries.has(expiredUrl), false);
    assert.equal(cache.entries.has(urls[1]), true);
    const left = await harness.metaStore.all();
    assert.equal(
      left.some((entry) => entry.url === expiredUrl),
      false,
    );
    assert.ok(left.some((entry) => entry.url === urls[1]));
  });

  it("counts a cache hit as fresh access", async () => {
    let now = 10 * DAY;
    const harness = createHarness({ clock: () => now });
    await harness.runtime.init();
    await harness.runtime.warm();
    now += 6 * DAY;
    const event = fetchEvent("/assets/editor.js");
    harness.runtime.handleFetch(event);
    await settle(event);

    now += 2 * DAY;
    const result = await harness.runtime.cleanup();
    assert.equal(
      result.expired,
      2,
      "the two untouched assets passed seven days",
    );
    const rows = await harness.metaStore.all();
    assert.ok(
      rows.some((entry) => entry.url === `${SCOPE}assets/editor.js`),
      "the asset that was used stayed",
    );
  });

  it("switches builds and removes the old cache only after warming", async () => {
    const caches = new FakeCacheStorage();
    const metaStore = memoryMetaStore();
    const first = createHarness({ caches, metaStore, version: "one" });
    await first.runtime.init();
    await first.runtime.warm();
    assert.ok(caches.cacheFor("veolms-editor-one"));

    const second = createHarness({
      caches,
      metaStore,
      version: "two",
      assets: ["/assets/editor-two.js"],
    });
    await second.runtime.init();
    // Before the new build is warmed, the old one is still the offline copy.
    await second.runtime.cleanup();
    assert.ok(caches.cacheFor("veolms-editor-one"));

    await second.runtime.warm();
    assert.ok(caches.cacheFor("veolms-editor-two"));
    assert.equal(caches.cacheFor("veolms-editor-one"), undefined);
    const rows = (await metaStore.all()).filter((entry) => entry.url);
    assert.deepEqual(
      rows.map((entry) => entry.cache),
      ["veolms-editor-two"],
    );
    assert.deepEqual(
      [...new Set(rows.map((entry) => entry.version))],
      ["two"],
      "warmed resources record the build they belong to",
    );
  });

  it("keeps the previous build routed and cached when a replacement warm fails", async () => {
    const caches = new FakeCacheStorage();
    const metaStore = memoryMetaStore();
    const first = createHarness({ caches, metaStore, version: "one" });
    await first.runtime.init();
    await first.runtime.warm();
    const oldUrl = `${SCOPE}assets/editor.js`;
    const oldEntry = caches.cacheFor("veolms-editor-one").entries.get(oldUrl);
    assert.ok(oldEntry);

    const second = createHarness({
      caches,
      metaStore,
      version: "two",
      assets: ["/assets/editor-two.js"],
    });
    await second.runtime.init();
    second.network.set(`${SCOPE}assets/editor-two.js`, new Error("offline"));
    second.network.set(oldUrl, new Error("offline"));

    const result = await second.runtime.warm();
    assert.ok(result.rejected > 0);
    assert.equal(second.runtime.matches(new Request(oldUrl)), true);
    assert.equal(
      second.runtime.matches(new Request(`${SCOPE}assets/editor-two.js`)),
      false,
    );
    assert.equal(
      caches.cacheFor("veolms-editor-one").entries.get(oldUrl),
      oldEntry,
    );
    const event = fetchEvent("/assets/editor.js");
    second.runtime.handleFetch(event);
    await settle(event);
    assert.equal((await event.response).status, 200);

    const saved = await metaStore.get("manifest");
    assert.equal(saved.version, "one");
    await second.runtime.cleanup();
    assert.ok(caches.cacheFor("veolms-editor-one"));
  });

  it("refuses an HTML fallback from being cached or promoted", async () => {
    const caches = new FakeCacheStorage();
    const metaStore = memoryMetaStore();
    const runtime = createEditorCache({
      caches,
      metaStore,
      fetchImpl: async (input) => {
        const url = typeof input === "string" ? input : input.url;
        if (url === MANIFEST) {
          return new Response(
            JSON.stringify({
              version: "one",
              assets: ["/assets/editor.js"],
            }),
            { status: 200 },
          );
        }
        return new Response("<!doctype html><title>App</title>", {
          status: 200,
          headers: { "content-type": "text/html; charset=utf-8" },
        });
      },
      now: () => 1_000_000_000,
      scopeUrl: SCOPE,
      manifestUrl: MANIFEST,
    });
    const result = await runtime.warm();
    assert.equal(result.rejected, 1);
    assert.equal(await metaStore.get("manifest"), undefined);
    assert.equal(caches.cacheFor("veolms-editor-one")?.entries.size ?? 0, 0);

    await runtime.init();
    const event = fetchEvent("/assets/editor.js");
    assert.equal(runtime.handleFetch(event), true);
    await settle(event);
    assert.equal(
      await (await event.response).text(),
      "<!doctype html><title>App</title>",
    );
    assert.equal(caches.cacheFor("veolms-editor-one")?.entries.size ?? 0, 0);
  });

  it("times out a stalled asset body so a later warm can retry", async () => {
    const caches = new FakeCacheStorage();
    const metaStore = memoryMetaStore();
    let stall = true;
    const runtime = createEditorCache({
      caches,
      metaStore,
      fetchImpl: async (input, init) => {
        const url = typeof input === "string" ? input : input.url;
        if (url === MANIFEST) {
          return new Response(
            JSON.stringify({
              version: "one",
              assets: ["/assets/editor.js"],
            }),
            { status: 200 },
          );
        }
        if (stall) {
          return new Response(
            new ReadableStream({
              start(controller) {
                init?.signal?.addEventListener(
                  "abort",
                  () => {
                    try {
                      controller.error(new Error("aborted"));
                    } catch {
                      // Already closed.
                    }
                  },
                  { once: true },
                );
              },
            }),
            {
              status: 200,
              headers: { "content-type": "text/javascript" },
            },
          );
        }
        return responseFor(url, "// editor");
      },
      assetTimeoutMs: 20,
      now: () => 1_000_000_000,
      scopeUrl: SCOPE,
      manifestUrl: MANIFEST,
    });
    const first = await runtime.warm();
    assert.equal(first.rejected, 1);
    assert.equal(
      runtime.matches(new Request(`${SCOPE}assets/editor.js`)),
      false,
    );

    stall = false;
    const second = await runtime.warm();
    assert.equal(second.rejected, 0);
    assert.equal(second.cached, 1);
    assert.equal(
      runtime.matches(new Request(`${SCOPE}assets/editor.js`)),
      true,
    );
  });

  it("keeps the saved build's assets when a later live manifest read fails", async () => {
    const harness = createHarness();
    await harness.runtime.init();
    await harness.runtime.warm();
    const cache = harness.caches.cacheFor("veolms-editor-build-one");
    const rows = await harness.metaStore.all();
    for (const row of rows) {
      await harness.metaStore.put({
        ...row,
        lastAccessedAt: 1_000_000_000 - 8 * DAY,
      });
    }

    harness.manifestFails = true;
    await harness.runtime.init();
    const cleaned = await harness.runtime.cleanup();
    assert.equal(cleaned.expired, 0);
    for (const url of harness.manifest.assets) {
      assert.ok(cache.entries.has(new URL(url, SCOPE).href));
    }
  });

  it("restores the saved build before a warm's failure cleanup can expire it", async () => {
    const caches = new FakeCacheStorage();
    const metaStore = memoryMetaStore();
    const first = createHarness({
      caches,
      metaStore,
      version: "build-one",
      now: 1_000_000_000,
    });
    await first.runtime.init();
    await first.runtime.warm();
    const savedCache = caches.cacheFor("veolms-editor-build-one");
    const savedUrls = first.manifest.assets.map(
      (url) => new URL(url, SCOPE).href,
    );
    for (const row of await metaStore.all()) {
      await metaStore.put({
        ...row,
        lastAccessedAt: 1_000_000_000 - 8 * DAY,
      });
    }

    const restarted = createEditorCache({
      caches,
      metaStore,
      fetchImpl: async (input) => {
        const url = typeof input === "string" ? input : input.url;
        if (url === MANIFEST) {
          return new Response(
            JSON.stringify({
              version: "build-two",
              assets: ["/assets/two.js"],
            }),
            { status: 200 },
          );
        }
        throw new Error("offline");
      },
      now: () => 1_000_000_000,
      scopeUrl: SCOPE,
      manifestUrl: MANIFEST,
    });
    const result = await restarted.warm();
    assert.ok(result.rejected > 0);
    for (const url of savedUrls) {
      assert.ok(savedCache.entries.has(url));
    }
    const rows = await metaStore.all();
    for (const url of savedUrls) {
      assert.ok(rows.some((row) => row.url === url));
    }
  });

  it("protects a replacement build while an independent cleanup runs during promotion", async () => {
    const caches = new FakeCacheStorage();
    const metaStore = memoryMetaStore();
    const now = 1_000_000_000;
    const first = createHarness({ caches, metaStore, version: "one", now });
    await first.runtime.init();
    await first.runtime.warm();

    const originalPut = metaStore.put.bind(metaStore);
    let markWaiting;
    const waiting = new Promise((resolve) => {
      markWaiting = resolve;
    });
    let releaseManifest;
    const manifestGate = new Promise((resolve) => {
      releaseManifest = resolve;
    });
    let held = false;
    metaStore.put = async (entry) => {
      if (!held && entry.key === "manifest") {
        held = true;
        markWaiting();
        await manifestGate;
      }
      return originalPut(entry);
    };

    const runtime = createEditorCache({
      caches,
      metaStore,
      fetchImpl: async (input) => {
        const url = typeof input === "string" ? input : input.url;
        if (url === MANIFEST) {
          return new Response(
            JSON.stringify({
              version: "two",
              assets: ["/assets/two.js"],
            }),
            { status: 200 },
          );
        }
        if (url === `${SCOPE}assets/two.js`) {
          return responseFor(url, "// two");
        }
        throw new Error("offline");
      },
      now: () => now,
      scopeUrl: SCOPE,
      manifestUrl: MANIFEST,
    });
    const warming = runtime.warm();
    await waiting;

    const twoUrl = `${SCOPE}assets/two.js`;
    const rows = await metaStore.all();
    const twoRow = rows.find((row) => row.url === twoUrl);
    assert.ok(twoRow);
    await originalPut({ ...twoRow, lastAccessedAt: now - 8 * DAY });

    const cleaned = await runtime.cleanup();
    assert.equal(cleaned.expired, 0);
    assert.ok(caches.cacheFor("veolms-editor-two").entries.has(twoUrl));

    releaseManifest();
    const result = await warming;
    assert.equal(result.rejected, 0);
    assert.equal(result.cached, 1);
  });

  it("keeps an asset accessed after cleanup selected it", async () => {
    const caches = new FakeCacheStorage();
    const metaStore = memoryMetaStore();
    const now = 1_000_000_000;
    const runtime = createHarness({
      caches,
      metaStore,
      now,
      assets: ["/assets/a.js", "/assets/b.js"],
    });
    await runtime.runtime.init();
    await runtime.runtime.warm();
    const urls = runtime.manifest.assets.map((url) => new URL(url, SCOPE).href);
    for (const row of await metaStore.all()) {
      await metaStore.put({ ...row, lastAccessedAt: now - 8 * DAY });
    }

    const originalGet = metaStore.get.bind(metaStore);
    let held = false;
    let firstUrl = null;
    let markReached;
    const reached = new Promise((resolve) => {
      markReached = resolve;
    });
    let releaseFirst;
    const gate = new Promise((resolve) => {
      releaseFirst = resolve;
    });
    metaStore.get = async (key) => {
      if (!held && typeof key === "string" && key.includes("|https://")) {
        held = true;
        firstUrl = key.slice(key.indexOf("|") + 1);
        markReached();
        await gate;
      }
      return originalGet(key);
    };

    const cleaning = runtime.runtime.cleanup();
    await reached;
    const otherUrl = urls.find((url) => url !== firstUrl);
    assert.ok(otherUrl);
    const event = fetchEvent(new URL(otherUrl).pathname);
    assert.equal(runtime.runtime.handleFetch(event), true);
    await settle(event);
    assert.equal((await event.response).status, 200);

    releaseFirst();
    const result = await cleaning;
    assert.equal(result.expired, 1);
    assert.ok(caches.cacheFor("veolms-editor-build-one").entries.has(otherUrl));
  });

  it("rechecks access after the cache has opened before expiring an entry", async () => {
    const caches = new FakeCacheStorage();
    const metaStore = memoryMetaStore();
    const now = 1_000_000_000;
    const runtime = createHarness({
      caches,
      metaStore,
      now,
      assets: ["/assets/a.js", "/assets/b.js"],
    });
    await runtime.runtime.init();
    await runtime.runtime.warm();
    const cache = caches.cacheFor("veolms-editor-build-one");
    const expiredUrl = new URL("/assets/a.js", SCOPE).href;
    const rows = await metaStore.all();
    const expiredRow = rows.find((row) => row.url === expiredUrl);
    assert.ok(expiredRow);
    await metaStore.put({
      ...expiredRow,
      lastAccessedAt: now - 8 * DAY,
    });

    const originalOpen = caches.open.bind(caches);
    let holdOpen = true;
    let markBlocked;
    const blocked = new Promise((resolve) => {
      markBlocked = resolve;
    });
    let releaseOpen;
    const openGate = new Promise((resolve) => {
      releaseOpen = resolve;
    });
    caches.open = async (name) => {
      if (holdOpen) {
        holdOpen = false;
        markBlocked();
        await openGate;
      }
      return originalOpen(name);
    };

    const cleaning = runtime.runtime.cleanup();
    await blocked;

    // The entry was selected as expired before cleanup opened its cache.
    // Using the asset now must still keep it cached.
    const event = fetchEvent("/assets/a.js");
    assert.equal(runtime.runtime.handleFetch(event), true);
    await settle(event);
    assert.equal((await event.response).status, 200);

    releaseOpen();
    const result = await cleaning;
    assert.equal(result.expired, 0);
    assert.ok(cache.entries.has(expiredUrl));
    const left = await metaStore.all();
    const kept = left.find((entry) => entry.url === expiredUrl);
    assert.ok(kept);
    assert.equal(kept.lastAccessedAt, now);
  });

  it("restores the last warmed manifest on a restarted offline worker", async () => {
    const caches = new FakeCacheStorage();
    const metaStore = memoryMetaStore();
    const first = createHarness({ caches, metaStore, version: "one" });
    await first.runtime.init();
    await first.runtime.warm();

    const requested = [];
    const restarted = createEditorCache({
      caches,
      metaStore,
      fetchImpl: async (input) => {
        const url = typeof input === "string" ? input : input.url;
        requested.push(url);
        throw new Error("offline");
      },
      now: () => 1_000_000_000,
      scopeUrl: SCOPE,
      manifestUrl: MANIFEST,
    });
    const restored = await restarted.init();
    assert.equal(restored.version, "one");
    assert.equal(
      restarted.matches(new Request(`${SCOPE}assets/editor.js`)),
      true,
    );
    const event = fetchEvent("/assets/editor.js");
    restarted.handleFetch(event);
    await settle(event);
    assert.equal((await event.response).status, 200);
    assert.deepEqual(requested, [MANIFEST]);
  });

  it("keeps the restored build when the live manifest body stalls", async () => {
    const caches = new FakeCacheStorage();
    const metaStore = memoryMetaStore();
    const first = createHarness({ caches, metaStore, version: "one" });
    await first.runtime.init();
    await first.runtime.warm();

    const stalled = createEditorCache({
      caches,
      metaStore,
      fetchImpl: async (input) => {
        const url = typeof input === "string" ? input : input.url;
        if (url === MANIFEST) {
          return new Response(
            new ReadableStream({
              start() {},
            }),
            { status: 200 },
          );
        }
        throw new Error("offline");
      },
      manifestTimeoutMs: 20,
      scopeUrl: SCOPE,
      manifestUrl: MANIFEST,
    });
    const started = Date.now();
    const restored = await stalled.init();
    assert.equal(restored.version, "one");
    assert.ok(Date.now() - started < 1_000, "init returned at the deadline");
    assert.equal(
      stalled.matches(new Request(`${SCOPE}assets/editor.js`)),
      true,
    );
  });

  it("leaves shell chunks to the importing worker on restart", async () => {
    const caches = new FakeCacheStorage();
    const metaStore = memoryMetaStore();
    const first = createHarness({ caches, metaStore, version: "one" });
    await first.runtime.init();
    await first.runtime.warm();

    const shellCache = await caches.open("cloud-shell");
    const shellUrl = `${SCOPE}assets/shell.js`;
    await shellCache.put(shellUrl, responseFor(shellUrl, "shell chunk"));

    const restarted = createEditorCache({
      caches,
      metaStore,
      fetchImpl: async () => {
        throw new Error("offline");
      },
      now: () => 1_000_000_000,
      scopeUrl: SCOPE,
      manifestUrl: MANIFEST,
      bootstrapManifest: {
        version: "one",
        assets: ["/assets/editor.js"],
        shell: ["/assets/shell.js"],
      },
    });
    const starting = restarted.init();
    const shellEvent = fetchEvent("/assets/shell.js");
    assert.equal(restarted.handleFetch(shellEvent), false);
    assert.equal(shellEvent.response, undefined);
    assert.ok(shellCache.entries.has(shellUrl));
    await starting;
  });

  it("waits for a saved asset before init without a bootstrap manifest", async () => {
    const caches = new FakeCacheStorage();
    const metaStore = memoryMetaStore();
    const first = createHarness({ caches, metaStore, version: "one" });
    await first.runtime.init();
    await first.runtime.warm();

    const restarted = createEditorCache({
      caches,
      metaStore,
      fetchImpl: async () => {
        throw new Error("offline");
      },
      now: () => 1_000_000_000,
      scopeUrl: SCOPE,
      manifestUrl: MANIFEST,
    });
    const starting = restarted.init();
    const event = fetchEvent("/assets/editor.js");
    assert.equal(restarted.handleFetch(event), true);
    await settle(event);
    assert.equal((await event.response).status, 200);
    await starting;
  });

  it("keeps a page response readable when a later warm deadline expires", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const caches = new FakeCacheStorage();
    const metaStore = memoryMetaStore();
    const cache = await caches.open("veolms-editor-one");
    let matchCalls = 0;
    let markWarmJoined;
    const warmJoined = new Promise((resolve) => {
      markWarmJoined = resolve;
    });
    const originalMatch = cache.match.bind(cache);
    cache.match = async (input) => {
      const result = await originalMatch(input);
      matchCalls += 1;
      if (matchCalls === 2) markWarmJoined();
      return result;
    };
    let aborts = 0;
    let assetFetches = 0;
    let streamController;
    const runtime = createEditorCache({
      caches,
      metaStore,
      assetTimeoutMs: 80,
      fetchImpl: async (input, init) => {
        const url = typeof input === "string" ? input : input.url;
        if (url === MANIFEST) {
          return new Response(
            JSON.stringify({
              version: "one",
              assets: ["/assets/editor.js"],
            }),
            { status: 200 },
          );
        }
        assetFetches += 1;
        const stream = new ReadableStream({
          start(controller) {
            streamController = controller;
            controller.enqueue(new TextEncoder().encode("// editor "));
          },
        });
        init?.signal?.addEventListener(
          "abort",
          () => {
            aborts += 1;
            streamController.error(new Error("aborted"));
          },
          { once: true },
        );
        return new Response(stream, {
          status: 200,
          headers: { "content-type": "text/javascript" },
        });
      },
      now: () => 1_000_000_000,
      scopeUrl: SCOPE,
      manifestUrl: MANIFEST,
    });
    await runtime.init();

    const page = fetchEvent("/assets/editor.js");
    assert.equal(runtime.handleFetch(page), true);
    const pageResponse = await page.response;
    // Start a warm that joins the still-streaming download before either
    // deadline advances, then expire both deadlines.
    const warming = runtime.warm();
    await warmJoined;
    await new Promise((resolve) => setImmediate(resolve));
    t.mock.timers.tick(80);
    const result = await warming;

    assert.equal(assetFetches, 1, "the page and warm shared one download");
    assert.equal(result.rejected, 1);
    assert.equal(aborts, 0, "the page still owns its response body");
    streamController.enqueue(new TextEncoder().encode("body"));
    streamController.close();
    assert.equal(await pageResponse.text(), "// editor body");
    await Promise.all(page.waits);
  });

  it("keeps a page response readable when the cache write times out", async () => {
    const caches = new FakeCacheStorage();
    const metaStore = memoryMetaStore();
    const runtime = createEditorCache({
      caches,
      metaStore,
      assetTimeoutMs: 20,
      fetchImpl: async (input) => {
        const url = typeof input === "string" ? input : input.url;
        if (url === MANIFEST) {
          return new Response(
            JSON.stringify({
              version: "one",
              assets: ["/assets/editor.js"],
            }),
            { status: 200 },
          );
        }
        return responseFor(url, "// editor body");
      },
      now: () => 1_000_000_000,
      scopeUrl: SCOPE,
      manifestUrl: MANIFEST,
    });
    await runtime.init();
    const cache = await caches.open("veolms-editor-one");
    // A cache write that never settles must not hold or abort the page body.
    cache.put = () => new Promise(() => {});

    const event = fetchEvent("/assets/editor.js");
    assert.equal(runtime.handleFetch(event), true);
    const response = await event.response;
    assert.equal(response.status, 200);
    assert.equal(await response.text(), "// editor body");
    await Promise.all(event.waits);
  });

  it("retains a timed-out asset until its cache write settles", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const caches = new FakeCacheStorage();
    const metaStore = memoryMetaStore();
    const now = 1_000_000_000;
    const cacheName = "veolms-editor-one";
    const assetUrl = `${SCOPE}assets/editor.js`;
    const runtime = createEditorCache({
      caches,
      metaStore,
      assetTimeoutMs: 20,
      fetchImpl: async (input) => {
        const url = typeof input === "string" ? input : input.url;
        if (url === MANIFEST) {
          return new Response(
            JSON.stringify({
              version: "one",
              assets: ["/assets/editor.js"],
            }),
            { status: 200 },
          );
        }
        return responseFor(url, "// editor body");
      },
      now: () => now,
      scopeUrl: SCOPE,
      manifestUrl: MANIFEST,
    });
    await runtime.init();
    const cache = await caches.open(cacheName);
    // An expired row for an absent asset: the page request is about to write
    // it again.
    await metaStore.put({
      key: `${cacheName}|${assetUrl}`,
      url: assetUrl,
      cache: cacheName,
      cachedAt: now - 8 * DAY,
      lastAccessedAt: now - 8 * DAY,
      version: "one",
    });

    const originalCachePut = cache.put.bind(cache);
    let markVisibleStarted;
    const visibleStarted = new Promise((resolve) => {
      markVisibleStarted = resolve;
    });
    let releaseVisible;
    const visibleGate = new Promise((resolve) => {
      releaseVisible = resolve;
    });
    let held = false;
    cache.put = async (input, response) => {
      await originalCachePut(input, response);
      if (!held && cache.key(input) === assetUrl) {
        held = true;
        markVisibleStarted();
        await visibleGate;
      }
    };

    const originalMetaPut = metaStore.put.bind(metaStore);
    let markMetaSaved;
    const metaSaved = new Promise((resolve) => {
      markMetaSaved = resolve;
    });
    metaStore.put = async (entry) => {
      const result = await originalMetaPut(entry);
      if (entry.url === assetUrl) markMetaSaved();
      return result;
    };

    const event = fetchEvent("/assets/editor.js");
    assert.equal(runtime.handleFetch(event), true);
    const response = await event.response;
    assert.equal(response.status, 200);
    assert.equal(await response.text(), "// editor body");
    // The cache entry is visible, but its write and metadata are still pending.
    await visibleStarted;
    t.mock.timers.tick(20);
    await new Promise((resolve) => setImmediate(resolve));

    const cleaned = await runtime.cleanup();
    assert.equal(cache.entries.has(assetUrl), true);
    assert.equal(cleaned.expired, 0);

    releaseVisible();
    await metaSaved;
    await Promise.all(event.waits);
    const row = await metaStore.get(`${cacheName}|${assetUrl}`);
    assert.equal(row.lastAccessedAt, now);
  });

  it("serves a previous build's warmed asset before init after an update", async () => {
    const caches = new FakeCacheStorage();
    const metaStore = memoryMetaStore();
    const first = createHarness({
      caches,
      metaStore,
      version: "one",
      assets: ["/assets/editor-AAAAAAAA.js"],
    });
    await first.runtime.init();
    await first.runtime.warm();

    const restarted = createEditorCache({
      caches,
      metaStore,
      fetchImpl: async () => {
        throw new Error("offline");
      },
      now: () => 1_000_000_000,
      scopeUrl: SCOPE,
      manifestUrl: MANIFEST,
      bootstrapManifest: {
        version: "two",
        assets: ["/assets/editor-BBBBBBBB.js"],
      },
    });
    const starting = restarted.init();
    const event = fetchEvent("/assets/editor-AAAAAAAA.js");
    assert.equal(restarted.handleFetch(event), true);
    await settle(event);
    assert.equal((await event.response).status, 200);
    await starting;
  });

  it("does not let one caller abort another caller's shared download", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const caches = new FakeCacheStorage();
    const metaStore = memoryMetaStore();
    const first = createHarness({ caches, metaStore, version: "one" });
    await first.runtime.init();
    await first.runtime.warm();
    const editorUrl = `${SCOPE}assets/editor.js`;
    // Clear the cached copy so page and warm both need the network fetch.
    const cache = caches.cacheFor("veolms-editor-one");
    await cache.delete(editorUrl);

    let releaseBody;
    const bodyGate = new Promise((resolve) => {
      releaseBody = resolve;
    });
    let aborts = 0;
    let fetches = 0;
    let markStarted;
    const fetchStarted = new Promise((resolve) => {
      markStarted = resolve;
    });
    let markPageMatched;
    const pageMatched = new Promise((resolve) => {
      markPageMatched = resolve;
    });
    const originalMatch = cache.match.bind(cache);
    let waitingForPage = false;
    cache.match = async (input) => {
      const result = await originalMatch(input);
      if (waitingForPage) {
        waitingForPage = false;
        markPageMatched();
      }
      return result;
    };
    const runtime = createEditorCache({
      caches,
      metaStore,
      assetTimeoutMs: 100,
      fetchImpl: async (input, init) => {
        const url = typeof input === "string" ? input : input.url;
        if (url === MANIFEST) {
          return new Response(
            JSON.stringify({
              version: "one",
              assets: ["/assets/editor.js"],
            }),
            { status: 200 },
          );
        }
        fetches += 1;
        markStarted();
        init?.signal?.addEventListener(
          "abort",
          () => {
            aborts += 1;
          },
          { once: true },
        );
        await bodyGate;
        return responseFor(url, "// editor");
      },
      now: () => 1_000_000_000,
      scopeUrl: SCOPE,
      manifestUrl: MANIFEST,
    });
    await runtime.init();
    assert.equal(runtime.matches(new Request(editorUrl)), true);

    // The warm starts first at t=0 with a deadline at 100; the page joins at
    // t=40 with its own deadline at 140. Only the warm's deadline passes.
    const warming = runtime.warm();
    await fetchStarted;
    t.mock.timers.tick(40);
    waitingForPage = true;
    const page = fetchEvent("/assets/editor.js");
    assert.equal(runtime.handleFetch(page), true);
    await pageMatched;
    await new Promise((resolve) => setImmediate(resolve));
    t.mock.timers.tick(60);
    const warmResult = await warming;
    assert.equal(warmResult.rejected, 1);
    assert.equal(aborts, 0, "the page still owns the shared download");

    releaseBody();
    const pageResponse = await page.response;
    assert.equal(pageResponse.status, 200);
    assert.equal(await pageResponse.text(), "// editor");
    assert.equal(fetches, 1, "the warm and page shared one download");
  });

  it("serves a cached asset when a fetch arrives before startup init finishes", async () => {
    const caches = new FakeCacheStorage();
    const metaStore = memoryMetaStore();
    const first = createHarness({ caches, metaStore, version: "one" });
    await first.runtime.init();
    await first.runtime.warm();

    const restarted = createEditorCache({
      caches,
      metaStore,
      fetchImpl: async () => {
        throw new Error("offline");
      },
      now: () => 1_000_000_000,
      scopeUrl: SCOPE,
      manifestUrl: MANIFEST,
      bootstrapManifest: { version: "one", assets: ["/assets/editor.js"] },
    });
    const starting = restarted.init();
    const event = fetchEvent("/assets/editor.js");
    assert.equal(restarted.handleFetch(event), true);
    await settle(event);
    assert.equal((await event.response).status, 200);
    await starting;
  });

  it("waits only for saved route restoration while the live manifest is still loading", async () => {
    const caches = new FakeCacheStorage();
    const metaStore = memoryMetaStore();
    const first = createHarness({ caches, metaStore, version: "one" });
    await first.runtime.init();
    await first.runtime.warm();

    let markManifestStarted;
    const manifestStarted = new Promise((resolve) => {
      markManifestStarted = resolve;
    });
    let releaseManifest;
    const manifestGate = new Promise((resolve) => {
      releaseManifest = resolve;
    });
    const restarted = createEditorCache({
      caches,
      metaStore,
      fetchImpl: async (input) => {
        const url = typeof input === "string" ? input : input.url;
        if (url === MANIFEST) {
          markManifestStarted();
          await manifestGate;
          return new Response(
            JSON.stringify({
              version: "one",
              assets: ["/assets/editor.js"],
            }),
            { status: 200 },
          );
        }
        if (url === `${SCOPE}assets/shell.js`) {
          return responseFor(url, "shell chunk");
        }
        throw new Error("offline");
      },
      now: () => 1_000_000_000,
      scopeUrl: SCOPE,
      manifestUrl: MANIFEST,
      bootstrapManifest: {
        version: "one",
        assets: ["/assets/editor.js"],
        shell: ["/assets/shell.js"],
      },
    });
    const starting = restarted.init();
    // The saved route is restored and the live manifest read is in flight.
    await markManifestStarted;

    const cachedEvent = fetchEvent("/assets/editor.js");
    assert.equal(restarted.handleFetch(cachedEvent), true);
    // The cache hit must arrive while init() is still pending. The manifest
    // can only finish when it is released, so a timeout means the hit waited.
    let cachedResponse;
    let timer;
    try {
      cachedResponse = await Promise.race([
        cachedEvent.response,
        new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(new Error("cache hit waited for init()")),
            250,
          );
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
    assert.equal(cachedResponse.status, 200);
    await cachedEvent.waits;

    const shellEvent = fetchEvent("/assets/shell.js");
    assert.equal(restarted.handleFetch(shellEvent), false);
    assert.equal(shellEvent.response, undefined);

    releaseManifest();
    await starting;
    assert.equal(
      restarted.matches(new Request(`${SCOPE}assets/editor.js`)),
      true,
    );
  });

  it("retains the saved build cache when saving the new manifest fails", async () => {
    const caches = new FakeCacheStorage();
    const metaStore = memoryMetaStore();
    const first = createHarness({ caches, metaStore, version: "one" });
    await first.runtime.init();
    await first.runtime.warm();

    const originalPut = metaStore.put.bind(metaStore);
    let rejectManifest = false;
    metaStore.put = async (entry) => {
      if (rejectManifest && entry.key === "manifest") {
        throw new Error("indexeddb blocked");
      }
      return originalPut(entry);
    };
    const second = createHarness({
      caches,
      metaStore,
      version: "two",
      assets: ["/assets/editor-two.js"],
    });
    await second.runtime.init();
    rejectManifest = true;
    const result = await second.runtime.warm();
    assert.equal(result.rejected, 0);
    assert.equal((await metaStore.get("manifest")).version, "one");
    assert.ok(caches.cacheFor("veolms-editor-one"));
    assert.ok(caches.cacheFor("veolms-editor-two"));

    const cleaned = await second.runtime.cleanup();
    assert.equal(cleaned.oldCaches, 0);
    assert.ok(caches.cacheFor("veolms-editor-one"));
    assert.ok(
      (await metaStore.all()).some(
        (entry) => entry.cache === "veolms-editor-one" && entry.url,
      ),
    );
  });

  it("retains the saved build cache when the manifest write is not committed", async () => {
    const caches = new FakeCacheStorage();
    const metaStore = memoryMetaStore();
    const first = createHarness({ caches, metaStore, version: "one" });
    await first.runtime.init();
    await first.runtime.warm();

    const originalPut = metaStore.put.bind(metaStore);
    let rejectManifest = false;
    metaStore.put = async (entry) => {
      if (rejectManifest && entry.key === "manifest") return false;
      return originalPut(entry);
    };
    const second = createHarness({
      caches,
      metaStore,
      version: "two",
      assets: ["/assets/editor-two.js"],
    });
    await second.runtime.init();
    rejectManifest = true;
    const result = await second.runtime.warm();
    assert.equal(result.rejected, 0);
    assert.equal((await metaStore.get("manifest")).version, "one");
    assert.ok(caches.cacheFor("veolms-editor-one"));
    assert.ok(caches.cacheFor("veolms-editor-two"));

    const cleaned = await second.runtime.cleanup();
    assert.equal(cleaned.oldCaches, 0);
    assert.ok(caches.cacheFor("veolms-editor-one"));
    assert.ok(
      (await metaStore.all()).some(
        (entry) => entry.cache === "veolms-editor-one" && entry.url,
      ),
    );
  });

  it("keeps the saved build's expired assets when the replacement is not saved", async () => {
    const now = 10 * DAY;
    const caches = new FakeCacheStorage();
    const metaStore = memoryMetaStore();
    const first = createHarness({ caches, metaStore, version: "one", now });
    await first.runtime.init();
    await first.runtime.warm();
    const savedUrls = first.manifest.assets.map(
      (path) => new URL(path, SCOPE).href,
    );
    const cacheOne = caches.cacheFor("veolms-editor-one");

    // The saved build has not been used for more than a week.
    for (const entry of await metaStore.all()) {
      if (entry.url) {
        await metaStore.put({ ...entry, lastAccessedAt: now - 8 * DAY });
      }
    }
    // An unrelated expired row keeps normal expiry behavior testable.
    const unrelatedCacheName = "unrelated-cache";
    const unrelatedUrl = `${SCOPE}assets/unrelated.js`;
    const unrelatedCache = await caches.open(unrelatedCacheName);
    unrelatedCache.entries.set(unrelatedUrl, responseFor(unrelatedUrl));
    await metaStore.put({
      key: `${unrelatedCacheName}|${unrelatedUrl}`,
      url: unrelatedUrl,
      cache: unrelatedCacheName,
      cachedAt: now - 8 * DAY,
      lastAccessedAt: now - 8 * DAY,
      version: "other",
    });

    const originalPut = metaStore.put.bind(metaStore);
    metaStore.put = async (entry) => {
      if (entry.key === "manifest") return false;
      return originalPut(entry);
    };
    const second = createHarness({
      caches,
      metaStore,
      version: "two",
      assets: ["/assets/editor-two.js"],
      now,
    });
    await second.runtime.init();
    const result = await second.runtime.warm();

    assert.equal(result.rejected, 0);
    assert.equal((await metaStore.get("manifest")).version, "one");
    for (const url of savedUrls) {
      assert.ok(cacheOne.entries.has(url), `${url} stayed cached`);
      assert.ok(
        (await metaStore.all()).some(
          (entry) => entry.cache === "veolms-editor-one" && entry.url === url,
        ),
        `${url} kept its saved row`,
      );
    }
    assert.ok(
      caches
        .cacheFor("veolms-editor-two")
        .entries.has(`${SCOPE}assets/editor-two.js`),
      "the new build's verified asset stayed too",
    );
    assert.equal(unrelatedCache.entries.has(unrelatedUrl), false);
    assert.equal(
      (await metaStore.all()).some((entry) => entry.url === unrelatedUrl),
      false,
      "an unrelated expired entry was still removed",
    );
  });

  it("keeps the saved build's expired assets when the replacement warm fails", async () => {
    const now = 10 * DAY;
    const caches = new FakeCacheStorage();
    const metaStore = memoryMetaStore();
    const first = createHarness({ caches, metaStore, version: "one", now });
    await first.runtime.init();
    await first.runtime.warm();
    const savedUrls = first.manifest.assets.map(
      (path) => new URL(path, SCOPE).href,
    );
    const cacheOne = caches.cacheFor("veolms-editor-one");

    for (const entry of await metaStore.all()) {
      if (entry.url) {
        await metaStore.put({ ...entry, lastAccessedAt: now - 8 * DAY });
      }
    }
    const unrelatedCacheName = "unrelated-cache";
    const unrelatedUrl = `${SCOPE}assets/unrelated.js`;
    const unrelatedCache = await caches.open(unrelatedCacheName);
    unrelatedCache.entries.set(unrelatedUrl, responseFor(unrelatedUrl));
    await metaStore.put({
      key: `${unrelatedCacheName}|${unrelatedUrl}`,
      url: unrelatedUrl,
      cache: unrelatedCacheName,
      cachedAt: now - 8 * DAY,
      lastAccessedAt: now - 8 * DAY,
      version: "other",
    });

    const second = createHarness({
      caches,
      metaStore,
      version: "two",
      assets: ["/assets/editor-two.js"],
      now,
    });
    await second.runtime.init();
    second.offline = true;
    const result = await second.runtime.warm();

    assert.ok(result.rejected > 0);
    assert.equal((await metaStore.get("manifest")).version, "one");
    for (const url of savedUrls) {
      assert.ok(cacheOne.entries.has(url), `${url} stayed cached`);
      assert.ok(
        (await metaStore.all()).some(
          (entry) => entry.cache === "veolms-editor-one" && entry.url === url,
        ),
        `${url} kept its saved row`,
      );
    }
    assert.equal(
      caches
        .cacheFor("veolms-editor-two")
        .entries.has(`${SCOPE}assets/editor-two.js`),
      false,
    );
    assert.equal(unrelatedCache.entries.has(unrelatedUrl), false);
    assert.equal(
      (await metaStore.all()).some((entry) => entry.url === unrelatedUrl),
      false,
      "an unrelated expired entry was still removed",
    );
  });

  it("keeps the saved build's unverified asset when warming its own cache fails", async () => {
    const now = 10 * DAY;
    const caches = new FakeCacheStorage();
    const metaStore = memoryMetaStore();
    const first = createHarness({ caches, metaStore, version: "one", now });
    await first.runtime.init();
    await first.runtime.warm();
    const rejectedUrl = `${SCOPE}assets/editor.js`;
    const cache = caches.cacheFor("veolms-editor-one");

    for (const entry of await metaStore.all()) {
      if (entry.url === rejectedUrl) {
        await metaStore.put({ ...entry, lastAccessedAt: now - 8 * DAY });
      }
    }

    const second = createHarness({
      caches,
      metaStore,
      version: "one",
      now,
    });
    await second.runtime.init();
    // A transient cache read failure leaves the saved asset in place but
    // keeps the warm from verifying it.
    const originalMatch = cache.match.bind(cache);
    cache.match = async (input) => {
      if (cache.key(input) === rejectedUrl) {
        throw new Error("cache read failed");
      }
      return originalMatch(input);
    };
    const result = await second.runtime.warm();

    assert.equal(result.rejected, 1);
    assert.equal((await metaStore.get("manifest")).version, "one");
    assert.ok(
      cache.entries.has(rejectedUrl),
      "the saved build's unverified asset stayed cached",
    );
    assert.ok(
      (await metaStore.all()).some((entry) => entry.url === rejectedUrl),
      "the saved build's unverified asset kept its row",
    );
  });

  it("keeps the current routed build's expired asset when a warm rejects it", async () => {
    const now = 10 * DAY;
    const harness = createHarness({ version: "one", now });
    await harness.runtime.init();
    const cacheName = "veolms-editor-one";
    const cache = await harness.caches.open(cacheName);
    const rejectedUrl = `${SCOPE}assets/editor.js`;
    const urls = harness.manifest.assets.map(
      (path) => new URL(path, SCOPE).href,
    );
    for (const url of urls) {
      cache.entries.set(url, responseFor(url));
      await harness.metaStore.put({
        key: `${cacheName}|${url}`,
        url,
        cache: cacheName,
        cachedAt: now - 8 * DAY,
        lastAccessedAt: now - 8 * DAY,
        version: "one",
      });
    }
    const unrelatedCacheName = "unrelated-cache";
    const unrelatedUrl = `${SCOPE}assets/unrelated.js`;
    const unrelatedCache = await harness.caches.open(unrelatedCacheName);
    unrelatedCache.entries.set(unrelatedUrl, responseFor(unrelatedUrl));
    await harness.metaStore.put({
      key: `${unrelatedCacheName}|${unrelatedUrl}`,
      url: unrelatedUrl,
      cache: unrelatedCacheName,
      cachedAt: now - 8 * DAY,
      lastAccessedAt: now - 8 * DAY,
      version: "other",
    });

    const originalMatch = cache.match.bind(cache);
    cache.match = async (input) => {
      if (cache.key(input) === rejectedUrl) {
        throw new Error("cache read failed");
      }
      return originalMatch(input);
    };
    const result = await harness.runtime.warm();

    assert.equal(result.rejected, 1);
    assert.ok(
      cache.entries.has(rejectedUrl),
      "the routed build's unverified asset stayed cached",
    );
    assert.ok(
      (await harness.metaStore.all()).some(
        (entry) => entry.cache === cacheName && entry.url === rejectedUrl,
      ),
      "the routed build's unverified asset kept its row",
    );
    assert.equal(unrelatedCache.entries.has(unrelatedUrl), false);
    assert.equal(
      (await harness.metaStore.all()).some(
        (entry) => entry.url === unrelatedUrl,
      ),
      false,
      "an unrelated expired entry was still removed",
    );
  });

  it("keeps the saved build's expired assets when activation sees a newer build", async () => {
    const now = 10 * DAY;
    const caches = new FakeCacheStorage();
    const metaStore = memoryMetaStore();
    const first = createHarness({ caches, metaStore, version: "one", now });
    await first.runtime.init();
    await first.runtime.warm();
    const savedUrls = first.manifest.assets.map(
      (path) => new URL(path, SCOPE).href,
    );
    const cacheOne = caches.cacheFor("veolms-editor-one");

    for (const entry of await metaStore.all()) {
      if (entry.url) {
        await metaStore.put({ ...entry, lastAccessedAt: now - 8 * DAY });
      }
    }
    const unrelatedCacheName = "unrelated-cache";
    const unrelatedUrl = `${SCOPE}assets/unrelated.js`;
    const unrelatedCache = await caches.open(unrelatedCacheName);
    unrelatedCache.entries.set(unrelatedUrl, responseFor(unrelatedUrl));
    await metaStore.put({
      key: `${unrelatedCacheName}|${unrelatedUrl}`,
      url: unrelatedUrl,
      cache: unrelatedCacheName,
      cachedAt: now - 8 * DAY,
      lastAccessedAt: now - 8 * DAY,
      version: "other",
    });

    const second = createHarness({
      caches,
      metaStore,
      version: "two",
      assets: ["/assets/editor-two.js"],
      now,
    });
    await second.runtime.init();

    // Activation cleanup runs before the replacement build has warmed.
    const cleaned = await second.runtime.cleanup();
    assert.equal(cleaned.expired, 1);
    for (const url of savedUrls) {
      assert.ok(cacheOne.entries.has(url), `${url} stayed cached`);
      assert.ok(
        (await metaStore.all()).some(
          (entry) => entry.cache === "veolms-editor-one" && entry.url === url,
        ),
        `${url} kept its saved row`,
      );
    }
    assert.equal(unrelatedCache.entries.has(unrelatedUrl), false);
    assert.equal(
      (await metaStore.all()).some((entry) => entry.url === unrelatedUrl),
      false,
      "an unrelated expired entry was still removed",
    );

    // Once the replacement is warmed and saved, the old build is replaced.
    const warmed = await second.runtime.warm();
    assert.equal(warmed.rejected, 0);
    assert.equal((await metaStore.get("manifest")).version, "two");
    assert.ok(caches.cacheFor("veolms-editor-two"));
    assert.equal(caches.cacheFor("veolms-editor-one"), undefined);
  });

  it("keeps expired metadata when deleting the cached resource fails", async () => {
    let now = 10 * DAY;
    const harness = createHarness({ now });
    await harness.runtime.init();
    await harness.runtime.warm();
    const cache = harness.caches.cacheFor("veolms-editor-build-one");
    const rows = await harness.metaStore.all();
    const row = rows.find((entry) => entry.url);
    assert.ok(row);
    await harness.metaStore.put({
      ...row,
      lastAccessedAt: now - 8 * DAY,
    });
    cache.failDeletes = 1;
    now += 1;
    await harness.runtime.cleanup();
    assert.ok(cache.entries.has(row.url));
    assert.ok(
      (await harness.metaStore.all()).some((entry) => entry.url === row.url),
      "the metadata row is kept for retry",
    );

    await harness.runtime.cleanup();
    assert.equal(cache.entries.has(row.url), false);
    assert.equal(
      (await harness.metaStore.all()).some((entry) => entry.url === row.url),
      false,
    );
  });

  it("keeps old-build metadata when cache deletion rejects", async () => {
    const caches = new FakeCacheStorage();
    const metaStore = memoryMetaStore();
    const first = createHarness({ caches, metaStore, version: "one" });
    await first.runtime.init();
    await first.runtime.warm();

    const originalDelete = caches.delete.bind(caches);
    let rejectOldDelete = true;
    caches.delete = async (name) => {
      if (name === "veolms-editor-one" && rejectOldDelete) {
        rejectOldDelete = false;
        throw new Error("cache busy");
      }
      return originalDelete(name);
    };
    const second = createHarness({
      caches,
      metaStore,
      version: "two",
      assets: ["/assets/editor-two.js"],
    });
    await second.runtime.init();
    await second.runtime.warm();
    assert.ok(caches.cacheFor("veolms-editor-one"));
    assert.ok(
      (await metaStore.all()).some(
        (entry) => entry.cache === "veolms-editor-one",
      ),
    );

    await second.runtime.cleanup();
    assert.equal(caches.cacheFor("veolms-editor-one"), undefined);
    assert.equal(
      (await metaStore.all()).some(
        (entry) => entry.cache === "veolms-editor-one",
      ),
      false,
    );
  });

  it("does not prune a cache for a build whose warm starts during cleanup", async () => {
    const caches = new FakeCacheStorage();
    const metaStore = memoryMetaStore();
    let manifestVersion = "current";
    let assets = ["/assets/current.js"];
    let releaseAsset;
    const assetGate = new Promise((resolve) => {
      releaseAsset = resolve;
    });
    let markAssetStarted;
    const assetStarted = new Promise((resolve) => {
      markAssetStarted = resolve;
    });
    const runtime = createEditorCache({
      caches,
      metaStore,
      fetchImpl: async (input) => {
        const url = typeof input === "string" ? input : input.url;
        if (url === MANIFEST) {
          return new Response(
            JSON.stringify({ version: manifestVersion, assets }),
            {
              status: 200,
            },
          );
        }
        if (url === `${SCOPE}assets/next.js`) {
          markAssetStarted();
          await assetGate;
        }
        return responseFor(url);
      },
      now: () => 1_000_000_000,
      scopeUrl: SCOPE,
      manifestUrl: MANIFEST,
    });
    await runtime.init();
    await runtime.warm();
    await caches.open("veolms-editor-old-a");
    await caches.open("veolms-editor-old-b");

    const originalDelete = caches.delete.bind(caches);
    let releaseOldA;
    const oldAGate = new Promise((resolve) => {
      releaseOldA = resolve;
    });
    let markOldADelete;
    const oldADeleteStarted = new Promise((resolve) => {
      markOldADelete = resolve;
    });
    caches.delete = async (name) => {
      if (name === "veolms-editor-old-a") {
        markOldADelete();
        await oldAGate;
      }
      return originalDelete(name);
    };

    const cleaning = runtime.cleanup();
    await oldADeleteStarted;
    manifestVersion = "old-b";
    assets = ["/assets/next.js"];
    const warming = runtime.warm();
    await assetStarted;
    releaseOldA();
    const result = await cleaning;
    assert.equal(result.oldCaches, 1);
    assert.ok(caches.cacheFor("veolms-editor-old-b"));
    assert.equal(caches.cacheFor("veolms-editor-old-a"), undefined);
    releaseAsset();
    await warming;
  });

  it("does not promote a build when quota recovery would evict a warmed asset", async () => {
    const caches = new FakeCacheStorage();
    const metaStore = memoryMetaStore();
    const first = createHarness({ caches, metaStore, version: "one" });
    await first.runtime.init();
    await first.runtime.warm();

    const firstUrl = `${SCOPE}assets/first.js`;
    const secondUrl = `${SCOPE}assets/second.js`;
    let markFirstStored;
    const firstStored = new Promise((resolve) => {
      markFirstStored = resolve;
    });
    const originalPut = metaStore.put.bind(metaStore);
    metaStore.put = async (entry) => {
      const result = await originalPut(entry);
      if (entry.url === firstUrl) markFirstStored();
      return result;
    };
    const secondCache = await caches.open("veolms-editor-two");
    secondCache.failPutCounts.set(secondUrl, 1);

    const runtime = createEditorCache({
      caches,
      metaStore,
      fetchImpl: async (input) => {
        const url = typeof input === "string" ? input : input.url;
        if (url === MANIFEST) {
          return new Response(
            JSON.stringify({
              version: "two",
              assets: ["/assets/first.js", "/assets/second.js"],
            }),
            { status: 200 },
          );
        }
        if (url === secondUrl) {
          await firstStored;
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
        return responseFor(url);
      },
      now: () => 1_000_000_000,
      scopeUrl: SCOPE,
      manifestUrl: MANIFEST,
    });
    await runtime.init();
    const result = await runtime.warm();
    assert.equal(result.rejected, 1);
    assert.equal(runtime.state.version, "one");
    assert.equal((await metaStore.get("manifest")).version, "one");
    assert.ok(caches.cacheFor("veolms-editor-one"));
    assert.ok(secondCache.entries.has(firstUrl));
    assert.equal(secondCache.entries.has(secondUrl), false);
  });

  it("serializes overlapping warm runs so the newer build ends active", async () => {
    const caches = new FakeCacheStorage();
    const metaStore = memoryMetaStore();
    let manifestVersion = "one";
    let assets = ["/assets/one.js"];
    let release;
    const releaseOne = new Promise((resolve) => {
      release = resolve;
    });
    let markOneStarted;
    const oneStarted = new Promise((resolve) => {
      markOneStarted = resolve;
    });
    const runtime = createEditorCache({
      caches,
      metaStore,
      fetchImpl: async (input) => {
        const url = typeof input === "string" ? input : input.url;
        if (url === MANIFEST) {
          return new Response(
            JSON.stringify({ version: manifestVersion, assets }),
            {
              status: 200,
            },
          );
        }
        if (url === `${SCOPE}assets/one.js`) {
          markOneStarted();
          await releaseOne;
        }
        return responseFor(url);
      },
      now: () => 1_000_000_000,
      scopeUrl: SCOPE,
      manifestUrl: MANIFEST,
    });
    await runtime.init();
    const firstWarm = runtime.warm();
    await oneStarted;
    manifestVersion = "two";
    assets = ["/assets/two.js"];
    const secondWarm = runtime.warm();
    release();
    const results = await Promise.all([firstWarm, secondWarm]);
    assert.deepEqual(
      results.map((result) => result.version),
      ["one", "two"],
    );
    assert.equal(runtime.state.version, "two");
    assert.ok(caches.cacheFor("veolms-editor-two"));
    assert.equal(caches.cacheFor("veolms-editor-one"), undefined);
    assert.equal((await metaStore.get("manifest")).version, "two");
  });

  it("falls back to the network when opening the cache fails", async () => {
    const harness = createHarness();
    await harness.runtime.init();
    harness.caches.open = async () => {
      throw new Error("storage blocked");
    };
    const event = fetchEvent("/assets/editor.js");
    assert.equal(harness.runtime.handleFetch(event), true);
    await settle(event);
    assert.equal((await event.response).status, 200);
    assert.equal(harness.fetches, 1);
  });

  it("does not prune a build whose warm is still in progress", async () => {
    const caches = new FakeCacheStorage();
    const metaStore = memoryMetaStore();
    const first = createHarness({ caches, metaStore, version: "one" });
    await first.runtime.init();
    await first.runtime.warm();

    let release;
    const releaseGate = new Promise((resolve) => {
      release = resolve;
    });
    let markStarted;
    const started = new Promise((resolve) => {
      markStarted = resolve;
    });
    const second = createHarness({
      caches,
      metaStore,
      version: "two",
      assets: ["/assets/editor-two.js"],
    });
    const originalFetch = second.fetchImpl;
    const runtime = createEditorCache({
      caches,
      metaStore,
      fetchImpl: async (input, init) => {
        const url = typeof input === "string" ? input : input.url;
        if (url === `${SCOPE}assets/editor-two.js`) {
          markStarted();
          await releaseGate;
        }
        return originalFetch(input, init);
      },
      now: () => 1_000_000_000,
      scopeUrl: SCOPE,
      manifestUrl: MANIFEST,
    });
    await runtime.init();
    const warming = runtime.warm();
    await started;
    await runtime.cleanup();
    release();
    const result = await warming;
    assert.equal(result.rejected, 0);
    assert.ok(caches.cacheFor("veolms-editor-two"));
    assert.equal(caches.cacheFor("veolms-editor-one"), undefined);
    assert.deepEqual(
      (await metaStore.all())
        .filter((entry) => entry.url)
        .map((entry) => entry.cache),
      ["veolms-editor-two"],
    );
  });

  it("works with no metadata store at all", async () => {
    const harness = createHarness({ metaStore: null });
    await harness.runtime.init();
    await harness.runtime.warm();
    const event = fetchEvent("/assets/editor.js");
    harness.runtime.handleFetch(event);
    await settle(event);
    assert.equal((await event.response).status, 200);
    assert.deepEqual(await harness.runtime.cleanup(), {
      expired: 0,
      oldCaches: 0,
    });
  });

  it("serves a cached asset whose metadata row is missing", async () => {
    const harness = createHarness();
    await harness.runtime.init();
    await harness.runtime.warm();
    // A cache was written by an earlier worker, but the access log was
    // cleared (for example, by the browser's storage eviction).
    for (const entry of await harness.metaStore.all()) {
      await harness.metaStore.delete(entry.key);
    }
    assert.deepEqual(await harness.runtime.cleanup(), {
      expired: 0,
      oldCaches: 0,
    });
    const event = fetchEvent("/assets/editor.js");
    assert.equal(harness.runtime.handleFetch(event), true);
    await settle(event);
    assert.equal((await event.response).status, 200);
    assert.equal(harness.fetches, 3, "the asset did not go to the network");
    assert.ok(
      (await harness.metaStore.all()).some(
        (entry) => entry.url === `${SCOPE}assets/editor.js`,
      ),
      "the hit wrote the missing row back",
    );
  });

  it("protects every candidate manifest asset from quota eviction", async () => {
    const caches = new FakeCacheStorage();
    const metaStore = memoryMetaStore();
    const cacheName = "veolms-editor-two";
    const cache = await caches.open(cacheName);
    const aUrl = `${SCOPE}assets/a.js`;
    const bUrl = `${SCOPE}assets/b.js`;
    const oldUrl = `${SCOPE}assets/old.js`;
    const aResponse = responseFor(aUrl);
    cache.entries.set(aUrl, aResponse);
    cache.entries.set(oldUrl, responseFor(oldUrl));
    const now = 1_000_000_000;
    await metaStore.put({
      key: `${cacheName}|${aUrl}`,
      url: aUrl,
      cache: cacheName,
      cachedAt: now - 200,
      lastAccessedAt: now - 200,
      version: "two",
    });
    await metaStore.put({
      key: `${cacheName}|${oldUrl}`,
      url: oldUrl,
      cache: cacheName,
      cachedAt: now - 100,
      lastAccessedAt: now - 100,
      version: "two",
    });

    let releaseA;
    const aGate = new Promise((resolve) => {
      releaseA = resolve;
    });
    let markABlocked;
    const aBlocked = new Promise((resolve) => {
      markABlocked = resolve;
    });
    const originalMatch = cache.match.bind(cache);
    cache.match = async (input) => {
      if (cache.key(input) === aUrl) {
        markABlocked();
        await aGate;
      }
      return originalMatch(input);
    };
    const deleted = [];
    const originalDelete = cache.delete.bind(cache);
    let markVictimEvicted;
    const victimEvicted = new Promise((resolve) => {
      markVictimEvicted = resolve;
    });
    cache.delete = async (input) => {
      deleted.push(cache.key(input));
      const result = await originalDelete(input);
      markVictimEvicted();
      return result;
    };
    cache.failPutCounts.set(bUrl, 1);

    const runtime = createEditorCache({
      caches,
      metaStore,
      fetchImpl: async (input) => {
        const url = typeof input === "string" ? input : input.url;
        if (url === MANIFEST) {
          return new Response(
            JSON.stringify({
              version: "two",
              assets: ["/assets/a.js", "/assets/b.js"],
            }),
            { status: 200 },
          );
        }
        return responseFor(url);
      },
      now: () => now,
      scopeUrl: SCOPE,
      manifestUrl: MANIFEST,
    });
    await runtime.init();
    const warming = runtime.warm();
    await aBlocked;
    await victimEvicted;
    releaseA();
    const result = await warming;
    assert.equal(result.rejected, 0);
    assert.equal(result.cached, 2);
    assert.deepEqual(deleted, [oldUrl]);
    assert.equal(cache.entries.get(aUrl), aResponse);
    assert.equal(cache.entries.has(oldUrl), false);
    assert.ok(cache.entries.has(bUrl));
  });

  it("shares a running warm's protection with a page request's quota recovery", async () => {
    const caches = new FakeCacheStorage();
    const metaStore = memoryMetaStore();
    const now = 1_000_000_000;
    const cacheName = "veolms-editor-two";
    const cache = await caches.open(cacheName);
    const keptUrl = `${SCOPE}assets/kept.js`;
    const pendingUrl = `${SCOPE}assets/pending.js`;
    const pageUrl = `${SCOPE}assets/page.js`;
    const oldUrl = `${SCOPE}assets/old.js`;
    cache.entries.set(keptUrl, responseFor(keptUrl));
    cache.entries.set(oldUrl, responseFor(oldUrl));
    await metaStore.put({
      key: `${cacheName}|${keptUrl}`,
      url: keptUrl,
      cache: cacheName,
      cachedAt: now - 200,
      lastAccessedAt: now - 200,
      version: "two",
    });
    // Later than the warm's touch, so without shared protection the kept
    // manifest asset is the least recently used victim.
    await metaStore.put({
      key: `${cacheName}|${oldUrl}`,
      url: oldUrl,
      cache: cacheName,
      cachedAt: now + 100,
      lastAccessedAt: now + 100,
      version: "two",
    });

    let releasePending;
    const pendingGate = new Promise((resolve) => {
      releasePending = resolve;
    });
    let markPendingStarted;
    const pendingStarted = new Promise((resolve) => {
      markPendingStarted = resolve;
    });
    const runtime = createEditorCache({
      caches,
      metaStore,
      fetchImpl: async (input) => {
        const url = typeof input === "string" ? input : input.url;
        if (url === MANIFEST) {
          return new Response(
            JSON.stringify({
              version: "two",
              assets: ["/assets/kept.js", "/assets/pending.js"],
            }),
            { status: 200 },
          );
        }
        if (url === pendingUrl) {
          markPendingStarted();
          await pendingGate;
        }
        return responseFor(url);
      },
      now: () => now,
      scopeUrl: SCOPE,
      manifestUrl: MANIFEST,
    });
    await runtime.init();
    // A page may still ask for an editor URL the live manifest no longer
    // lists; it must not be able to evict the warm's manifest assets.
    runtime.state.paths.add("/assets/page.js");
    cache.failPutCounts.set(pageUrl, 1);
    const deleted = [];
    const originalDelete = cache.delete.bind(cache);
    cache.delete = async (input) => {
      deleted.push(cache.key(input));
      return originalDelete(input);
    };

    const warming = runtime.warm();
    await pendingStarted;
    const event = fetchEvent("/assets/page.js");
    assert.equal(runtime.handleFetch(event), true);
    await settle(event);
    const response = await event.response;
    assert.equal(response.status, 200);
    assert.equal(await response.text(), `// ${pageUrl}`);

    assert.deepEqual(deleted, [oldUrl]);
    assert.ok(cache.entries.has(keptUrl), "the warm's asset stayed cached");
    assert.equal(cache.entries.has(oldUrl), false);
    assert.ok(cache.entries.has(pageUrl));

    releasePending();
    const result = await warming;
    assert.equal(result.rejected, 0);
    assert.equal(result.cached, 2);
    assert.ok(cache.entries.has(keptUrl));
    assert.ok(cache.entries.has(pendingUrl));
  });

  it("rechecks warm protection before evicting a quota victim", async () => {
    const caches = new FakeCacheStorage();
    const metaStore = memoryMetaStore();
    const now = 1_000_000_000;
    const cacheName = "veolms-editor-two";
    const cache = await caches.open(cacheName);
    const keptUrl = `${SCOPE}assets/kept.js`;
    const oldUrl = `${SCOPE}assets/old.js`;
    const pendingUrl = `${SCOPE}assets/pending.js`;
    const pageUrl = `${SCOPE}assets/page.js`;
    cache.entries.set(keptUrl, responseFor(keptUrl));
    cache.entries.set(oldUrl, responseFor(oldUrl));
    await metaStore.put({
      key: `${cacheName}|${keptUrl}`,
      url: keptUrl,
      cache: cacheName,
      cachedAt: now,
      lastAccessedAt: now + 100,
      version: "two",
    });
    // The least recently used entry, chosen as a victim before a warm claims
    // the manifest that includes it.
    await metaStore.put({
      key: `${cacheName}|${oldUrl}`,
      url: oldUrl,
      cache: cacheName,
      cachedAt: now,
      lastAccessedAt: now,
      version: "two",
    });

    const oldKey = `${cacheName}|${oldUrl}`;
    let holdEviction = true;
    let markEvictionBlocked;
    const evictionBlocked = new Promise((resolve) => {
      markEvictionBlocked = resolve;
    });
    let releaseEviction;
    const evictionGate = new Promise((resolve) => {
      releaseEviction = resolve;
    });
    const originalGet = metaStore.get.bind(metaStore);
    metaStore.get = async (key) => {
      if (holdEviction && key === oldKey) {
        holdEviction = false;
        markEvictionBlocked();
        await evictionGate;
      }
      return originalGet(key);
    };

    // Quota-fail the page's first cache put so it has to evict a victim.
    cache.failPutCounts.set(pageUrl, 1);

    let markPendingStarted;
    const pendingStarted = new Promise((resolve) => {
      markPendingStarted = resolve;
    });
    let releasePending;
    const pendingGate = new Promise((resolve) => {
      releasePending = resolve;
    });

    const runtime = createEditorCache({
      caches,
      metaStore,
      fetchImpl: async (input) => {
        const url = typeof input === "string" ? input : input.url;
        if (url === MANIFEST) {
          return new Response(
            JSON.stringify({
              version: "two",
              assets: [
                "/assets/kept.js",
                "/assets/old.js",
                "/assets/pending.js",
              ],
            }),
            { status: 200 },
          );
        }
        if (url === pendingUrl) {
          markPendingStarted();
          await pendingGate;
        }
        return responseFor(url);
      },
      now: () => now,
      scopeUrl: SCOPE,
      manifestUrl: MANIFEST,
    });
    await runtime.init();
    // A page may still ask for a URL the manifest no longer lists.
    runtime.state.paths.add("/assets/page.js");

    const page = fetchEvent("/assets/page.js");
    assert.equal(runtime.handleFetch(page), true);
    await evictionBlocked;

    // The warm claims the whole manifest, including the victim chosen before
    // it started, and stays running while its last asset downloads.
    const warming = runtime.warm();
    await pendingStarted;

    releaseEviction();
    await settle(page);
    assert.equal((await page.response).status, 200);
    assert.equal(cache.entries.has(oldUrl), true);

    releasePending();
    const result = await warming;
    assert.equal(result.rejected, 0);
    assert.equal(cache.entries.has(oldUrl), true);
    assert.ok(
      (await metaStore.all()).some(
        (entry) => entry.cache === cacheName && entry.url === oldUrl,
      ),
      "the claimed asset kept its metadata",
    );
  });

  it("serves a page request uncached when every entry belongs to a running warm", async () => {
    const caches = new FakeCacheStorage();
    const metaStore = memoryMetaStore();
    const now = 1_000_000_000;
    const cacheName = "veolms-editor-two";
    const cache = await caches.open(cacheName);
    const keptUrl = `${SCOPE}assets/kept.js`;
    const pendingUrl = `${SCOPE}assets/pending.js`;
    const pageUrl = `${SCOPE}assets/page.js`;
    cache.entries.set(keptUrl, responseFor(keptUrl));
    await metaStore.put({
      key: `${cacheName}|${keptUrl}`,
      url: keptUrl,
      cache: cacheName,
      cachedAt: now - 200,
      lastAccessedAt: now - 200,
      version: "two",
    });

    let releasePending;
    const pendingGate = new Promise((resolve) => {
      releasePending = resolve;
    });
    let markPendingStarted;
    const pendingStarted = new Promise((resolve) => {
      markPendingStarted = resolve;
    });
    const runtime = createEditorCache({
      caches,
      metaStore,
      fetchImpl: async (input) => {
        const url = typeof input === "string" ? input : input.url;
        if (url === MANIFEST) {
          return new Response(
            JSON.stringify({
              version: "two",
              assets: ["/assets/kept.js", "/assets/pending.js"],
            }),
            { status: 200 },
          );
        }
        if (url === pendingUrl) {
          markPendingStarted();
          await pendingGate;
        }
        return responseFor(url);
      },
      now: () => now,
      scopeUrl: SCOPE,
      manifestUrl: MANIFEST,
    });
    await runtime.init();
    runtime.state.paths.add("/assets/page.js");
    cache.failPutCounts.set(pageUrl, 1);

    const warming = runtime.warm();
    await pendingStarted;
    const event = fetchEvent("/assets/page.js");
    assert.equal(runtime.handleFetch(event), true);
    await settle(event);
    const response = await event.response;
    assert.equal(response.status, 200);
    assert.equal(await response.text(), `// ${pageUrl}`);

    assert.equal(
      cache.entries.has(pageUrl),
      false,
      "nothing was evicted or written",
    );
    assert.ok(
      cache.entries.has(keptUrl),
      "the warm's only entry stayed cached",
    );
    assert.equal(
      (await metaStore.all()).some((entry) => entry.url === pageUrl),
      false,
    );

    releasePending();
    const result = await warming;
    assert.equal(result.rejected, 0);
    assert.equal(result.cached, 2);
  });

  it("does not count a missing verified asset as cached", async () => {
    const harness = createHarness({ assets: ["/assets/editor.js"] });
    await harness.runtime.init();
    const cache = await harness.caches.open("veolms-editor-build-one");
    let matches = 0;
    const originalMatch = cache.match.bind(cache);
    cache.match = async (input) => {
      matches += 1;
      if (matches === 2) return null;
      return originalMatch(input);
    };
    const result = await harness.runtime.warm();
    assert.equal(result.rejected, 1);
    assert.equal(result.cached, 0);
    assert.equal(await harness.metaStore.get("manifest"), undefined);
  });

  it("keeps verified assets when cleanup expires rows after a saved warm", async () => {
    let now = 10 * DAY;
    const caches = new FakeCacheStorage();
    const metaStore = memoryMetaStore();
    const assetUrl = `${SCOPE}assets/editor.js`;
    const unrelatedCache = "unrelated-cache";
    const unrelated = await caches.open(unrelatedCache);
    unrelated.entries.set(assetUrl, responseFor(assetUrl));
    await metaStore.put({
      key: `${unrelatedCache}|${assetUrl}`,
      url: assetUrl,
      cache: unrelatedCache,
      cachedAt: now - 8 * DAY,
      lastAccessedAt: now - 8 * DAY,
      version: "other",
    });
    const originalPut = metaStore.put.bind(metaStore);
    metaStore.put = async (entry) => {
      const result = await originalPut(entry);
      // Expire the asset row just before the post-warm cleanup runs.
      if (entry.key === "manifest") now += 8 * DAY;
      return result;
    };
    const runtime = createEditorCache({
      caches,
      metaStore,
      fetchImpl: async (input) => {
        const url = typeof input === "string" ? input : input.url;
        if (url === MANIFEST) {
          return new Response(
            JSON.stringify({
              version: "one",
              assets: ["/assets/editor.js"],
            }),
            { status: 200 },
          );
        }
        return responseFor(url);
      },
      now: () => now,
      scopeUrl: SCOPE,
      manifestUrl: MANIFEST,
    });
    await runtime.init();
    const result = await runtime.warm();
    assert.equal(result.rejected, 0);
    const cache = caches.cacheFor("veolms-editor-one");
    assert.ok(cache.entries.has(assetUrl));
    const rows = await metaStore.all();
    assert.ok(
      rows.some(
        (entry) =>
          entry.cache === "veolms-editor-one" && entry.url === assetUrl,
      ),
      "the verified asset's metadata was not expired",
    );
    assert.equal(unrelated.entries.has(assetUrl), false);
    assert.equal(
      rows.some((entry) => entry.key === `${unrelatedCache}|${assetUrl}`),
      false,
      "the same URL in another cache is still eligible for expiry",
    );
  });

  it("keeps verified assets when expiry runs after an unsaved warm", async () => {
    let now = 10 * DAY;
    const caches = new FakeCacheStorage();
    const metaStore = memoryMetaStore();
    const assetUrl = `${SCOPE}assets/editor.js`;
    const unrelatedCache = "unrelated-cache";
    const unrelated = await caches.open(unrelatedCache);
    unrelated.entries.set(assetUrl, responseFor(assetUrl));
    await metaStore.put({
      key: `${unrelatedCache}|${assetUrl}`,
      url: assetUrl,
      cache: unrelatedCache,
      cachedAt: now - 8 * DAY,
      lastAccessedAt: now - 8 * DAY,
      version: "other",
    });
    const originalPut = metaStore.put.bind(metaStore);
    metaStore.put = async (entry) => {
      if (entry.key === "manifest") {
        now += 8 * DAY;
        return false;
      }
      return originalPut(entry);
    };
    const runtime = createEditorCache({
      caches,
      metaStore,
      fetchImpl: async (input) => {
        const url = typeof input === "string" ? input : input.url;
        if (url === MANIFEST) {
          return new Response(
            JSON.stringify({
              version: "one",
              assets: ["/assets/editor.js"],
            }),
            { status: 200 },
          );
        }
        return responseFor(url);
      },
      now: () => now,
      scopeUrl: SCOPE,
      manifestUrl: MANIFEST,
    });
    await runtime.init();
    const result = await runtime.warm();
    assert.equal(result.rejected, 0);
    assert.equal(await metaStore.get("manifest"), undefined);
    const cache = caches.cacheFor("veolms-editor-one");
    assert.ok(cache.entries.has(assetUrl));
    const rows = await metaStore.all();
    assert.ok(
      rows.some(
        (entry) =>
          entry.cache === "veolms-editor-one" && entry.url === assetUrl,
      ),
      "the verified asset's metadata was not expired",
    );
    assert.equal(unrelated.entries.has(assetUrl), false);
    assert.equal(
      rows.some((entry) => entry.key === `${unrelatedCache}|${assetUrl}`),
      false,
      "the same URL in another cache is still eligible for expiry",
    );
  });

  it("makes room once after a quota failure and still serves the asset", async () => {
    const harness = createHarness();
    await harness.runtime.init();
    await harness.runtime.warm();
    const cache = harness.caches.cacheFor("veolms-editor-build-one");
    cache.entries.delete(`${SCOPE}assets/editor.js`);
    for (const entry of await harness.metaStore.all()) {
      if (entry.url === `${SCOPE}assets/editor.js`) {
        await harness.metaStore.delete(entry.key);
      }
    }
    cache.failPuts = 1;
    const event = fetchEvent("/assets/editor.js");
    harness.runtime.handleFetch(event);
    await settle(event);
    const pageResponse = await event.response;
    assert.equal(pageResponse.status, 200);
    assert.equal(await pageResponse.text(), `// ${SCOPE}assets/editor.js`);
    const cached = cache.entries.get(`${SCOPE}assets/editor.js`);
    assert.ok(cached, "the quota retry populated the cache");
    assert.equal(cached.status, 200);
    assert.equal(await cached.text(), `// ${SCOPE}assets/editor.js`);
  });

  it("keeps the live response readable when an optional cache write fails", async () => {
    const harness = createHarness();
    await harness.runtime.init();
    const cache = await harness.caches.open("veolms-editor-build-one");
    cache.put = async (_input, response) => {
      await response.arrayBuffer();
      throw new Error("cache storage unavailable");
    };
    const event = fetchEvent("/assets/editor.js");
    harness.runtime.handleFetch(event);
    await settle(event);
    const pageResponse = await event.response;
    assert.equal(pageResponse.status, 200);
    assert.equal(await pageResponse.text(), `// ${SCOPE}assets/editor.js`);
    assert.equal(cache.entries.has(`${SCOPE}assets/editor.js`), false);
  });

  it("keeps loading when storage stays full", async () => {
    const harness = createHarness();
    await harness.runtime.init();
    await harness.runtime.warm();
    const cache = harness.caches.cacheFor("veolms-editor-build-one");
    cache.entries.clear();
    cache.failPuts = 100;
    const event = fetchEvent("/assets/editor.js");
    harness.runtime.handleFetch(event);
    await settle(event);
    assert.equal((await event.response).status, 200);
    const warm = await harness.runtime.warm();
    assert.ok(warm.rejected > 0);
    assert.equal(warm.version, "build-one");
  });

  it("serves nothing cached when the manifest is missing (dev)", async () => {
    const missing = createEditorCache({
      caches: new FakeCacheStorage(),
      metaStore: memoryMetaStore(),
      fetchImpl: async () => new Response("not found", { status: 404 }),
      now: () => 0,
      scopeUrl: SCOPE,
      manifestUrl: MANIFEST,
    });
    assert.equal(await missing.init(), null);
    assert.deepEqual(await missing.warm(), {
      cached: 0,
      rejected: 0,
      version: null,
    });
    assert.equal(
      missing.matches(new Request(`${SCOPE}assets/editor.js`)),
      false,
    );
  });

  it("rejects a malformed manifest path without changing the saved build", async () => {
    const caches = new FakeCacheStorage();
    const metaStore = memoryMetaStore();
    const first = createHarness({ caches, metaStore, version: "build-one" });
    await first.runtime.init();
    await first.runtime.warm();
    const savedVersion = first.runtime.state.version;
    assert.equal(savedVersion, "build-one");

    const runtime = createEditorCache({
      caches,
      metaStore,
      fetchImpl: async (input) => {
        const url = typeof input === "string" ? input : input.url;
        if (url === MANIFEST) {
          return new Response(
            JSON.stringify({
              version: "broken",
              // A path with a bad character passes the plain string checks but
              // cannot be made into a URL; the warm must refuse it.
              assets: ["/assets/editor.js", "//["],
            }),
            { status: 200 },
          );
        }
        return responseFor(url);
      },
      now: () => 1_000_000_000,
      scopeUrl: SCOPE,
      manifestUrl: MANIFEST,
    });
    await runtime.init();
    const result = await runtime.warm();
    assert.equal(result.rejected, 0);
    assert.equal(result.cached, 0);
    assert.equal(runtime.state.version, "build-one");
    assert.equal(
      runtime.state.cacheName,
      "veolms-editor-build-one",
      "the saved build stayed routed",
    );
  });

  it("continues quota recovery when the chosen victim becomes protected", async () => {
    const caches = new FakeCacheStorage();
    const metaStore = memoryMetaStore();
    const now = 1_000_000_000;
    const cacheName = "veolms-editor-two";
    const cache = await caches.open(cacheName);
    const aUrl = `${SCOPE}assets/a.js`;
    const bUrl = `${SCOPE}assets/b.js`;
    const pendingUrl = `${SCOPE}assets/pending.js`;
    const pageUrl = `${SCOPE}assets/page.js`;
    cache.entries.set(aUrl, responseFor(aUrl));
    cache.entries.set(bUrl, responseFor(bUrl));
    const aKey = `${cacheName}|${aUrl}`;
    await metaStore.put({
      key: aKey,
      url: aUrl,
      cache: cacheName,
      cachedAt: now - 200,
      lastAccessedAt: now - 200,
      version: "two",
    });
    await metaStore.put({
      key: `${cacheName}|${bUrl}`,
      url: bUrl,
      cache: cacheName,
      cachedAt: now - 100,
      lastAccessedAt: now - 100,
      version: "two",
    });

    let markGetBlocked;
    const getBlocked = new Promise((resolve) => {
      markGetBlocked = resolve;
    });
    let releaseGet;
    const getGate = new Promise((resolve) => {
      releaseGet = resolve;
    });
    let holdGet = true;
    const originalGet = metaStore.get.bind(metaStore);
    metaStore.get = async (key) => {
      if (holdGet && key === aKey) {
        holdGet = false;
        markGetBlocked();
        await getGate;
      }
      return originalGet(key);
    };

    let markPendingStarted;
    const pendingStarted = new Promise((resolve) => {
      markPendingStarted = resolve;
    });
    let releasePending;
    const pendingGate = new Promise((resolve) => {
      releasePending = resolve;
    });
    const runtime = createEditorCache({
      caches,
      metaStore,
      now: () => now,
      scopeUrl: SCOPE,
      manifestUrl: MANIFEST,
      fetchImpl: async (input) => {
        const url = typeof input === "string" ? input : input.url;
        if (url === MANIFEST) {
          return new Response(
            JSON.stringify({
              version: "two",
              assets: ["/assets/a.js", "/assets/pending.js"],
            }),
            { status: 200 },
          );
        }
        if (url === pendingUrl) {
          markPendingStarted();
          await pendingGate;
        }
        return responseFor(url);
      },
    });
    await runtime.init();
    runtime.state.paths.add("/assets/page.js");
    cache.failPutCounts.set(pageUrl, 1);

    const event = fetchEvent("/assets/page.js");
    assert.equal(runtime.handleFetch(event), true);
    await getBlocked;
    // A warm claims the selected victim before quota eviction runs.
    const warming = runtime.warm();
    await pendingStarted;
    releaseGet();
    await settle(event);
    const response = await event.response;
    assert.equal(response.status, 200);
    assert.equal(await response.text(), `// ${pageUrl}`);

    assert.ok(cache.entries.has(aUrl), "the protected victim stayed cached");
    assert.equal(cache.entries.has(bUrl), false, "the next victim made room");
    assert.ok(
      cache.entries.has(pageUrl),
      "the page asset was cached after eviction",
    );

    releasePending();
    const result = await warming;
    assert.equal(result.rejected, 0);
    assert.equal(result.cached, 2);
  });

  it("reranks quota victims when an access time advances while eviction waits", async () => {
    const caches = new FakeCacheStorage();
    const metaStore = memoryMetaStore();
    const now = 1_000_000_000;
    const cacheName = "veolms-editor-two";
    const cache = await caches.open(cacheName);
    const aUrl = `${SCOPE}assets/a.js`;
    const bUrl = `${SCOPE}assets/b.js`;
    const pageUrl = `${SCOPE}assets/page.js`;
    cache.entries.set(aUrl, responseFor(aUrl));
    cache.entries.set(bUrl, responseFor(bUrl));
    const aKey = `${cacheName}|${aUrl}`;
    const bKey = `${cacheName}|${bUrl}`;
    await metaStore.put({
      key: aKey,
      url: aUrl,
      cache: cacheName,
      cachedAt: now - 200,
      lastAccessedAt: now - 200,
      version: "two",
    });
    await metaStore.put({
      key: bKey,
      url: bUrl,
      cache: cacheName,
      cachedAt: now - 100,
      lastAccessedAt: now - 100,
      version: "two",
    });

    let markGetBlocked;
    const getBlocked = new Promise((resolve) => {
      markGetBlocked = resolve;
    });
    let releaseGet;
    const getGate = new Promise((resolve) => {
      releaseGet = resolve;
    });
    let holdGet = true;
    const originalGet = metaStore.get.bind(metaStore);
    metaStore.get = async (key) => {
      if (holdGet && key === aKey) {
        holdGet = false;
        markGetBlocked();
        await getGate;
      }
      return originalGet(key);
    };
    const runtime = createEditorCache({
      caches,
      metaStore,
      now: () => now,
      scopeUrl: SCOPE,
      manifestUrl: MANIFEST,
      fetchImpl: async (input) => {
        const url = typeof input === "string" ? input : input.url;
        if (url === MANIFEST) {
          return new Response(
            JSON.stringify({
              version: "two",
              assets: ["/assets/a.js", "/assets/b.js"],
            }),
            { status: 200 },
          );
        }
        return responseFor(url);
      },
    });
    await runtime.init();
    runtime.state.paths.add("/assets/page.js");
    cache.failPutCounts.set(pageUrl, 1);

    const event = fetchEvent("/assets/page.js");
    assert.equal(runtime.handleFetch(event), true);
    await getBlocked;
    // A becomes newer than B while eviction waits; B is now least recently used.
    const aRow = await originalGet(aKey);
    await metaStore.put({ ...aRow, lastAccessedAt: now + 100 });
    releaseGet();
    await settle(event);
    const response = await event.response;
    assert.equal(response.status, 200);
    assert.equal(await response.text(), `// ${pageUrl}`);

    assert.ok(cache.entries.has(aUrl), "the freshly accessed asset stayed");
    assert.equal(cache.entries.has(bUrl), false, "the true LRU victim went");
    assert.ok(cache.entries.has(pageUrl));
  });

  it("recomputes saved-build protection at eviction time during cleanup", async () => {
    const caches = new FakeCacheStorage();
    const metaStore = memoryMetaStore();
    const now = 1_000_000_000;
    const aUrl = `${SCOPE}assets/a.js`;
    const bUrl = `${SCOPE}assets/b.js`;
    let liveVersion = "one";
    let markPendingStarted;
    const pendingStarted = new Promise((resolve) => {
      markPendingStarted = resolve;
    });
    let releasePending;
    const pendingGate = new Promise((resolve) => {
      releasePending = resolve;
    });
    const runtime = createEditorCache({
      caches,
      metaStore,
      now: () => now,
      scopeUrl: SCOPE,
      manifestUrl: MANIFEST,
      fetchImpl: async (input) => {
        const url = typeof input === "string" ? input : input.url;
        if (url === MANIFEST) {
          return new Response(
            JSON.stringify({
              version: liveVersion,
              assets: [liveVersion === "one" ? "/assets/a.js" : "/assets/b.js"],
            }),
            { status: 200 },
          );
        }
        if (url === bUrl) {
          markPendingStarted();
          await pendingGate;
        }
        return responseFor(url);
      },
    });
    await runtime.init();
    await runtime.warm();
    const aKey = `veolms-editor-one|${aUrl}`;
    const aRow = await metaStore.get(aKey);
    await metaStore.put({ ...aRow, lastAccessedAt: now - 8 * DAY });

    let holdOpen = true;
    let markOpenBlocked;
    const openBlocked = new Promise((resolve) => {
      markOpenBlocked = resolve;
    });
    let releaseOpen;
    const openGate = new Promise((resolve) => {
      releaseOpen = resolve;
    });
    const originalOpen = caches.open.bind(caches);
    caches.open = async (name) => {
      if (holdOpen && name === "veolms-editor-one") {
        holdOpen = false;
        markOpenBlocked();
        await openGate;
      }
      return originalOpen(name);
    };

    const cleaning = runtime.cleanup();
    await openBlocked;
    // A newer live build appears, leaving build one as the offline fallback.
    liveVersion = "two";
    const warming = runtime.warm();
    await pendingStarted;
    releaseOpen();
    const cleaned = await cleaning;
    assert.equal(cleaned.expired, 0);
    assert.ok(
      caches.cacheFor("veolms-editor-one").entries.has(aUrl),
      "the offline fallback chunk survived cleanup",
    );

    releasePending();
    const result = await warming;
    assert.equal(result.rejected, 0);
    assert.equal(result.cached, 1);
  });

  it("preserves a valid chunk replaced after an HTML cache hit", async () => {
    const caches = new FakeCacheStorage();
    const metaStore = memoryMetaStore();
    const now = 1_000_000_000;
    const assetUrl = `${SCOPE}assets/editor.js`;
    const runtime = createEditorCache({
      caches,
      metaStore,
      now: () => now,
      scopeUrl: SCOPE,
      manifestUrl: MANIFEST,
      fetchImpl: async (input) => {
        const url = typeof input === "string" ? input : input.url;
        if (url === MANIFEST) {
          return new Response(
            JSON.stringify({
              version: "one",
              assets: ["/assets/editor.js"],
            }),
            { status: 200 },
          );
        }
        return new Response("<!doctype html><title>fallback</title>", {
          status: 200,
          headers: { "content-type": "text/html; charset=utf-8" },
        });
      },
    });
    await runtime.init();
    const cache = await caches.open("veolms-editor-one");
    let matchCount = 0;
    let markRepairCheck;
    const repairCheck = new Promise((resolve) => {
      markRepairCheck = resolve;
    });
    let releaseRepairCheck;
    const repairGate = new Promise((resolve) => {
      releaseRepairCheck = resolve;
    });
    const originalMatch = cache.match.bind(cache);
    cache.match = async (input) => {
      if (cache.key(input) === assetUrl) {
        matchCount += 1;
        if (matchCount === 1) {
          return new Response("<!doctype html><title>fallback</title>", {
            status: 200,
            headers: { "content-type": "text/html; charset=utf-8" },
          });
        }
        if (matchCount === 2) {
          markRepairCheck();
          await repairGate;
        }
      }
      return originalMatch(input);
    };
    const deleted = [];
    const originalDelete = cache.delete.bind(cache);
    cache.delete = async (input) => {
      deleted.push(cache.key(input));
      return originalDelete(input);
    };

    const event = fetchEvent("/assets/editor.js");
    assert.equal(runtime.handleFetch(event), true);
    await repairCheck;
    const replacement = new Response(null, {
      status: 200,
      headers: { "content-type": "text/javascript" },
    });
    cache.entries.set(assetUrl, replacement);
    releaseRepairCheck();
    await settle(event);
    assert.equal((await event.response).status, 200);
    assert.equal(cache.entries.get(assetUrl), replacement);
    assert.equal(deleted.includes(assetUrl), false);
  });

  it("serves a cache hit while another hit's metadata write is stalled", async () => {
    const harness = createHarness({ assets: ["/assets/a.js"], version: "one" });
    await harness.runtime.init();
    await harness.runtime.warm();
    const assetUrl = `${SCOPE}assets/a.js`;
    const metaStore = harness.metaStore;
    const originalPut = metaStore.put.bind(metaStore);
    let markPutStarted;
    const putStarted = new Promise((resolve) => {
      markPutStarted = resolve;
    });
    let releasePut;
    const putGate = new Promise((resolve) => {
      releasePut = resolve;
    });
    let stalled = false;
    metaStore.put = async (entry) => {
      if (entry.key.endsWith(`|${assetUrl}`) && !stalled) {
        stalled = true;
        markPutStarted();
        await putGate;
      }
      return originalPut(entry);
    };

    const first = fetchEvent("/assets/a.js");
    assert.equal(harness.runtime.handleFetch(first), true);
    const firstResponse = await first.response;
    assert.equal(firstResponse.status, 200);
    await putStarted;

    const second = fetchEvent("/assets/a.js");
    assert.equal(harness.runtime.handleFetch(second), true);
    let secondResponse;
    let timer;
    try {
      secondResponse = await Promise.race([
        second.response,
        new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(new Error("cache hit waited for metadata")),
            250,
          );
        }),
      ]);
    } finally {
      clearTimeout(timer);
      releasePut();
    }
    assert.equal(secondResponse.status, 200);
    await Promise.all([...first.waits, ...second.waits]);
  });

  it("keeps matching-timestamp markers until their own write completes", async () => {
    const now = 1_000_000_000;
    const harness = createHarness({
      assets: ["/assets/a.js"],
      version: "one",
      now,
    });
    await harness.runtime.init();
    await harness.runtime.warm();
    const assetUrl = `${SCOPE}assets/a.js`;
    const metaStore = harness.metaStore;
    const cache = harness.caches.cacheFor("veolms-editor-one");
    const aKey = `veolms-editor-one|${assetUrl}`;
    const originalPut = metaStore.put.bind(metaStore);
    const originalRow = await metaStore.get(aKey);
    await originalPut({ ...originalRow, lastAccessedAt: now - 8 * DAY });

    let putCount = 0;
    let markFirstStarted;
    const firstStarted = new Promise((resolve) => {
      markFirstStarted = resolve;
    });
    let releaseFirst;
    const firstGate = new Promise((resolve) => {
      releaseFirst = resolve;
    });
    let markSecondStarted;
    const secondStarted = new Promise((resolve) => {
      markSecondStarted = resolve;
    });
    let releaseSecond;
    const secondGate = new Promise((resolve) => {
      releaseSecond = resolve;
    });
    metaStore.put = async (entry) => {
      if (entry.key === aKey) {
        putCount += 1;
        if (putCount === 1) {
          markFirstStarted();
          await firstGate;
          // The write completes successfully without changing the stale row.
          return;
        }
        if (putCount === 2) {
          markSecondStarted();
          await secondGate;
        }
      }
      return originalPut(entry);
    };

    const first = fetchEvent("/assets/a.js");
    assert.equal(harness.runtime.handleFetch(first), true);
    assert.equal((await first.response).status, 200);
    await firstStarted;

    const second = fetchEvent("/assets/a.js");
    assert.equal(harness.runtime.handleFetch(second), true);
    assert.equal((await second.response).status, 200);
    releaseFirst();
    await secondStarted;
    await new Promise((resolve) => setImmediate(resolve));

    const cleaned = await harness.runtime.cleanup();
    assert.equal(cleaned.expired, 0);
    assert.ok(
      cache.entries.has(assetUrl),
      "the second access marker survived the first write",
    );

    releaseSecond();
    await Promise.all([...first.waits, ...second.waits]);
    const row = await metaStore.get(aKey);
    assert.equal(row.lastAccessedAt, now);
    assert.ok(cache.entries.has(assetUrl));
  });

  it("starts the network fetch without waiting for HTML repair", async () => {
    const caches = new FakeCacheStorage();
    const metaStore = memoryMetaStore();
    const now = 1_000_000_000;
    const assetUrl = `${SCOPE}assets/editor.js`;
    const cache = await caches.open("veolms-editor-one");
    let fetches = 0;
    let markPutStarted;
    const putStarted = new Promise((resolve) => {
      markPutStarted = resolve;
    });
    let releasePut;
    const putGate = new Promise((resolve) => {
      releasePut = resolve;
    });
    const originalPut = cache.put.bind(cache);
    let held = false;
    cache.put = async (input, response) => {
      if (!held && cache.key(input) === assetUrl) {
        held = true;
        markPutStarted();
        await putGate;
      }
      return originalPut(input, response);
    };
    const runtime = createEditorCache({
      caches,
      metaStore,
      assetTimeoutMs: 1000,
      fetchImpl: async (input) => {
        const url = typeof input === "string" ? input : input.url;
        if (url === MANIFEST) {
          return new Response(
            JSON.stringify({
              version: "one",
              assets: ["/assets/editor.js"],
            }),
            { status: 200 },
          );
        }
        fetches += 1;
        return responseFor(url, `// fetch ${fetches}`);
      },
      now: () => now,
      scopeUrl: SCOPE,
      manifestUrl: MANIFEST,
    });
    await runtime.init();

    const first = fetchEvent("/assets/editor.js");
    assert.equal(runtime.handleFetch(first), true);
    const firstResponse = await first.response;
    assert.equal(await firstResponse.text(), "// fetch 1");
    await putStarted;
    // The stalled store holds the write lock. A page then finds an HTML
    // fallback for the same URL, whose repair must wait for that lock.
    cache.entries.set(
      assetUrl,
      new Response("<!doctype html><title>fallback</title>", {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
      }),
    );

    const second = fetchEvent("/assets/editor.js");
    assert.equal(runtime.handleFetch(second), true);
    let secondResponse;
    let timer;
    try {
      secondResponse = await Promise.race([
        second.response,
        new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(new Error("HTML repair delayed the network fetch")),
            250,
          );
        }),
      ]);
    } finally {
      clearTimeout(timer);
      releasePut();
    }
    assert.equal(secondResponse.status, 200);
    // The first request's shared download is still in flight, so this is the
    // same body, but the response must arrive without waiting for repair.
    assert.equal(await secondResponse.text(), "// fetch 1");
    assert.equal(fetches, 1);
    await Promise.all([...first.waits, ...second.waits]);
  });

  it("bounds a warm hit's metadata bookkeeping wait", async () => {
    const caches = new FakeCacheStorage();
    const metaStore = memoryMetaStore();
    const now = 1_000_000_000;
    const cacheName = "veolms-editor-one";
    const assetUrl = `${SCOPE}assets/editor.js`;
    const cache = await caches.open(cacheName);
    cache.entries.set(assetUrl, responseFor(assetUrl));
    await metaStore.put({
      key: `${cacheName}|${assetUrl}`,
      url: assetUrl,
      cache: cacheName,
      cachedAt: now,
      lastAccessedAt: now,
      version: "one",
    });

    const originalPut = metaStore.put.bind(metaStore);
    let markPutStarted;
    const putStarted = new Promise((resolve) => {
      markPutStarted = resolve;
    });
    let releasePut;
    const putGate = new Promise((resolve) => {
      releasePut = resolve;
    });
    let stalled = false;
    metaStore.put = async (entry) => {
      if (!stalled && entry.key === `${cacheName}|${assetUrl}`) {
        stalled = true;
        markPutStarted();
        await putGate;
      }
      return originalPut(entry);
    };
    const runtime = createEditorCache({
      caches,
      metaStore,
      assetTimeoutMs: 20,
      fetchImpl: async (input) => {
        const url = typeof input === "string" ? input : input.url;
        if (url === MANIFEST) {
          return new Response(
            JSON.stringify({
              version: "one",
              assets: ["/assets/editor.js"],
            }),
            { status: 200 },
          );
        }
        return responseFor(url);
      },
      now: () => now,
      scopeUrl: SCOPE,
      manifestUrl: MANIFEST,
    });
    await runtime.init();
    const warming = runtime.warm();
    await putStarted;
    const result = await warming;
    assert.equal(result.cached, 1);
    assert.equal(result.rejected, 0);

    releasePut();
    await new Promise((resolve) => setImmediate(resolve));
  });
});
