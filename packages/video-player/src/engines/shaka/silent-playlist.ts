/**
 * A playlist request that gets no answer is sent once more beside the first.
 *
 * Shaka gives a manifest request 10 s and then tries again, so a request the
 * network lost costs the learner those 10 s before the video starts, though
 * the same request sent again is answered at once. After `SILENT_PLAYLIST_MS`
 * the request is sent a second time and the first good answer is taken.
 *
 * Only the answer to the first request can fail the playlist: an error of
 * the second is ignored, so a refusal, a server error and a timeout come when
 * and as often as they did. It sits under Shaka's own request (a scheme
 * plugin), so filters run once, and Shaka's time limit and its abort when a
 * lesson is left end both.
 */
import type {
  ShakaNetworkRequestLike,
  ShakaRuntimeLike,
} from "./shaka-internal";

/** Playlists are answered in well under a second; a wait this long is rare. */
export const SILENT_PLAYLIST_MS = 2000;
/**
 * After this many loads in a row with a second request that brought nothing,
 * the line or the server is slow, not one request lost: asking twice only
 * adds load, so it rests for `REST_MS`. A load counts once, however many of
 * its playlists were slow, and not when it was ended from outside (the
 * learner left, or Shaka's time limit: neither says the line is slow).
 */
const NO_GAIN_LIMIT = 2;
const REST_MS = 5 * 60_000;

export interface ShakaAbortableLike {
  promise: Promise<unknown>;
  abort(): Promise<unknown>;
}

export type ShakaSchemePluginLike = (
  uri: string,
  request: object,
  requestType: number,
  progressUpdated: unknown,
  headersReceived: unknown,
  config?: unknown,
) => ShakaAbortableLike;

/** The requests to send again if silent, each with the load it belongs to. */
const marked = new WeakMap<object, object>();

/**
 * Has `request` (as Shaka hands it to its filters) sent again if silent.
 * `load`: any object that is the same for all requests of one video load.
 */
export function askAgainIfSilent(request: object, load: object): void {
  marked.set(request, load);
}

/**
 * `request` sent as Shaka's fetch plugin sends it, but past the browser's
 * cache: Chrome holds a request for an address back while another for the
 * same address has no answer (measured: 20 s), and the plugin has no way to
 * say so. Only its good answer is used, so only that has Shaka's shape.
 */
function fetchPastCache(
  uri: string,
  request: ShakaNetworkRequestLike,
): { promise: Promise<unknown>; abort(): void } {
  const stop = new AbortController();
  const promise = fetch(uri, {
    method: request.method,
    headers: request.headers,
    body: (request.body as BodyInit | null | undefined) || undefined,
    credentials: request.allowCrossSiteCredentials ? "include" : undefined,
    cache: "no-store",
    signal: stop.signal,
  }).then(async (response) => {
    if (!response.ok || response.status === 202) throw response.status;
    return {
      uri: response.url || uri,
      originalUri: uri,
      data: await response.arrayBuffer(),
      status: response.status,
      headers: Object.fromEntries(response.headers),
      fromCache: false,
      originalRequest: request,
    };
  });
  return { promise, abort: () => stop.abort() };
}

const INSTALLED = Symbol.for("veolms.video-player.silent-playlist");

/**
 * Puts the second request into `runtime`'s fetch plugin, once. Called when
 * the runtime is loaded, before any extension sees it: one that keeps a copy
 * of the fetch plugin for a scheme plugin of its own then has this in it.
 */
export function installSilentPlaylistAsk(runtime: ShakaRuntimeLike): void {
  const fetchPlugin = runtime.net?.HttpFetchPlugin as
    | (NonNullable<NonNullable<ShakaRuntimeLike["net"]>["HttpFetchPlugin"]> &
        Record<symbol, boolean>)
    | undefined;
  const base = fetchPlugin?.parse;
  const Operation = runtime.util?.AbortableOperation;
  if (!fetchPlugin || !base || !Operation || fetchPlugin[INSTALLED]) return;
  fetchPlugin[INSTALLED] = true;

  let noGain = 0;
  let restUntil = 0;
  const counted = new WeakSet<object>();
  const plugin: ShakaSchemePluginLike = (
    uri,
    request,
    type,
    progress,
    headers,
    config,
  ) => {
    const first = base(uri, request, type, progress, headers, config);
    const load = marked.get(request);
    marked.delete(request);
    if (!load || Date.now() < restUntil) return first;
    let second: ReturnType<typeof fetchPastCache> | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let secondTaken = false;
    let endedFromOutside = false;
    const promise = new Promise((resolve, reject) => {
      const firstEnded = () => {
        clearTimeout(timer);
        if (!second || secondTaken) return;
        second.abort();
        if (endedFromOutside || counted.has(load)) return;
        counted.add(load);
        noGain += 1;
        if (noGain >= NO_GAIN_LIMIT) {
          noGain = 0;
          restUntil = Date.now() + REST_MS;
        }
      };
      first.promise.then(
        (response) => {
          firstEnded();
          resolve(response);
        },
        (error) => {
          firstEnded();
          reject(error);
        },
      );
      timer = setTimeout(() => {
        if (globalThis.navigator?.onLine === false) return;
        // Its headers are not announced: Shaka does that for the answer taken.
        second = fetchPastCache(uri, request as ShakaNetworkRequestLike);
        second.promise.then(
          (response) => {
            secondTaken = true;
            noGain = 0;
            resolve(response);
            void first.abort();
          },
          () => undefined,
        );
      }, SILENT_PLAYLIST_MS);
    });
    return new Operation(promise, async () => {
      endedFromOutside = true;
      clearTimeout(timer);
      second?.abort();
      await first.abort();
    });
  };
  fetchPlugin.parse = plugin;
  // As the segment cache does (apps/web segmentCache.ts): Shaka registered
  // the plugin it had when it loaded, this takes its place.
  const engine = runtime.net?.NetworkingEngine;
  if (fetchPlugin.isSupported?.() ?? true) {
    for (const scheme of ["http", "https"]) {
      engine?.registerScheme?.(
        scheme,
        plugin,
        engine.PluginPriority?.PREFERRED ?? 2,
        true,
      );
    }
  }
}
