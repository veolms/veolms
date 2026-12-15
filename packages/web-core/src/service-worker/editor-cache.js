/*
 * The editor's asset cache, loaded by the site's service worker (public/sw.js)
 * with `importScripts("/sw-editor-cache.js")`.
 *
 * It is a classic script, not a module: a service worker registered without
 * `type: "module"` can only import scripts. It therefore exports nothing and
 * installs one namespaced object, `self.VeoEditorCache`, which public/sw.js
 * and cloud's offline worker (which does `importScripts("/sw.js")`) share
 * without clashing with their own top-level names.
 *
 * The same file is imported by the package's tests (Node) to exercise the
 * decisions — expiry, eviction order, quota fallback, version switching —
 * without a browser. Cache Storage, IndexedDB and fetch are passed in, so a
 * test uses small fakes while the worker passes the real globals.
 *
 * What it does:
 * - Reads `/editor-assets.json`, a list written by the build
 *   (vite.config.ts, editorCachePlugin) of the editor's hashed chunks, its
 *   workers, its CSS and the icon font that CSS references.
 * - Keeps them in one cache per build (`veolms-editor-<build>`), served
 *   cache-first so a warm editor opens without touching the network.
 * - Records each resource's URL, cache, lastAccessedAt, cachedAt and version
 *   in IndexedDB. A resource untouched for seven days is evicted on an
 *   opportunistic cleanup. Shell assets never enter this cache.
 * - Never caches API or auth responses: only the manifest's own asset URLs
 *   are served from or written to the cache.
 */
