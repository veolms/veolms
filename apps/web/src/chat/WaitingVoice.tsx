import { ClockIcon as Clock } from "@phosphor-icons/react/Clock";
import { PaperPlaneRightIcon as PaperPlaneRight } from "@phosphor-icons/react/PaperPlaneRight";
import { PauseIcon as Pause } from "@phosphor-icons/react/Pause";
import { PlayIcon as Play } from "@phosphor-icons/react/Play";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import { useEffect, useRef, useState } from "react";

import { cn } from "../lib/utils";
import type { DraftVoice } from "../store/chatDraftVoices.store";
import { formatDuration } from "./chatFormat";
import { takeVoicePlayback } from "./VoiceMessage";

/** The bars drawn when the microphone measured nothing. */
const FLAT = Array.from({ length: 64 }, () => 30);

/** A recording that waits in its chat: listen, delete or send it. */
export function WaitingVoice({
  voice,
  iconButton,
  planning = false,
  onDelete,
  onSend,
}: {
  voice: DraftVoice;
  iconButton: string;
  /** A time is being chosen: it is scheduled, not sent. */
  planning?: boolean;
  onDelete: () => void;
  onSend: () => void;
}) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [src, setSrc] = useState<string>();
  const [isPlaying, setIsPlaying] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);

  useEffect(() => {
    const url = URL.createObjectURL(voice.blob);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [voice.blob]);

  const toggle = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (!audio.paused) {
      audio.pause();
      return;
    }
    takeVoicePlayback(audio);
    void audio.play().catch(() => setIsPlaying(false));
  };
  const bars = voice.waveform.length > 0 ? voice.waveform : FLAT;
  const played = (elapsedMs / voice.durationMs) * bars.length;

  return (
    <div
      role="group"
      aria-label="Voice message not sent yet"
      className="@container flex items-center gap-3 py-1"
    >
      <audio
        ref={audioRef}
        src={src}
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        onTimeUpdate={(event) =>
          setElapsedMs(event.currentTarget.currentTime * 1000)
        }
        onEnded={() => {
          setIsPlaying(false);
          setElapsedMs(0);
        }}
      />
      <button
        type="button"
        className={iconButton}
        aria-label="Delete recording"
        onClick={onDelete}
      >
        <Trash size={22} />
      </button>
      <button
        type="button"
        className={cn(iconButton, "text-(--text)")}
        aria-label={isPlaying ? "Pause recording" : "Play recording"}
        onClick={toggle}
      >
        {isPlaying ? (
          <Pause size={22} weight="fill" />
        ) : (
          <Play size={22} weight="fill" />
        )}
      </button>
      <div
        className="flex h-8 min-w-0 flex-1 items-center justify-between overflow-hidden"
        aria-hidden="true"
      >
        {bars.map((level, index) => (
          <span
            key={index}
            className={cn(
              // A narrow box draws every other bar.
              "w-[3px] shrink-0 rounded-full nth-[even]:hidden @lg:nth-[even]:block",
              index < played
                ? "bg-(--accent)"
                : "bg-[color-mix(in_srgb,var(--text)_38%,transparent)]",
            )}
            style={{ height: `${Math.max(10, level)}%` }}
          />
        ))}
      </div>
      <span className="text-[0.9rem] text-(--text) tabular-nums">
        {formatDuration(
          isPlaying || elapsedMs > 0 ? elapsedMs : voice.durationMs,
        )}
      </span>
      <button
        type="button"
        onClick={onSend}
        aria-label={planning ? "Schedule voice message" : "Send voice message"}
        className="inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-(--accent) text-(--on-accent) hover:bg-(--accent-hover)"
      >
        {planning ? (
          <Clock size={20} weight="fill" />
        ) : (
          <PaperPlaneRight size={20} weight="fill" />
        )}
      </button>
    </div>
  );
}
