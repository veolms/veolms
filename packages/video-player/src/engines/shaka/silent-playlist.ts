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
import type { ShakaRuntimeLike } from "./shaka-internal";

/** Playlists are answered in well under a second; a wait this long is rare. */
export const SILENT_PLAYLIST_MS = 2000;
/**
 * After this many second requests in a row that brought nothing, the line or
 * the server is slow, not one request lost: asking twice only adds load.
 * shortcut: stays off until the page is loaded again, add a way back if slow
 * lines turn out to lose requests too.
 */
const NO_GAIN_LIMIT = 2;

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

/** The requests to send again if silent; each is taken out when it is sent. */
const marked = new WeakSet<object>();

/** Has `request` (as Shaka hands it to its filters) sent again if silent. */
export function askAgainIfSilent(request: object): void {
  marked.add(request);
}

const INSTALLED = Symbol.for("veolms.video-player.silent-playlist");

/** Puts the second request into `runtime`'s fetch plugin, once. */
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
  const plugin: ShakaSchemePluginLike = (
    uri,
    request,
    type,
    progress,
    headers,
    config,
  ) => {
    const first = base(uri, request, type, progress, headers, config);
    if (!marked.delete(request) || noGain >= NO_GAIN_LIMIT) return first;
    let second: ShakaAbortableLike | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let secondTaken = false;
    const promise = new Promise((resolve, reject) => {
      const firstEnded = () => {
        clearTimeout(timer);
        if (!second || secondTaken) return;
        noGain += 1;
        void second.abort();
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
        second = base(uri, request, type, progress, () => undefined, config);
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
      clearTimeout(timer);
      await Promise.all([first.abort(), second?.abort()]);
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
