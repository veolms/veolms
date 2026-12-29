import { useEffect, useRef, useState } from "react";
import type { LiveClientEvent, LiveStream } from "@veolms/contracts";
import type { VideoEngine } from "@veolms/video-player";
import { SpeakerSlashIcon as SpeakerSlash } from "@phosphor-icons/react/SpeakerSlash";

import { LoadingSpinnerIcon } from "../components/LoadingSpinner";
import { Button } from "../components/Button";
import { isChunkLoadError, reloadOnceForNewBuild } from "../lib/chunk-reload";

const RETRY_MS = 5_000;
/** A replay still missing after this many tries is not coming soon. */
const REPLAY_TRIES = 4;
/** A stall shorter than this is ordinary buffering, not worth a log line. */
const STALL_REPORT_MS = 2_000;

export type LiveStreamReport = (
  kind: LiveClientEvent["kind"],
  detail?: string,
  ms?: number,
) => void;

function secondsOf(iso: string | null): number | undefined {
  return iso ? Math.floor(new Date(iso).getTime() / 1000) : undefined;
}

/**
 * The streaming engine and what feeds it, Shaka included (the engine would
 * only fetch that on its first load).
 */
export async function loadLiveStreamPlayer() {
  const [engine, source] = await Promise.all([
    import("@veolms/video-player/shaka"),
    import("../learning/player/lessonVideoSource"),
  ]);
  await engine.defaultShakaRuntimeLoader();
  return { ...engine, ...source };
}

/**
 * The class stream for people watching (a few seconds behind the call), or
 * the replay once the class has ended. The pieces need a short-lived token
 * that is renewed while it plays. The streaming engine loads on the class
 * page only (see `loadLiveStreamPlayer`).
 */