(function (global) {
  "use strict";

  const CACHE_PREFIX = "veolms-editor-";
  const META_DB = "veolms-editor-cache";
  const META_STORE = "resources";
  const META_DB_VERSION = 1;
  const EVICTION_MS = 7 * 24 * 60 * 60 * 1000;
  const MAX_PARALLEL_FETCHES = 4;
  const MANIFEST_FILE = "editor-assets.json";
  const MANIFEST_META_KEY = "manifest";

  /** Session/last-access bookkeeping is per service worker lifetime. */
  function cacheNameFor(version) {
    return `${CACHE_PREFIX}${String(version || "unknown")
      .replace(/[^a-zA-Z0-9._-]/gu, "-")
      .slice(0, 64)}`;
  }

  function metaKey(cache, url) {
    return `${cache}|${url}`;
  }

  function isExpired(entry, now) {
    const at = entry && entry.lastAccessedAt;
    if (typeof at !== "number" || !Number.isFinite(at)) return false;
    return now - at >= EVICTION_MS;
  }

  /**
   * The resources a cleanup may drop: unused for seven days and not part of
   * an operation in progress.
   */
  function expiredEntries(entries, now, activeUrls) {
    const active = activeUrls || new Set();
    return entries.filter(
      (entry) =>
        entry &&
        entry.url &&
        entry.cache &&
        !active.has(entry.url) &&
        isExpired(entry, now),
    );
  }

  /** Least recently used first, for making room after a quota failure. */
  function quotaVictims(entries, activeUrls, count) {
    const active = activeUrls || new Set();
    return entries
      .filter((entry) => entry && entry.url && !active.has(entry.url))
      .sort(
        (left, right) =>
          (left.lastAccessedAt || left.cachedAt || 0) -
          (right.lastAccessedAt || right.cachedAt || 0),
      )
      .slice(0, Math.max(1, count));
  }

  function isQuotaError(error) {
    return Boolean(
      error &&
      (error.name === "QuotaExceededError" ||
        error.code === 22 ||
        /quota/iu.test(String(error.message || ""))),
    );
  }

  function manifestUrlFrom(scopeUrl) {
    return new URL(MANIFEST_FILE, scopeUrl).href;
  }

  function manifestPaths(value) {
    if (!Array.isArray(value)) return [];
    return value.filter(
      (asset) =>
        typeof asset === "string" &&
        asset.startsWith("/") &&
        !asset.includes("/v1/"),
    );
  }

  /**
   * The runtime. Every browser dependency is a parameter so the tests can
   * replace it:
   * - `caches`: CacheStorage (`open`, `delete`, `keys`)
   * - `metaStore`: `all()`, `put(entry)`, `delete(key)`, `deleteCache(name)`
   *   or null when IndexedDB is unavailable
   * - `fetchImpl(url, init)`
   * - `now()` (milliseconds)
   * - `scopeUrl`: the worker's scope (`self.registration.scope`)
   */
  function createEditorCache(options) {
    const caches = options.caches;
    const metaStore = options.metaStore || null;
    const fetchImpl = options.fetchImpl;
    const now = options.now || Date.now;
    const scopeUrl = options.scopeUrl;
    const log = options.log || (() => {});
    const manifestUrl = options.manifestUrl || manifestUrlFrom(scopeUrl);
    const scopeOrigin = new URL(scopeUrl).origin;

    const state = {
      assets: new Set(),
      paths: new Set(),
      version: null,
      cacheName: null,
      warmed: false,
    };
    /** URLs being fetched or written right now; never evicted. */
    const activeUrls = new Set();
    /** Build caches whose warm is running; cleanup must not prune them. */
    const warmingCaches = new Set();
    /** One fetch per URL even when warm and a page request overlap. */
    const inFlight = new Map();
    let manifestRequest = null;
    let initRequest = null;
    let initialized = false;
    let warmQueue = Promise.resolve();

    function resetAssets(version, paths) {
      state.version = version;
      state.cacheName = cacheNameFor(version);
      state.assets = new Set();
      state.paths = new Set();
      for (const path of paths) {
        try {
          state.assets.add(new URL(path, scopeUrl).href);
        } catch {
          // A malformed manifest entry must not break the rest.
        }
        state.paths.add(path);
      }
    }

    function applyManifest(manifest, warmed) {
      resetAssets(manifest.version, manifest.paths);
      state.warmed = warmed;
    }

    async function readSavedManifest() {
      if (!metaStore) return null;
      try {
        const saved = await metaStore.get(MANIFEST_META_KEY);
        if (!saved || typeof saved.version !== "string" || !saved.version) {
          return null;
        }
        const paths = manifestPaths(saved.paths);
        if (paths.length === 0) return null;
        return { version: saved.version, paths };
      } catch {
        return null;
      }
    }

    async function saveManifest(manifest) {
      if (!metaStore) return;
      try {
        await metaStore.put({
          key: MANIFEST_META_KEY,
          version: manifest.version,
          paths: [...manifest.paths],
        });
      } catch {
        // Losing the saved manifest only means a restart needs the network.
      }
    }

    async function fetchManifest() {
      if (manifestRequest) return manifestRequest;
      manifestRequest = (async () => {
        try {
          const response = await fetchImpl(manifestUrl, {
            cache: "no-store",
            credentials: "same-origin",
          });
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          const body = await response.json();
          const paths = manifestPaths(body && body.assets);
          if (paths.length === 0) throw new Error("no editor assets listed");
          const version =
            typeof body.version === "string" && body.version
              ? body.version
              : "unknown";
          return { version, paths };
        } catch (error) {
          log("editor cache: manifest unavailable", error);
          return null;
        } finally {
          manifestRequest = null;
        }
      })();
      return manifestRequest;
    }

    async function loadManifest() {
      // The last fully warmed build is restored first, so a restarted
      // offline worker can still route and serve its cached assets.
      if (!state.version) {
        const saved = await readSavedManifest();
        if (saved) applyManifest(saved, true);
      }
      const manifest = await fetchManifest();
      if (!manifest) {
        return state.version
          ? { version: state.version, paths: [...state.paths] }
          : null;
      }
      if (!state.version) {
        // Nothing has been warmed on this device yet. Adopt the manifest so
        // the editor's first load can populate the cache as it goes; only a
        // completed warm makes it the durable active build.
        applyManifest(manifest, false);
      } else if (manifest.version === state.version) {
        resetAssets(state.version, manifest.paths);
      }
      return manifest;
    }

    function init() {
      if (initRequest) return initRequest;
      initRequest = loadManifest().finally(() => {
        initRequest = null;
        initialized = true;
      });
      return initRequest;
    }

    async function remember(entry) {
      if (!metaStore) return;
      try {
        await metaStore.put(entry);
      } catch {
        // Access bookkeeping must never fail a request.
      }
    }

    async function touch(url, cacheName) {
      const at = now();
      let existing;
      if (metaStore) {
        try {
          existing = await metaStore.get(metaKey(cacheName, url));
        } catch {
          existing = undefined;
        }
      }
      await remember({
        key: metaKey(cacheName, url),
        url,
        cache: cacheName,
        cachedAt: existing ? existing.cachedAt || at : at,
        lastAccessedAt: at,
        version: state.version,
      });
    }

    async function evict(entries) {
      for (const entry of entries) {
        try {
          const cache = await caches.open(entry.cache);
          await cache.delete(entry.url);
        } catch {
          // A cache that vanished with its version is already gone.
        }
        if (metaStore) {
          try {
            await metaStore.delete(
              entry.key || metaKey(entry.cache, entry.url),
            );
          } catch {
            // A stale metadata row is harmless; it is retried next cleanup.
          }
        }
      }
    }

    async function evictExpired() {
      if (!metaStore) return 0;
      let entries;
      try {
        entries = await metaStore.all();
      } catch {
        return 0;
      }
      const expired = expiredEntries(entries, now(), activeUrls);
      if (expired.length === 0) return 0;
      await evict(expired);
      return expired.length;
    }

    async function makeRoom(cache, cacheName, url) {
      if (!metaStore) return false;
      let entries;
      try {
        entries = await metaStore.all();
      } catch {
        return false;
      }
      const mine = entries.filter((entry) => entry.cache === cacheName);
      // Give up some of the cache, not all of it, so the editor still opens.
      const victims = quotaVictims(
        mine,
        new Set([...activeUrls, url]),
        Math.max(1, Math.floor(mine.length / 4)),
      );
      await evict(victims);
      return victims.length > 0;
    }

    async function store(cache, cacheName, url, response) {
      try {
        await cache.put(url, response);
      } catch (error) {
        if (!isQuotaError(error)) {
          log("editor cache: could not store", url, error);
          return false;
        }
        // Storage is full: drop the least recently used quarter and retry
        // once. The failed response is still the page's to use.
        const madeRoom = await makeRoom(cache, cacheName, url);
        if (!madeRoom) {
          log("editor cache: storage full, keeping response uncached", url);
          return false;
        }
        try {
          await cache.put(url, response);
        } catch (retryError) {
          log("editor cache: still over quota", url, retryError);
          return false;
        }
      }
      await remember({
        key: metaKey(cacheName, url),
        url,
        cache: cacheName,
        cachedAt: now(),
        lastAccessedAt: now(),
        version: state.version,
      });
      return true;
    }

    function fetchAsset(url) {
      let pending = inFlight.get(url);
      if (!pending) {
        pending = (async () => {
          activeUrls.add(url);
          try {
            return await fetchImpl(url, { credentials: "same-origin" });
          } finally {
            activeUrls.delete(url);
            inFlight.delete(url);
          }
        })();
        inFlight.set(url, pending);
      }
      // A Response body can be read once; each caller gets its own branch so
      // a warm-up and a page request can share one network answer.
      return pending.then((response) => response.clone());
    }

    async function warmOne(cache, cacheName, url) {
      const hit = await cache.match(url);
      if (hit) {
        await touch(url, cacheName);
        return true;
      }
      const response = await fetchAsset(url);
      if (!response.ok || response.type === "opaque") return false;
      activeUrls.add(url);
      try {
        return await store(cache, cacheName, url, response);
      } finally {
        activeUrls.delete(url);
      }
    }

    /**
     * Pre-cache the whole manifest, at most four downloads at a time. Warm
     * runs are serialized so overlapping builds cannot race to prune each
     * other's still-incomplete cache.
     */
    async function warmOnce() {
      // Re-read the manifest on every warm: a deploy may have replaced the
      // hashed files while this worker kept running. A failed read keeps the
      // build that is already cached.
      const manifest = await fetchManifest();
      if (!manifest) {
        return { cached: 0, rejected: 0, version: null };
      }
      const cacheName = cacheNameFor(manifest.version);
      let cache;
      try {
        cache = await caches.open(cacheName);
      } catch (error) {
        log("editor cache: could not open cache", cacheName, error);
        return {
          cached: 0,
          rejected: manifest.paths.length,
          version: manifest.version,
        };
      }
      // The new build's resources are all cached before its manifest becomes
      // active and before any previous build is dropped, so a failed warm
      // (offline, quota) leaves the previous build routed and usable.
      warmingCaches.add(cacheName);
      const queue = manifest.paths.map((path) => new URL(path, scopeUrl).href);
      let cached = 0;
      let rejected = 0;
      try {
        const workers = Array.from(
          { length: Math.min(MAX_PARALLEL_FETCHES, queue.length) },
          async () => {
            while (queue.length) {
              const url = queue.shift();
              try {
                if (await warmOne(cache, cacheName, url)) cached += 1;
                else rejected += 1;
              } catch (error) {
                rejected += 1;
                log("editor cache: warm failed", url, error);
              }
            }
          },
        );
        await Promise.all(workers);
      } finally {
        warmingCaches.delete(cacheName);
      }
      if (rejected === 0) {
        applyManifest(manifest, true);
        await saveManifest(manifest);
        await cleanup();
      } else {
        await evictExpired();
      }
      return { cached, rejected, version: manifest.version };
    }

    function warm() {
      const run = warmQueue.then(warmOnce, warmOnce);
      warmQueue = run.then(
        () => undefined,
        () => undefined,
      );
      return run;
    }

    async function pruneOldCaches(cacheName) {
      let names;
      try {
        names = await caches.keys();
      } catch {
        return 0;
      }
      let removed = 0;
      for (const name of names) {
        if (
          !name.startsWith(CACHE_PREFIX) ||
          name === cacheName ||
          warmingCaches.has(name)
        ) {
          continue;
        }
        try {
          await caches.delete(name);
          removed += 1;
        } catch {
          // Another tab may be deleting the same old build.
        }
        if (metaStore) {
          try {
            await metaStore.deleteCache(name);
          } catch {
            // Orphaned rows point at a cache that no longer exists.
          }
        }
      }
      return removed;
    }

    /**
     * Opportunistic maintenance: expired entries first, and obsolete builds
     * only once the current one has something cached (so an offline or
     * quota-limited warm never throws away the only working copy).
     */
    async function cleanup() {
      const expired = await evictExpired();
      if (!state.cacheName) return { expired, oldCaches: 0 };
      const oldCaches = state.warmed
        ? await pruneOldCaches(state.cacheName)
        : 0;
      return { expired, oldCaches };
    }

    function matches(request) {
      if (!request || request.method !== "GET") return false;
      if (request.mode === "navigate") return false;
      let url;
      try {
        url = new URL(request.url);
      } catch {
        return false;
      }
      if (url.origin !== scopeOrigin) return false;
      return state.paths.has(`${url.pathname}${url.search}`);
    }

    async function respond(event) {
      const request = event.request;
      const cacheName = state.cacheName;
      if (!cacheName) return fetchImpl(request);
      let cache;
      try {
        cache = await caches.open(cacheName);
      } catch (error) {
        log("editor cache: could not open cache", cacheName, error);
        return fetchImpl(request);
      }
      let hit;
      try {
        hit = await cache.match(request);
      } catch {
        hit = null;
      }
      if (hit) {
        event.waitUntil(touch(request.url, cacheName));
        return hit;
      }
      const response = await fetchAsset(request.url);
      if (response && response.ok && response.type !== "opaque") {
        const cloned = response.clone();
        event.waitUntil(store(cache, cacheName, request.url, cloned));
      }
      return response;
    }

    /** A same-origin GET that can wait for startup manifest restoration. */
    function couldBeEditorAsset(request) {
      if (!request || request.method !== "GET") return false;
      if (request.mode === "navigate") return false;
      let url;
      try {
        url = new URL(request.url);
      } catch {
        return false;
      }
      if (url.origin !== scopeOrigin) return false;
      return !url.pathname.startsWith("/v1/");
    }

    /**
     * On worker startup a fetch event can arrive while the saved manifest is
     * still being restored from IndexedDB. Wait for that read before deciding,
     * so a restarted offline worker can still serve the cached editor.
     */
    async function respondWhenReady(event) {
      await init();
      if (!matches(event.request)) return fetchImpl(event.request);
      return respond(event);
    }

    /**
     * The service worker's fetch entry. Returns true when this request was
     * answered here; callers use it to avoid a second `respondWith`.
     */
    function handleFetch(event) {
      if (initialized) {
        if (!matches(event.request)) return false;
        event.respondWith(respond(event));
        return true;
      }
      if (!couldBeEditorAsset(event.request)) return false;
      event.respondWith(respondWhenReady(event));
      return true;
    }

    return {
      state,
      init,
      warm,
      cleanup,
      handleFetch,
      matches,
      touchExpired: evictExpired,
    };
  }

  /**
   * IndexedDB access rows. Every operation opens its own transaction and
   * resolves to undefined when IndexedDB is unavailable or blocked, so the
   * cache keeps working with no metadata (it just cannot expire entries).
   */
  function createIndexedDbMetaStore(indexedDB) {
    if (!indexedDB) return null;
    let databasePromise = null;

    function open() {
      if (databasePromise) return databasePromise;
      databasePromise = new Promise((resolve) => {
        let request;
        try {
          request = indexedDB.open(META_DB, META_DB_VERSION);
        } catch {
          resolve(null);
          return;
        }
        request.onupgradeneeded = () => {
          const database = request.result;
          if (!database.objectStoreNames.contains(META_STORE)) {
            const store = database.createObjectStore(META_STORE, {
              keyPath: "key",
            });
            store.createIndex("cache", "cache", { unique: false });
          }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => resolve(null);
        request.onblocked = () => resolve(null);
      });
      return databasePromise;
    }

    async function run(mode, action) {
      const database = await open();
      if (!database) return undefined;
      return new Promise((resolve) => {
        let transaction;
        try {
          transaction = database.transaction(META_STORE, mode);
        } catch {
          resolve(undefined);
          return;
        }
        const store = transaction.objectStore(META_STORE);
        let request;
        try {
          request = action(store);
        } catch {
          resolve(undefined);
          return;
        }
        let result;
        // Use a listener rather than replacing `onsuccess`: callers such as
        // deleteCache set their own `onsuccess` cursor handler on the request.
        request.addEventListener("success", () => {
          result = request.result;
        });
        transaction.oncomplete = () => resolve(result);
        transaction.onerror = () => resolve(undefined);
        transaction.onabort = () => resolve(undefined);
      });
    }

    return {
      all: async () => (await run("readonly", (store) => store.getAll())) || [],
      get: async (key) => run("readonly", (store) => store.get(key)),
      put: async (entry) => {
        await run("readwrite", (store) => store.put(entry));
      },
      delete: async (key) => {
        await run("readwrite", (store) => store.delete(key));
      },
      deleteCache: async (cache) => {
        await run("readwrite", (store) => {
          const cursorRequest = store.openCursor();
          cursorRequest.onsuccess = () => {
            const cursor = cursorRequest.result;
            if (!cursor) return;
            if (cursor.value && cursor.value.cache === cache) cursor.delete();
            cursor.continue();
          };
          return cursorRequest;
        });
      },
    };
  }

  global.VeoEditorCache = {
    CACHE_PREFIX,
    META_DB,
    META_STORE,
    EVICTION_MS,
    MANIFEST_FILE,
    MANIFEST_META_KEY,
    cacheNameFor,
    isExpired,
    expiredEntries,
    quotaVictims,
    isQuotaError,
    createEditorCache,
    createIndexedDbMetaStore,
  };
})(globalThis);
