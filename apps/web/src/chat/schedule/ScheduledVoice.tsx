import type { ChatAttachment } from "@veolms/contracts";
import { PauseIcon as Pause } from "@phosphor-icons/react/Pause";
import { PlayIcon as Play } from "@phosphor-icons/react/Play";

import { cn } from "../../lib/utils";
import { chatService } from "../../services/chat";
import { formatDuration } from "../chatFormat";
import { fitBars } from "../VoiceMessage";
import { useSoundPlayback } from "./useSoundPlayback";

/** A voice message that waits: it plays right where it stands. */
export function ScheduledVoice({
  voice,
  className,
}: {
  voice: ChatAttachment;
  className?: string;
}) {
  const { playing, playedMs, toggle } = useSoundPlayback(
    chatService.fileUrl(voice),
  );
  const length = voice.durationMs ?? 0;
  const bars = fitBars(voice.waveform);
  const Icon = playing ? Pause : Play;
  return (
    <div className={cn("flex min-w-0 items-center gap-2", className)}>
      <button
        type="button"
        aria-label={playing ? "Pause voice message" : "Play voice message"}
        onClick={toggle}
        className="grid size-10 shrink-0 cursor-pointer place-items-center rounded-full border-0 bg-transparent text-(--text) hover:bg-(--chat-hover) focus-visible:outline-2 focus-visible:outline-(--accent)"
      >
        <Icon size={22} weight="fill" />
      </button>
      <span
        aria-hidden="true"
        className="flex h-7 min-w-0 flex-1 items-center justify-between gap-[1.5px] overflow-hidden"
      >
        {bars.map((bar, index) => (
          <i
            key={index}
            style={{ height: `${Math.max(12, bar)}%` }}
            className={cn(
              "max-w-0.75 min-w-px flex-1 rounded-full max-[380px]:even:hidden",
              length > 0 && index / bars.length < playedMs / length
                ? "bg-(--text)"
                : "bg-[color-mix(in_srgb,var(--text)_32%,transparent)]",
            )}
          />
        ))}
      </span>
      <small className="min-w-7.5 shrink-0 text-right text-[0.81rem] text-(--text-secondary) tabular-nums">
        {formatDuration(playing || playedMs > 0 ? playedMs : length)}
      </small>
    </div>
  );
}
