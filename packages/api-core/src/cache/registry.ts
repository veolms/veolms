import type { CacheStats } from "./cache.ts";

/** What the registry needs from a cache. */
export interface RegisteredCache {
  readonly name: string;
  invalidate(tags: ReadonlySet<string>): void;
  clear(): void;
  stats(): CacheStats;
}

const caches = new Map<string, RegisteredCache>();
let enabled = true;
let hearing = false;
const listeners = new Set<(tags: readonly string[]) => void>();
/** Resolves once the others were told, or the first attempt failed. */
type Broadcaster = (tags: readonly string[]) => void | Promise<unknown>;
let broadcaster: Broadcaster | null = null;
/** Publishes not finished yet. */
const sending = new Set<Promise<void>>();

export function registerCache(cache: RegisteredCache): void {
  if (caches.has(cache.name)) {
    throw new Error(`A cache named "${cache.name}" already exists.`);
  }
  caches.set(cache.name, cache);
}

export function unregisterCache(cache: RegisteredCache): void {
  if (caches.get(cache.name) === cache) caches.delete(cache.name);
}

/**
 * Turns every cache off (or on again). Off, reads go straight to their
 * loader and nothing is kept; what was kept is dropped.
 */
export function configureCaches(options: { enabled: boolean }): void {
  enabled = options.enabled;
  if (!enabled) clearAllCaches();
}

export function isCachingEnabled(): boolean {
  return enabled;
}

/**
 * Whether this process hears the others' changes right now. Until it does,
 * the caches serve nothing older than `UNSYNCED_TTL_MS`. The cache bus sets
 * this; nothing else should, outside tests.
 */
export function setCachesHearOthers(value: boolean): void {
  hearing = value;
}

export function cachesHearOthers(): boolean {
  return hearing;
}

/**
 * Clears every entry labelled with any of `tags`, in every cache of this
 * process and, through the cache bus when it runs, of every other process.
 * Call it after the change has committed: a process that reloads before
 * the commit would cache the old data again.
 */
export function invalidateCache(tags: readonly string[]): void {
  if (tags.length === 0) return;
  applyCacheInvalidation(tags);
  const sent = broadcaster?.(tags);
  if (!sent) return;
  const done = () => void sending.delete(tracked);
  const tracked: Promise<void> = sent.then(done, done);
  sending.add(tracked);
}

/**
 * Resolves when the publishes in flight now have finished, or after
 * `limitMs`; at once when there are none. One waiting to be tried again is
 * not in flight.
 */
export async function cacheBroadcastsSettled(limitMs: number): Promise<void> {
  if (sending.size === 0) return;
  let limit: NodeJS.Timeout | undefined;
  await Promise.race([
    Promise.all(sending),
    new Promise<void>((resolve) => (limit = setTimeout(resolve, limitMs))),
  ]);
  clearTimeout(limit);
}

/** Clears in this process only: what the bus does with a received change. */
export function applyCacheInvalidation(tags: readonly string[]): void {
  const tagSet = new Set(tags);
  for (const cache of caches.values()) cache.invalidate(tagSet);
  for (const listener of listeners) listener(tags);
}

/**
 * Tells `listener` about every change this process hears of, its own and
 * other processes', after the caches were cleared. Returns how to stop.
 */
export function onCacheInvalidation(
  listener: (tags: readonly string[]) => void,
): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Every entry of every cache in this process. */
export function clearAllCaches(): void {
  for (const cache of caches.values()) cache.clear();
}

/** Where invalidations are sent besides this process (the cache bus). */
export function setCacheBroadcaster(send: Broadcaster | null): void {
  broadcaster = send;
}

export function getCacheStats(): CacheStats[] {
  return [...caches.values()].map((cache) => cache.stats());
}
