import { clipRange, moveClipEnd, type VideoEdits } from "@veolms/image-editor";
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";

import { cn } from "../../lib/utils";
import { formatDuration } from "../chatFormat";

const FRAMES = 10;
const FRAME_HEIGHT = 48;

/**
 * Small pictures along a video, read once with a video element of its own
 * that is let go at once (iPhones have few decoders). Empty where the
 * browser can't read it: the bar works without them.
 */
function useFrames(src: string, duration: number): string[] {
  const [frames, setFrames] = useState<string[]>([]);
  useEffect(() => {
    if (duration <= 0) return;
    let live = true;
    const urls: string[] = [];
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    const once = (name: string) =>
      new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("slow")), 4_000);
        video.addEventListener(
          name,
          () => {
            clearTimeout(timer);
            resolve();
          },
          { once: true },
        );
        video.addEventListener(
          "error",
          () => {
            clearTimeout(timer);
            reject(new Error("unreadable"));
          },
          { once: true },
        );
      });
    const read = async () => {
      const ready = once("loadeddata");
      video.src = src;
      await ready;
      const canvas = document.createElement("canvas");
      canvas.height = FRAME_HEIGHT * 2;
      canvas.width = Math.max(
        1,
        Math.round((canvas.height * video.videoWidth) / video.videoHeight),
      );
      const context = canvas.getContext("2d");
      for (let i = 0; i < FRAMES && live && context; i += 1) {
        const sought = once("seeked");
        video.currentTime = ((i + 0.5) / FRAMES) * duration;
        await sought;
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
        urls.push(canvas.toDataURL("image/jpeg", 0.6));
        if (live) setFrames([...urls]);
      }
      canvas.width = 0;
    };
    void read()
      .catch(() => {})
      .finally(() => {
        video.removeAttribute("src");
        video.load();
      });
    return () => {
      live = false;
    };
  }, [src, duration]);
  return frames;
}

/** Two handles on a strip of the video: what is between them is sent. */
export function VideoTrimBar({
  src,
  duration,
  edits,
  disabledReason,
  onCommit,
  onSeal,
  onSeek,
}: {
  src: string;
  /** Seconds. */
  duration: number;
  edits: VideoEdits;
  /** Why it can't be trimmed, if so ("" while that isn't known yet). */
  disabledReason: string | null;
  onCommit: (
    next: (edits: VideoEdits) => VideoEdits,
    mergeKey?: string | null,
  ) => void;
  onSeal: () => void;
  /** Shows the moment a handle is at. */
  onSeek: (seconds: number) => void;
}) {
  const barRef = useRef<HTMLDivElement>(null);
  const frames = useFrames(src, duration);
  const { start, end, length } = clipRange(edits, duration);

  const secondsAt = (clientX: number) => {
    const rect = barRef.current!.getBoundingClientRect();
    return ((clientX - rect.left) / Math.max(1, rect.width)) * duration;
  };

  function handle(which: "start" | "end") {
    const at = which === "start" ? start : end;
    const set = (seconds: number) => {
      onCommit(
        (now) => moveClipEnd(now, which, seconds, duration),
        `trim:${which}`,
      );
      onSeek(Math.max(0, Math.min(duration, seconds)));
    };
    return {
      role: "slider",
      tabIndex: disabledReason === null ? 0 : -1,
      "aria-label": which === "start" ? "Start of the clip" : "End of the clip",
      "aria-valuemin": 0,
      "aria-valuemax": Math.round(duration * 10) / 10,
      "aria-valuenow": Math.round(at * 10) / 10,
      "aria-valuetext": formatDuration(at * 1000),
      "aria-disabled": disabledReason === null ? undefined : true,
      onPointerDown: (event: PointerEvent) => {
        if (disabledReason !== null || event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
      },
      onPointerMove: (event: PointerEvent) => {
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
        set(secondsAt(event.clientX));
      },
      onPointerUp: onSeal,
      onPointerCancel: onSeal,
      onKeyDown: (event: KeyboardEvent) => {
        if (disabledReason !== null) return;
        const step = event.shiftKey ? 1 : 0.1;
        const way =
          event.key === "ArrowLeft" || event.key === "ArrowDown"
            ? -1
            : event.key === "ArrowRight" || event.key === "ArrowUp"
              ? 1
              : 0;
        if (way === 0) return;
        event.preventDefault();
        set(at + way * step);
      },
      onKeyUp: onSeal,
    };
  }

  const left = duration > 0 ? (start / duration) * 100 : 0;
  const right = duration > 0 ? (end / duration) * 100 : 100;
  const trimmed = edits.start !== null || edits.end !== null;

  return (
    <div className="flex w-full max-w-xl flex-col gap-1.5">
      <div
        ref={barRef}
        className={cn(
          "relative mx-3 h-12 touch-none rounded-lg bg-(--chat-in) select-none",
          disabledReason !== null && "opacity-50",
        )}
      >
        <div
          aria-hidden="true"
          className="absolute inset-0 flex overflow-hidden rounded-lg"
        >
          {frames.map((frame, i) => (
            <img
              key={i}
              src={frame}
              alt=""
              draggable={false}
              className="h-full min-w-0 object-cover"
              style={{ width: `${100 / FRAMES}%` }}
            />
          ))}
        </div>
        <span
          aria-hidden="true"
          className="absolute inset-y-0 left-0 rounded-l-lg bg-black/60"
          style={{ width: `${left}%` }}
        />
        <span
          aria-hidden="true"
          className="absolute inset-y-0 right-0 rounded-r-lg bg-black/60"
          style={{ width: `${100 - right}%` }}
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 rounded-md border-2 border-solid border-(--accent)"
          style={{ left: `${left}%`, right: `${100 - right}%` }}
        />
        {(["start", "end"] as const).map((which) => (
          <div
            key={which}
            {...handle(which)}
            className="absolute inset-y-0 z-10 flex w-8 -translate-x-1/2 cursor-ew-resize touch-none items-center justify-center focus-visible:outline-none [&:focus-visible>span]:outline-2 [&:focus-visible>span]:outline-offset-2 [&:focus-visible>span]:outline-(--accent)"
            style={{ left: `${which === "start" ? left : right}%` }}
          >
            <span className="flex h-12 w-3.5 items-center justify-center rounded-md bg-(--accent) shadow-[0_1px_5px_rgb(0_0_0/0.4)]">
              <span className="h-4 w-0.5 rounded-full bg-(--on-accent)" />
            </span>
          </div>
        ))}
      </div>
      <p
        className="m-0 text-center text-[0.78rem] text-(--muted) tabular-nums"
        aria-live="polite"
      >
        {disabledReason ||
          (trimmed
            ? `${formatDuration(start * 1000)} – ${formatDuration(end * 1000)} · ${formatDuration(length * 1000)} will be sent`
            : `${formatDuration(duration * 1000)} · drag the ends to trim`)}
      </p>
    </div>
  );
}
