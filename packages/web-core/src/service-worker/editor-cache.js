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
 *   are served from or written to the cache. Warming therefore guarantees
 *   static asset reuse only, not offline settings or other authenticated data.
 */
(function (global) {
  "use strict";

  const CACHE_PREFIX = "veolms-editor-";
  const META_DB = "veolms-editor-cache";
  const META_STORE = "resources";
  const META_DB_VERSION = 1;
  const EVICTION_MS = 7 * 24 * 60 * 60 * 1000;
  const MAX_PARALLEL_FETCHES = 4;
  const MANIFEST_TIMEOUT_MS = 10_000;
  const ASSET_TIMEOUT_MS = 30_000;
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

  /** A scope protects one cache's URLs from expiry, never another's. */
  function isInProtectedScope(entry, protectedScope) {
    return Boolean(
      protectedScope &&
      protectedScope.urls &&
      entry.cache === protectedScope.cacheName &&
      protectedScope.urls.has(entry.url),
    );
  }

  /**
   * The resources a cleanup may drop: unused for seven days and not part of
   * an operation in progress. One or several cache scopes may be protected.
   */
  function expiredEntries(entries, now, activeUrls, protectedScope) {
    const active = activeUrls || new Set();
    const scopes = Array.isArray(protectedScope)
      ? protectedScope.filter(Boolean)
      : protectedScope
        ? [protectedScope]
        : [];
    return entries.filter((entry) => {
      if (!entry || !entry.url || !entry.cache) return false;
      if (active.has(entry.url)) return false;
      if (scopes.some((scope) => isInProtectedScope(entry, scope))) {
        return false;
      }
      return isExpired(entry, now);
    });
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

  /**
   * A path must be absolute, keep out of the API, and survive `new URL`.
   * One malformed entry makes the whole manifest unusable: a warm that
   * skipped it would advertise an asset the build does not contain.
   */
  function manifestPaths(value) {
    if (!Array.isArray(value)) return null;
    const paths = value.filter(
      (asset) =>
        typeof asset === "string" &&
        asset.startsWith("/") &&
        !asset.includes("/v1/"),
    );
    if (paths.length !== value.length) return null;
    for (const path of paths) {
      try {
        new URL(path, "https://veolms.test/");
      } catch {
        return null;
      }
    }
    return paths;
  }

  function isHtmlResponse(response) {
    if (!response || !response.headers) return false;
    let type;
    try {
      type = response.headers.get("content-type");
    } catch {
      return false;
    }
    return (
      typeof type === "string" &&
      /^\s*(?:text\/html|application\/xhtml\+xml)\b/iu.test(type)
    );
  }

  function isCacheableAsset(response) {
    return Boolean(
      response &&
      response.ok &&
      response.type !== "opaque" &&
      !isHtmlResponse(response),
    );
  }

  function withDeadline(promise, timeoutMs, onTimeout) {
    let timer = null;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => {
        try {
          if (onTimeout) onTimeout();
        } catch {
          // A failed abort must still reject the deadline.
        }
        reject(new Error("asset request timed out"));
      }, timeoutMs);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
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
   * - `manifestTimeoutMs`: deadline for reading the live manifest body
   * - `assetTimeoutMs`: deadline for downloading and storing an asset
   * - `bootstrapManifest`: this build's editor manifest and shell assets
   *   injected into the worker script, so startup can route its editor assets
   *   synchronously and leave the shell to the importing worker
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
    const manifestTimeoutMs =
      typeof options.manifestTimeoutMs === "number" &&
      options.manifestTimeoutMs > 0
        ? options.manifestTimeoutMs
        : MANIFEST_TIMEOUT_MS;
    const assetTimeoutMs =
      typeof options.assetTimeoutMs === "number" && options.assetTimeoutMs > 0
        ? options.assetTimeoutMs
        : ASSET_TIMEOUT_MS;
    const assetsPathPrefix = new URL("assets/", scopeUrl).pathname;
    // The injected build manifest is trusted; malformed entries there simply
    // fall out of the bootstrap lists instead of rejecting the whole worker.
    const bootstrapAssets =
      manifestPaths(options.bootstrapManifest?.assets) || [];
    const bootstrapShellAssets =
      manifestPaths(options.bootstrapManifest?.shell) || [];
    const hashedPrefixes = (assets) => {
      const prefixes = new Set();
      for (const asset of assets) {
        const match = /^(.*?)-[A-Za-z0-9_-]{8}\.[^./]+$/u.exec(asset);
        if (match) prefixes.add(`${match[1]}-`);
      }
      return prefixes;
    };
    const bootstrapPaths = new Set(bootstrapAssets);
    const bootstrapPrefixes = hashedPrefixes(bootstrapAssets);
    const bootstrapShellPaths = new Set(bootstrapShellAssets);
    const bootstrapShellPrefixes = hashedPrefixes(bootstrapShellAssets);

    const state = {
      assets: new Set(),
      paths: new Set(),
      version: null,
      cacheName: null,
      warmed: false,
      /** Cache named by the manifest last confirmed saved in IndexedDB. */
      savedCacheName: null,
      /** Version of the manifest last confirmed saved in IndexedDB. */
      savedVersion: null,
      /** Asset URLs of that saved manifest, the restart fallback. */
      savedUrls: new Set(),
      /** Version named by the most recently fetched live manifest. */
      liveVersion: null,
      /** Whether old builds may be pruned for the current active manifest. */
      canPruneOldCaches: false,
    };
    /** URLs being fetched or written right now; never evicted. */
    const activeUrls = new Set();
    const activeUrlHolds = new Map();
    /** Cache-hit lookups and deletions for one URL run in order. */
    const lookupLocks = new Map();
    /** Cache writes and deletes for one URL run in order. */
    const writeLocks = new Map();
    /** Metadata work for one URL run in order, outside cache locks. */
    const metaLocks = new Map();
    /** Claiming and pruning a whole cache by name run in order. */
    const cacheLocks = new Map();
    /**
     * Access markers whose metadata write has not finished. While present,
     * eviction treats the asset as accessed at this time.
     */
    const recentAccess = new Map();
    /** Bumps when an access marker is published or settled, for rechecks. */
    const accessEpochs = new Map();
    let accessToken = 0;
    let accessRevision = 0;
    let protectionRevision = 0;
    /** Build caches whose warm is running; cleanup must not prune them. */
    const warmingCaches = new Set();
    /**
     * Each running warm's protected URLs, by cache name. Quota recovery in
     * any path (warm or page request) must leave them alone until the warm
     * settles. A count keeps overlapping warms from dropping each other's
     * protection when one of them finishes first.
     */
    const warmProtections = new Map();
    /** One fetch per URL even when warm and a page request overlap. */
    const inFlight = new Map();
    let manifestRequest = null;
    let initRequest = null;
    let savedRestoreRequest = null;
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

    function applyManifest(manifest, warmed, persisted = false) {
      resetAssets(manifest.version, manifest.paths);
      state.warmed = warmed;
      state.canPruneOldCaches = persisted;
      if (persisted) {
        state.savedCacheName = state.cacheName;
        state.savedVersion = manifest.version;
        // The saved build is the copy a restarted worker falls back to, so
        // its assets stay protected from expiry until a later save replaces
        // them.
        state.savedUrls = new Set(state.assets);
      }
    }

    async function readSavedManifest() {
      if (!metaStore) return null;
      try {
        const saved = await metaStore.get(MANIFEST_META_KEY);
        if (!saved || typeof saved.version !== "string" || !saved.version) {
          return null;
        }
        const paths = manifestPaths(saved.paths);
        if (paths === null || paths.length === 0) return null;
        return { version: saved.version, paths };
      } catch {
        return null;
      }
    }

    async function saveManifest(manifest) {
      if (!metaStore) return false;
      try {
        const saved = await metaStore.put({
          key: MANIFEST_META_KEY,
          version: manifest.version,
          paths: [...manifest.paths],
        });
        return saved !== false;
      } catch {
        // Losing the saved manifest only means a restart needs the network.
        return false;
      }
    }

    /** The saved build's assets, for expiry cleanup that must not lose them. */
    function savedExpiryProtection() {
      if (!state.savedCacheName || state.savedUrls.size === 0) return null;
      return { cacheName: state.savedCacheName, urls: state.savedUrls };
    }

    async function restoreSavedManifest() {
      if (savedRestoreRequest) return savedRestoreRequest;
      savedRestoreRequest = (async () => {
        if (state.version) return;
        const saved = await readSavedManifest();
        if (saved && !state.version) applyManifest(saved, true, true);
      })();
      return savedRestoreRequest;
    }

    async function fetchManifest() {
      if (manifestRequest) return manifestRequest;
      manifestRequest = (async () => {
        const controller =
          typeof AbortController === "function" ? new AbortController() : null;
        let response = null;
        let timer = null;
        const deadline = new Promise((_, reject) => {
          timer = setTimeout(() => {
            controller?.abort();
            try {
              const body = response && response.body;
              if (body && typeof body.cancel === "function") {
                void body.cancel().catch(() => undefined);
              }
            } catch {
              // The stalled body has nothing more to release.
            }
            reject(new Error("manifest request timed out"));
          }, manifestTimeoutMs);
        });
        const read = (async () => {
          response = await fetchImpl(manifestUrl, {
            cache: "no-store",
            credentials: "same-origin",
            ...(controller ? { signal: controller.signal } : {}),
          });
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          const body = await response.json();
          const paths = manifestPaths(body && body.assets);
          if (paths === null || paths.length === 0) {
            throw new Error("no editor assets listed");
          }
          const version =
            typeof body.version === "string" && body.version
              ? body.version
              : "unknown";
          return { version, paths };
        })();
        try {
          return await Promise.race([read, deadline]);
        } catch (error) {
          log("editor cache: manifest unavailable", error);
          return null;
        } finally {
          clearTimeout(timer);
          manifestRequest = null;
        }
      })();
      return manifestRequest;
    }

    async function loadManifest() {
      // The last fully warmed build is restored first, so a restarted
      // offline worker can still route and serve its cached assets.
      await restoreSavedManifest();
      const manifest = await fetchManifest();
      if (!manifest) {
        // A failed live read means the saved build is the only fallback left.
        state.liveVersion = null;
        return state.version
          ? { version: state.version, paths: [...state.paths] }
          : null;
      }
      state.liveVersion = manifest.version;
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
      if (!metaStore) return false;
      try {
        const saved = await metaStore.put(entry);
        return saved !== false;
      } catch {
        // Access bookkeeping must never fail a request.
        return false;
      }
    }

    /** Keeps an in-progress fetch or cache write from being evicted. */
    function retainActiveUrl(url) {
      activeUrls.add(url);
      activeUrlHolds.set(url, (activeUrlHolds.get(url) || 0) + 1);
      protectionRevision += 1;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        const remaining = (activeUrlHolds.get(url) || 1) - 1;
        if (remaining > 0) {
          activeUrlHolds.set(url, remaining);
        } else {
          activeUrlHolds.delete(url);
          activeUrls.delete(url);
        }
        protectionRevision += 1;
      };
    }

    function withKeyLock(locks, key, action) {
      const previous = locks.get(key) || Promise.resolve();
      const run = previous.catch(() => undefined).then(action);
      const tail = run.then(
        () => undefined,
        () => undefined,
      );
      locks.set(key, tail);
      void tail.then(() => {
        if (locks.get(key) === tail) locks.delete(key);
      });
      return run;
    }

    function withLookupLock(key, action) {
      return withKeyLock(lookupLocks, key, action);
    }

    function withWriteLock(key, action) {
      return withKeyLock(writeLocks, key, action);
    }

    /** Serializes metadata work without blocking cache-hit lookups. */
    function withMetaLock(key, action) {
      return withKeyLock(metaLocks, key, action);
    }

    /** Serializes claiming and pruning a whole cache by name. */
    function withCacheLock(name, action) {
      return withKeyLock(cacheLocks, name, action);
    }

    /**
     * Deletes coordinate with cache-hit lookups and cache writes. Hits only
     * take the lookup lock, so a slow write never blocks serving a hit.
     */
    function withCacheDeleteLock(key, action) {
      return withWriteLock(key, () => withLookupLock(key, action));
    }

    function bumpAccessEpoch(key) {
      accessEpochs.set(key, (accessEpochs.get(key) || 0) + 1);
      accessRevision += 1;
    }

    /**
     * Publishes an access marker and queues its metadata write in publication
     * order, before the cache lock is released.
     */
    function publishAccess(
      key,
      url,
      cacheName,
      version,
      at,
      freshCache = false,
    ) {
      const token = ++accessToken;
      recentAccess.set(key, { at, token });
      bumpAccessEpoch(key);
      const saved = withMetaLock(key, async () => {
        let existing;
        if (!freshCache) {
          try {
            existing = await metaStore.get(key);
          } catch {
            existing = undefined;
          }
        }
        return remember({
          key,
          url,
          cache: cacheName,
          cachedAt: freshCache ? at : existing ? existing.cachedAt || at : at,
          lastAccessedAt: at,
          version,
        });
      });
      const done = saved.then(
        (ok) => finishAccess(key, token, ok),
        () => finishAccess(key, token, false),
      );
      return { at, token, done };
    }

    async function waitForAccessBookkeeping(access) {
      if (!access) return;
      try {
        await withDeadline(access.done, assetTimeoutMs);
      } catch {
        // Access metadata is best-effort and must not hold up serving or warming.
      }
    }

    function finishAccess(key, token, saved) {
      if (saved) {
        const current = recentAccess.get(key);
        if (current && current.token === token) {
          recentAccess.delete(key);
        }
      }
      bumpAccessEpoch(key);
    }

    function withKnownAccess(entry) {
      if (!entry) return entry;
      const key = entry.key || metaKey(entry.cache, entry.url);
      const recent = recentAccess.get(key);
      if (!recent) return entry;
      const current = entry.lastAccessedAt;
      return {
        ...entry,
        lastAccessedAt:
          typeof current === "number"
            ? Math.max(current, recent.at)
            : recent.at,
      };
    }

    function retireAccess(key, marker) {
      const current = recentAccess.get(key);
      if (current !== undefined && current !== marker) return;
      recentAccess.delete(key);
      accessEpochs.delete(key);
    }

    async function evictOne(cache, key, recheck) {
      const epoch = accessEpochs.get(key) || 0;
      let current;
      try {
        current = await metaStore.get(key);
      } catch {
        return false;
      }
      if (!current) return false;
      let removed = false;
      let metaTask = null;
      await withCacheDeleteLock(key, async () => {
        // Access bookkeeping changed since the metadata read, so that
        // snapshot is stale. Leave the entry for the next pass.
        if ((accessEpochs.get(key) || 0) !== epoch) return;
        const marker = recentAccess.get(key);
        const checked = withKnownAccess(current);
        if (!recheck(checked)) return;
        let gone;
        try {
          // Resolving with false means the resource is already absent.
          gone = await cache.delete(checked.url);
        } catch {
          // Keep the row when the delete failed; the next cleanup retries it.
          return;
        }
        if (gone) removed = true;
        // A stale row with no cached response frees no room; clear it but do
        // not count it as a deletion. Retire the removed entry's access state
        // without clearing a replacement's marker.
        metaTask = withMetaLock(key, async () => {
          try {
            await metaStore.delete(key);
          } finally {
            retireAccess(key, marker);
          }
        });
      });
      if (metaTask) {
        try {
          await metaTask;
        } catch {
          // A stale metadata row is harmless; it is retried next cleanup.
        }
      }
      return removed;
    }

    async function evict(entries, recheck) {
      let removed = 0;
      for (const candidate of entries) {
        let cache;
        try {
          cache = await caches.open(candidate.cache);
        } catch {
          // Keep the row when the cache could not be opened; retry later.
          continue;
        }
        const key = candidate.key || metaKey(candidate.cache, candidate.url);
        if (await evictOne(cache, key, recheck)) removed += 1;
      }
      return removed;
    }

    /** Every cache currently being warmed, as expiry protection scopes. */
    function warmProtectionScopes() {
      const scopes = [];
      for (const [cacheName, protection] of warmProtections) {
        if (protection && protection.urls && protection.urls.size > 0) {
          scopes.push({ cacheName, urls: protection.urls });
        }
      }
      return scopes;
    }

    function protectionScopes(protectedScope) {
      const scopes = Array.isArray(protectedScope)
        ? protectedScope.filter(Boolean)
        : protectedScope
          ? [protectedScope]
          : [];
      return [...scopes, ...warmProtectionScopes()];
    }

    async function evictExpired(protectedScope, protectionResolver) {
      if (!metaStore) return 0;
      let entries;
      try {
        entries = await metaStore.all();
      } catch {
        return 0;
      }
      const resolveScopes = () =>
        protectionScopes(
          typeof protectionResolver === "function"
            ? protectionResolver()
            : protectedScope,
        );
      const expired = expiredEntries(
        entries,
        now(),
        activeUrls,
        resolveScopes(),
      );
      if (expired.length === 0) return 0;
      const removed = await evict(expired, (current) => {
        if (activeUrls.has(current.url)) return false;
        const scopes = resolveScopes();
        if (scopes.some((scope) => isInProtectedScope(current, scope))) {
          return false;
        }
        return isExpired(current, now());
      });
      return removed;
    }

    async function makeRoom(cache, cacheName, url, protectedUrls) {
      if (!metaStore) return false;
      let budget = null;
      let removed = 0;
      const attempted = new Set();
      let ranked = null;
      let rankedRevision = -1;
      let rankedProtectionRevision = -1;
      while (budget === null || removed < budget) {
        if (
          !ranked ||
          rankedRevision !== accessRevision ||
          rankedProtectionRevision !== protectionRevision
        ) {
          let entries;
          try {
            entries = await metaStore.all();
          } catch {
            break;
          }
          const mine = entries.filter((entry) => entry.cache === cacheName);
          if (budget === null) {
            // Give up some of the cache, not all of it, so the editor still opens.
            budget = Math.max(1, Math.floor(mine.length / 4));
          }
          const scopes = warmProtectionScopes();
          ranked = mine
            .map((entry) => withKnownAccess(entry))
            .filter(
              (entry) =>
                entry &&
                entry.url &&
                !attempted.has(entry.key || metaKey(entry.cache, entry.url)) &&
                !activeUrls.has(entry.url) &&
                entry.url !== url &&
                !(protectedUrls && protectedUrls.has(entry.url)) &&
                !scopes.some((scope) => isInProtectedScope(entry, scope)),
            )
            .sort(
              (left, right) =>
                (left.lastAccessedAt || left.cachedAt || 0) -
                (right.lastAccessedAt || right.cachedAt || 0),
            );
          rankedRevision = accessRevision;
          rankedProtectionRevision = protectionRevision;
        }
        const candidate = ranked.shift();
        if (!candidate) break;
        const key = candidate.key || metaKey(candidate.cache, candidate.url);
        if (attempted.has(key)) continue;
        attempted.add(key);
        const selectedTime =
          candidate.lastAccessedAt || candidate.cachedAt || 0;
        const evicted = await evictOne(cache, key, (current) => {
          // Eviction can wait for the cache and the URL lock. A page request
          // may have started using the asset, or a new warm may have claimed
          // it, since the victim was chosen; never trade that asset away.
          if (activeUrls.has(current.url)) return false;
          if (current.url === url) return false;
          if (protectedUrls && protectedUrls.has(current.url)) return false;
          const scopes = warmProtectionScopes();
          if (scopes.some((scope) => isInProtectedScope(current, scope))) {
            return false;
          }
          // If the chosen victim was accessed while eviction waited, it is no
          // longer the least recently used candidate. Skip it and rank the
          // remaining entries again.
          const currentTime = current.lastAccessedAt || current.cachedAt || 0;
          if (currentTime > selectedTime) return false;
          return true;
        });
        if (evicted) removed += 1;
      }
      return removed > 0;
    }

    function releaseResponse(response) {
      if (!response || !response.body) return;
      try {
        void response.body.cancel().catch(() => undefined);
      } catch {
        // A locked or already consumed body has nothing left to release.
      }
    }

    async function store(
      cache,
      cacheName,
      url,
      response,
      version,
      protectedUrls,
    ) {
      const key = metaKey(cacheName, url);
      let access = null;
      const put = async (body) => {
        await withWriteLock(key, async () => {
          await cache.put(url, body);
          if (metaStore) {
            const at = now();
            access = publishAccess(key, url, cacheName, version, at, true);
          }
        });
      };
      let retry = null;
      try {
        // Cache.put consumes its response body. Keep an unread branch for a
        // quota retry before the first put can disturb the original.
        retry = response.clone();
      } catch (error) {
        releaseResponse(response);
        log("editor cache: could not branch response", url, error);
        return false;
      }
      try {
        await put(response);
      } catch (error) {
        releaseResponse(response);
        if (!isQuotaError(error)) {
          releaseResponse(retry);
          log("editor cache: could not store", url, error);
          return false;
        }
        // Storage is full: drop the least recently used quarter and retry
        // once. The failed response is still the page's to use.
        const madeRoom = await makeRoom(cache, cacheName, url, protectedUrls);
        if (!madeRoom) {
          releaseResponse(retry);
          log("editor cache: storage full, keeping response uncached", url);
          return false;
        }
        try {
          await put(retry);
          retry = null;
        } catch (retryError) {
          releaseResponse(retry);
          log("editor cache: still over quota", url, retryError);
          return false;
        }
      }
      if (retry) releaseResponse(retry);
      if (access) await access.done;
      return true;
    }

    function fetchAsset(url) {
      let entry = inFlight.get(url);
      if (!entry) {
        const controller =
          typeof AbortController === "function" ? new AbortController() : null;
        const pending = {
          controller,
          request: null,
          consumers: 0,
          protected: false,
        };
        inFlight.set(url, pending);
        pending.request = (async () => {
          const releaseActive = retainActiveUrl(url);
          try {
            return await fetchImpl(url, {
              credentials: "same-origin",
              ...(controller ? { signal: controller.signal } : {}),
            });
          } catch (error) {
            // A failed request has no body for later callers to share.
            if (inFlight.get(url) === pending) inFlight.delete(url);
            throw error;
          } finally {
            releaseActive();
          }
        })();
        entry = pending;
      }
      entry.consumers += 1;
      let released = false;
      // A Response body can be read once; each caller gets its own branch so
      // a warm-up and a page request can share one network answer.
      const response = entry.request.then((answer) => {
        const branch = answer.clone();
        // A caller that timed out before the headers arrived must not leave
        // its unread branch behind.
        if (released) releaseResponse(branch);
        return branch;
      });
      return {
        response,
        protect() {
          // Once a page can read the response, an abort from any caller's
          // deadline would error its body. Storage may give up; the page may
          // not.
          entry.protected = true;
        },
        release(abort) {
          if (released) return;
          released = true;
          entry.consumers -= 1;
          // One caller's deadline must not fail another caller still waiting
          // on the shared download; only the last one can abort it.
          if (entry.consumers > 0) return;
          if (inFlight.get(url) === entry) inFlight.delete(url);
          if (abort && !entry.protected && entry.controller) {
            entry.controller.abort();
          }
          // Every caller has its own clone now; release the unread original
          // so a large asset does not stay buffered with no reader.
          void entry.request
            .then((response) => releaseResponse(response))
            .catch(() => undefined);
        },
      };
    }

    async function repairHtml(cache, key, url) {
      try {
        await withCacheDeleteLock(key, async () => {
          const current = await cache.match(url);
          if (!current) return;
          const html = isHtmlResponse(current);
          releaseResponse(current);
          if (!html) return;
          try {
            await cache.delete(url);
          } catch {
            // The invalid entry is ignored; the network copy can replace it.
          }
        });
      } catch {
        // The invalid entry is ignored; the network copy can replace it.
      }
    }

    async function warmOne(cache, cacheName, version, url, protectedUrls) {
      const cacheKey = metaKey(cacheName, url);
      let sawHtml = false;
      const hit = await withLookupLock(cacheKey, async () => {
        const found = await cache.match(url);
        if (!found) return null;
        if (isHtmlResponse(found)) {
          releaseResponse(found);
          sawHtml = true;
          return null;
        }
        if (!metaStore) return { found, access: null };
        const at = now();
        return {
          found,
          access: publishAccess(cacheKey, url, cacheName, version, at),
        };
      });
      if (sawHtml) void repairHtml(cache, cacheKey, url);
      if (hit) {
        await waitForAccessBookkeeping(hit.access);
        if (!protectedUrls.has(url)) {
          protectedUrls.add(url);
          protectionRevision += 1;
        }
        return true;
      }
      const download = fetchAsset(url);
      let response;
      try {
        response = await withDeadline(download.response, assetTimeoutMs, () =>
          download.release(true),
        );
      } catch (error) {
        download.release(true);
        throw error;
      }
      if (!isCacheableAsset(response)) {
        download.release(false);
        releaseResponse(response);
        return false;
      }
      const releaseActive = retainActiveUrl(url);
      const storing = store(
        cache,
        cacheName,
        url,
        response,
        version,
        protectedUrls,
      );
      // A deadline only ends this caller's wait. Keep the URL protected until
      // the cache write itself settles, or cleanup can delete what it wrote.
      void storing.then(
        (stored) => {
          if (stored && !protectedUrls.has(url)) {
            protectedUrls.add(url);
            protectionRevision += 1;
          }
          releaseActive();
        },
        () => releaseActive(),
      );
      try {
        return await withDeadline(storing, assetTimeoutMs, () =>
          download.release(true),
        );
      } catch (error) {
        download.release(true);
        releaseResponse(response);
        throw error;
      } finally {
        download.release(false);
      }
    }

    /**
     * Pre-cache the whole manifest, at most four downloads at a time. Warm
     * runs are serialized so overlapping builds cannot race to prune each
     * other's still-incomplete cache.
     */
    async function warmOnce() {
      // A warm can arrive before startup init restores the saved fallback.
      // Restore it first so a failed warm cannot expire the build a restarted
      // offline worker still needs.
      await restoreSavedManifest();
      // Re-read the manifest on every warm: a deploy may have replaced the
      // hashed files while this worker kept running. A failed read keeps the
      // build that is already cached.
      const manifest = await fetchManifest();
      if (!manifest) {
        state.liveVersion = null;
        return { cached: 0, rejected: 0, version: null };
      }
      state.liveVersion = manifest.version;
      const cacheName = cacheNameFor(manifest.version);
      let cache;
      try {
        // Claim the cache name before opening it: cleanup can delete a cache
        // while `open` is still waiting, and a warm that wrote through an old
        // handle would save a manifest whose name no longer holds its assets.
        await withCacheLock(cacheName, async () => {
          warmingCaches.add(cacheName);
          try {
            cache = await caches.open(cacheName);
          } catch (error) {
            warmingCaches.delete(cacheName);
            throw error;
          }
        });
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
      const urls = manifest.paths.map((path) => new URL(path, scopeUrl).href);
      const queue = [...urls];
      // Protect every candidate asset from concurrent quota eviction, even
      // before its own worker has written it, while leaving other entries in
      // the cache eligible for eviction.
      const protectedUrls = new Set(urls);
      const verifiedUrls = new Set();
      // Every quota-recovery path looks this up by cache name until the warm
      // settles, so a page request cannot evict what this warm still needs.
      const runningProtection = warmProtections.get(cacheName);
      if (runningProtection) {
        runningProtection.count += 1;
        for (const url of urls) runningProtection.urls.add(url);
      } else {
        warmProtections.set(cacheName, { urls: new Set(urls), count: 1 });
      }
      protectionRevision += 1;
      let cached = 0;
      let rejected = 0;
      try {
        const workers = Array.from(
          { length: Math.min(MAX_PARALLEL_FETCHES, queue.length) },
          async () => {
            while (queue.length) {
              const url = queue.shift();
              try {
                if (
                  await warmOne(
                    cache,
                    cacheName,
                    manifest.version,
                    url,
                    protectedUrls,
                  )
                ) {
                  cached += 1;
                  verifiedUrls.add(url);
                } else rejected += 1;
              } catch (error) {
                rejected += 1;
                log("editor cache: warm failed", url, error);
              }
            }
          },
        );
        await Promise.all(workers);
        // Quota recovery must never trade away an asset already counted for
        // this build. Verify the whole set once more before promoting it.
        if (rejected === 0) {
          for (const url of urls) {
            let present = false;
            try {
              present = await withLookupLock(
                metaKey(cacheName, url),
                async () => {
                  const cached = await cache.match(url);
                  const valid = Boolean(cached) && !isHtmlResponse(cached);
                  if (cached && !valid) releaseResponse(cached);
                  return valid;
                },
              );
            } catch {
              present = false;
            }
            if (!present) {
              rejected += 1;
              cached = Math.max(0, cached - 1);
              verifiedUrls.delete(url);
              log("editor cache: warm lost an asset before promotion", url);
            }
          }
        }
        // Expiry cleanup during promotion must keep the assets just verified
        // for this build, scoped to this build's own cache.
        const expiryProtection = { cacheName, urls: verifiedUrls };
        // Until a replacement is saved, both the current routed build and
        // the saved restart fallback must survive failure cleanup.
        const withSavedProtection = () => {
          const scopes = [expiryProtection];
          if (state.cacheName && state.assets.size > 0) {
            scopes.push({
              cacheName: state.cacheName,
              urls: new Set(state.assets),
            });
          }
          const saved = savedExpiryProtection();
          // Even the same cache can hold saved assets this warm failed to
          // verify, so its scope is merged rather than skipped.
          if (saved) scopes.push(saved);
          return scopes;
        };
        if (rejected === 0) {
          const persisted = await saveManifest(manifest);
          applyManifest(manifest, true, persisted);
          if (persisted) {
            // The replacement is saved, so the previous build may be pruned
            // and expired normally.
            await cleanup(expiryProtection);
          } else {
            await evictExpired(undefined, withSavedProtection);
          }
        } else {
          // A failed warm leaves the previous build routed; protect both it
          // and whatever this build managed to verify.
          await evictExpired(undefined, withSavedProtection);
        }
      } finally {
        warmingCaches.delete(cacheName);
        const runningProtection = warmProtections.get(cacheName);
        if (runningProtection) {
          runningProtection.count -= 1;
          if (runningProtection.count <= 0) warmProtections.delete(cacheName);
        }
        protectionRevision += 1;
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
        if (!name.startsWith(CACHE_PREFIX)) continue;
        // Claim the name for the check-and-delete: a warm may be about to
        // open it, and the warm's claim holds the same lock.
        let deleted = await withCacheLock(name, async () => {
          // A warm or another tab may have made this cache active while an
          // earlier delete was in flight; re-check right before deleting.
          if (
            name === cacheName ||
            name === state.cacheName ||
            name === state.savedCacheName ||
            warmingCaches.has(name)
          ) {
            return false;
          }
          try {
            return await caches.delete(name);
          } catch {
            // Keep metadata when the cache could not be removed.
            return false;
          }
        });
        if (!deleted) continue;
        removed += 1;
        if (metaStore) {
          try {
            await metaStore.deleteCache(name);
          } catch {
            // Orphaned rows point at a cache that no longer exists.
          }
        }
        for (const key of new Set([
          ...recentAccess.keys(),
          ...accessEpochs.keys(),
        ])) {
          if (key.startsWith(`${name}|`)) {
            recentAccess.delete(key);
            accessEpochs.delete(key);
          }
        }
      }
      return removed;
    }

    /**
     * While the live manifest names a build other than the saved one (or the
     * live manifest could not be read), the saved build is still the offline
     * fallback. Activation cleanup must not expire its assets before a
     * replacement has warmed and been saved.
     */
    function cleanupProtection(protectedScope) {
      if (protectedScope !== undefined) return protectedScope;
      if (state.liveVersion === state.savedVersion) return undefined;
      return savedExpiryProtection() ?? undefined;
    }

    /**
     * Opportunistic maintenance: expired entries first, and obsolete builds
     * only once the current one has something cached (so an offline or
     * quota-limited warm never throws away the only working copy).
     */
    async function cleanup(protectedScope) {
      await restoreSavedManifest();
      const expired = await evictExpired(undefined, () =>
        cleanupProtection(protectedScope),
      );
      if (!state.cacheName) return { expired, oldCaches: 0 };
      const oldCaches =
        state.warmed && state.canPruneOldCaches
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
      const version = state.version;
      if (!cacheName) return fetchImpl(request);
      let cache;
      try {
        cache = await caches.open(cacheName);
      } catch (error) {
        log("editor cache: could not open cache", cacheName, error);
        return fetchImpl(request);
      }
      let hit;
      let sawHtml = false;
      let access = null;
      const cacheKey = metaKey(cacheName, request.url);
      try {
        hit = await withLookupLock(cacheKey, async () => {
          const found = await cache.match(request);
          if (!found) return null;
          if (isHtmlResponse(found)) {
            releaseResponse(found);
            sawHtml = true;
            return null;
          }
          // Record the access before releasing the lookup lock, so cleanup
          // cannot delete an asset this response is about to serve.
          if (metaStore) {
            const at = now();
            access = publishAccess(
              cacheKey,
              request.url,
              cacheName,
              version,
              at,
            );
          }
          return found;
        });
      } catch {
        hit = null;
      }
      if (sawHtml) event.waitUntil(repairHtml(cache, cacheKey, request.url));
      if (hit) {
        if (access) event.waitUntil(waitForAccessBookkeeping(access));
        return hit;
      }
      const download = fetchAsset(request.url);
      let response;
      try {
        response = await withDeadline(download.response, assetTimeoutMs, () =>
          download.release(true),
        );
      } catch (error) {
        download.release(true);
        throw error;
      }
      download.protect();
      if (isCacheableAsset(response)) {
        const cloned = response.clone();
        const releaseActive = retainActiveUrl(request.url);
        const storing = store(
          cache,
          cacheName,
          request.url,
          cloned,
          version,
          null,
        );
        // A deadline only ends this caller's wait. Keep the URL protected
        // until the cache write itself settles, so cleanup cannot delete an
        // asset that is still being written.
        void storing.then(releaseActive, releaseActive);
        event.waitUntil(
          withDeadline(
            storing,
            assetTimeoutMs,
            // The page already has this response. Aborting the shared fetch
            // here would also abort the body it is still reading.
            () => download.release(false),
          )
            .catch((error) => {
              download.release(false);
              log(
                "editor cache: storing response timed out",
                request.url,
                error,
              );
            })
            .finally(() => {
              download.release(false);
            }),
        );
      } else {
        download.release(false);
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
      const path = `${url.pathname}${url.search}`;
      // The current build's shell chunks stay with the importing worker. An
      // older build's names are not known until the saved manifest restores,
      // so an unknown asset still waits: its request may be the saved editor.
      if (bootstrapShellPaths.has(path)) return false;
      for (const prefix of bootstrapShellPrefixes) {
        if (!path.startsWith(prefix)) continue;
        const rest = path.slice(prefix.length);
        if (/^[A-Za-z0-9_-]{8}\.[^./]+$/u.test(rest)) return false;
      }
      if (bootstrapPaths.has(path)) return true;
      for (const prefix of bootstrapPrefixes) {
        if (!path.startsWith(prefix)) continue;
        const rest = path.slice(prefix.length);
        if (/^[A-Za-z0-9_-]{8}\.[^./]+$/u.test(rest)) return true;
      }
      return path.startsWith(assetsPathPrefix);
    }

    /**
     * A request that is not an editor asset while startup is still restoring
     * may belong to another worker at the same scope (cloud's offline worker,
     * which imports this script). Do not bypass its cache: serve a matching
     * cached response before falling back to the network.
     */
    async function respondUnmatched(request) {
      if (typeof caches.match === "function") {
        try {
          const cached = await caches.match(request);
          if (cached) return cached;
        } catch (error) {
          log("editor cache: cache lookup failed", error);
        }
      }
      return fetchImpl(request);
    }

    /**
     * On worker startup a fetch event can arrive while the saved manifest is
     * still being restored from IndexedDB. Wait for that read before deciding,
     * so a restarted offline worker can still serve the cached editor.
     */
    async function respondWhenReady(event) {
      // Wait only for the saved route to be restored, not for the live
      // manifest refresh, so unrelated shell chunks keep their normal path.
      await restoreSavedManifest();
      if (!matches(event.request)) return respondUnmatched(event.request);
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
        const key = await run("readwrite", (store) => store.put(entry));
        return key !== undefined;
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
