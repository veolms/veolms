/**
 * What this API process remembers of the pages it has fetched: one fetch per
 * link however many readers ask while it runs, and then its answer for a
 * while.
 */
import type { LinkPreviewData } from "./link-preview.fetch.ts";

export const PREVIEW_TTL_MS = 60 * 60 * 1000;
/** No preview may be a slow or failing site: it is asked again soon. */
export const NO_PREVIEW_TTL_MS = 60 * 1000;
const CACHE_MAX_ENTRIES = 500;

export function createPreviewCache(
  fetchPreview: (url: string) => Promise<LinkPreviewData | null>,
  now: () => number = Date.now,
): (url: string) => Promise<LinkPreviewData | null> {
  const cache = new Map<
    string,
    { value: LinkPreviewData | null; expiresAt: number }
  >();
  const running = new Map<string, Promise<LinkPreviewData | null>>();

  async function fetchAndKeep(url: string): Promise<LinkPreviewData | null> {
    const value = await fetchPreview(url);
    if (cache.size >= CACHE_MAX_ENTRIES) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    const ttl = value ? PREVIEW_TTL_MS : NO_PREVIEW_TTL_MS;
    cache.set(url, { value, expiresAt: now() + ttl });
    return value;
  }

  return (url) => {
    const entry = cache.get(url);
    if (entry && entry.expiresAt > now()) return Promise.resolve(entry.value);
    cache.delete(url);
    let request = running.get(url);
    if (!request) {
      request = fetchAndKeep(url).finally(() => running.delete(url));
      running.set(url, request);
    }
    return request;
  };
}
