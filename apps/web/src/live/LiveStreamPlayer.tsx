import { useEffect, useRef, useState } from "react";
import type { LiveStream } from "@veolms/contracts";
import type { VideoEngine } from "@veolms/video-player";
import { SpeakerSlashIcon as SpeakerSlash } from "@phosphor-icons/react/SpeakerSlash";

import { LoadingSpinnerIcon } from "../components/LoadingSpinner";

const RETRY_MS = 5_000;
/** A replay still missing after this many tries is not coming soon. */
const REPLAY_TRIES = 4;

function secondsOf(iso: string | null): number | undefined {
  return iso ? Math.floor(new Date(iso).getTime() / 1000) : undefined;
}

/**
 * The class stream for people watching (a few seconds behind the call), or
 * the replay once the class has ended. The pieces need a short-lived token
 * that is renewed while it plays. The streaming engine loads only here.
 */
export function LiveStreamPlayer({
  stream,
  refreshToken,
  live,
  run = 0,
}: {
  stream: LiveStream;
  refreshToken: () => Promise<LiveStream>;
  live: boolean;
  /** Changes when the stream was started afresh: load it again. */
  run?: number;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<
    "loading" | "playing" | "waiting" | "unavailable"
  >("loading");
  const [muted, setMuted] = useState(false);
  const refreshRef = useRef(refreshToken);
  refreshRef.current = refreshToken;

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    let engine: VideoEngine | null = null;
    let cancelled = false;
    let retry: number | undefined;
    let tries = 0;

    const load = async () => {
      setState((current) => (current === "playing" ? current : "loading"));
      try {
        const [{ ShakaVideoEngine }, { createLearningLessonVideoSource }] =
          await Promise.all([
            import("@veolms/video-player/shaka"),
            import("../learning/player/lessonVideoSource"),
          ]);
        if (cancelled) return;
        const next = new ShakaVideoEngine();
        await next.attach(video);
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
        if (cancelled) {
          await next.destroy().catch(() => undefined);
          return;
        }
        engine = next;
        try {
          await video.play();
        } catch {
          // Autoplay with sound was refused: play muted, offer sound.
          video.muted = true;
          setMuted(true);
          await video.play().catch(() => undefined);
        }
        setState("playing");
      } catch {
        if (cancelled) return;
        tries += 1;
        if (!live && tries >= REPLAY_TRIES) {
          setState("unavailable");
          return;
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
      void engine?.destroy().catch(() => undefined);
    };
  }, [stream.playlistUrl, stream.token, stream.expiresAt, live, run]);

  return (
    <div className="relative size-full overflow-hidden rounded-xl bg-black">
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