export function LiveStreamPlayer({
  stream,
  refreshToken,
  live,
  run = 0,
  onReport,
}: {
  stream: LiveStream;
  refreshToken: () => Promise<LiveStream>;
  live: boolean;
  /** Changes when the stream was started afresh: load it again. */
  run?: number;
  /** What went wrong (or how long it took), for the server log. */
  onReport?: LiveStreamReport;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<
    "loading" | "playing" | "waiting" | "unavailable"
  >("loading");
  const [muted, setMuted] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const refreshRef = useRef(refreshToken);
  refreshRef.current = refreshToken;
  const reportRef = useRef(onReport);
  reportRef.current = onReport;

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    let engine: VideoEngine | null = null;
    let cancelled = false;
    let retry: number | undefined;
    let tries = 0;
    const opened = performance.now();
    const report: LiveStreamReport = (kind, detail, ms) =>
      reportRef.current?.(
        kind,
        `${live ? "live" : "replay"}${detail ? ` ${detail}` : ""}`.slice(
          0,
          300,
        ),
        ms === undefined ? undefined : Math.min(600_000, Math.round(ms)),
      );
    const unsubscribe: (() => void)[] = [];
    const stopListening = () => {
      for (const stop of unsubscribe.splice(0)) stop();
    };
    let stalledAt: number | null = null;

    const load = async () => {
      setState((current) => (current === "playing" ? current : "loading"));
      try {
        const { ShakaVideoEngine, createLearningLessonVideoSource } =
          await loadLiveStreamPlayer();
        if (cancelled) return;
        const next = new ShakaVideoEngine();
        engine = next;
        await next.attach(video);
        if (cancelled) return;
        unsubscribe.push(
          next.on("error", ({ error }) => {
            if (error.fatal)
              report("stream-error", `${error.code} ${error.message}`);
          }),
          next.on("streamingretry", (event) => {
            // The first retry in a row, then every fifth: enough to see it.
            if (event.attempt === 1 || event.attempt % 5 === 0) {
              report(
                "stream-piece-retry",
                `${event.code} http ${event.httpStatus ?? "none"} attempt ${event.attempt}${
                  event.offline ? " offline" : ""
                }`,
              );
            }
          }),
          next.on("streamingrecovered", ({ attempts }) =>
            report("stream-recovered", `after ${attempts}`),
          ),
          next.on("bufferingchange", ({ buffering }) => {
            if (buffering) {
              stalledAt ??= performance.now();
              return;
            }
            if (stalledAt === null) return;
            const stalled = performance.now() - stalledAt;
            stalledAt = null;
            if (stalled >= STALL_REPORT_MS) {
              report("stream-stalled", undefined, stalled);
            }
          }),
        );
        await next.load(
          createLearningLessonVideoSource({
            media: { fileName: "", duration: 0, src: stream.playlistUrl },
            mediaKey: `live-${stream.playlistUrl.split("?")[0]}`,
            startTime: 0,
            protectedPlayback: true,
            segmentToken: stream.token ?? undefined,
            segmentTokenExpiresAt: secondsOf(stream.expiresAt),
            refreshSegmentToken: async () => {
              const fresh = await refreshRef.current();
              return fresh.token
                ? { token: fresh.token, expiresAt: secondsOf(fresh.expiresAt) }
                : null;
            },
          }),
        );
        if (cancelled) return;
        try {
          await video.play();
        } catch {
          // Autoplay with sound was refused: play muted, offer sound.
          video.muted = true;
          setMuted(true);
          await video.play().catch(() => undefined);
        }
        setState("playing");
        report(
          "stream-started",
          tries > 0 ? `after ${tries} tries` : undefined,
          performance.now() - opened,
        );
        // Buffering while the first pieces arrive is not a stall.
        stalledAt = null;
      } catch (error) {
        if (cancelled) return;
        // Gone before another one takes the same video element.
        const failed = engine;
        engine = null;
        stopListening();
        await failed?.destroy().catch(() => undefined);
        if (cancelled) return;
        // A release took the player's files, and without them there is no
        // class to see: reload into the new build. On the first try only: a
        // file that stays missing must not throw them out every minute.
        if (
          tries === 0 &&
          isChunkLoadError(error) &&
          navigator.onLine &&
          reloadOnceForNewBuild({ ownPartMissing: true })
        ) {
          return;
        }
        tries += 1;
        const reason =
          error instanceof Error
            ? `${(error as { code?: string }).code ?? error.name} ${error.message}`
            : String(error);
        if (!live && tries >= REPLAY_TRIES) {
          report("stream-unavailable", reason);
          setState("unavailable");
          return;
        }
        // Every try while a class stream starts is normal for a few
        // seconds; the log gets the first and then every sixth (30 s).
        if (tries === 1 || tries % 6 === 0) {
          report("stream-retry", `try ${tries} ${reason}`);
        }
        // The first pieces of a just-started class take a few seconds.
        setState("waiting");
        retry = window.setTimeout(() => void load(), RETRY_MS);
      }
    };
    void load();
    return () => {
      cancelled = true;
      window.clearTimeout(retry);
      stopListening();
      void engine?.destroy().catch(() => undefined);
    };
  }, [stream.playlistUrl, stream.token, stream.expiresAt, live, run, attempt]);

  return (
    // No reload for a missing file while this is open (chunk-reload.ts).
    <div
      className="relative size-full overflow-hidden rounded-xl bg-black"
      data-live-class
    >
      <video
        ref={videoRef}
        playsInline
        controls={!live}
        className="size-full object-contain"
      />
      {state === "unavailable" ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 px-6 text-center text-white/80">
          <p className="m-0 text-sm font-medium text-white">
            The replay isn&apos;t ready yet
          </p>
          <p className="m-0 text-[13px]">
            It will be on the workshop page once it&apos;s ready.
          </p>
          <Button
            elevation="flat"
            className="mt-3"
            onClick={() => setAttempt((count) => count + 1)}
          >
            Try again
          </Button>
        </div>
      ) : state !== "playing" ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-white/80">
          <LoadingSpinnerIcon className="size-7" />
          <p className="m-0 text-sm">
            {state === "waiting"
              ? live
                ? "The class stream is starting…"
                : "The replay isn't ready yet…"
              : "Loading the class…"}
          </p>
        </div>
      ) : null}
      {live && state === "playing" ? (
        <span className="absolute top-2 left-2 inline-flex items-center gap-1.5 rounded-full bg-black/60 px-2.5 py-1 text-[12px] font-semibold text-white">
          <span className="size-2 rounded-full bg-rose-500" />
          LIVE · watching
        </span>
      ) : null}
      {muted ? (
        <button
          type="button"
          onClick={() => {
            const video = videoRef.current;
            if (video) video.muted = false;
            setMuted(false);
          }}
          className="absolute top-2 right-2 inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-[13px] font-semibold text-[#1f1f1f]"
        >
          <SpeakerSlash size={16} weight="bold" />
          Turn on sound
        </button>
      ) : null}
    </div>
  );
}
