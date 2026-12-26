import { CaretDownIcon as CaretDown } from "@phosphor-icons/react/CaretDown";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { CircleNotchIcon as CircleNotch } from "@phosphor-icons/react/CircleNotch";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import { XIcon as X } from "@phosphor-icons/react/X";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import { cn } from "../lib/utils";
import { SPEECH_OUTPUTS } from "../store/chatPrefs.store";
import { formatDuration } from "./chatFormat";
import type { SpeakToText } from "./useSpeakToText";

/** The language the text comes out in; can be changed while recording. */
function OutputChip({ speech }: { speech: SpeakToText }) {
  const current =
    SPEECH_OUTPUTS.find((o) => o.id === speech.output) ?? SPEECH_OUTPUTS[0];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Text language: ${current.label}`}
        className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-full border border-solid border-(--chat-line) bg-(--chat-panel) px-3 text-[0.82rem] font-medium text-(--text) hover:bg-(--chat-hover)"
      >
        {current.label}
        <CaretDown size={12} weight="bold" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side="top"
        align="end"
        className="w-52 min-w-0 p-1.5"
      >
        {SPEECH_OUTPUTS.map((option) => (
          <DropdownMenuItem
            key={option.id}
            onClick={() => speech.setOutput(option.id)}
            className="justify-between gap-3 py-2"
          >
            <span>
              {option.label}
              <span className="block text-[0.72rem] text-(--muted)">
                {option.id === "en"
                  ? "Any language you speak, in English"
                  : option.id === "hi"
                    ? "Hindi, in Devanagari"
                    : "Hindi in English letters, like “tum kya kar rahe ho”"}
              </span>
            </span>
            {option.id === speech.output ? (
              <Check size={16} className="text-(--accent-ink,var(--accent))" />
            ) : null}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Speak to text in the message box's place: while recording (cancel,
 * time, level, language, done) and while the words are turned into text.
 */
export function SpeakToTextBar({
  speech,
  iconButton,
  sendsAtOnce = false,
}: {
  speech: SpeakToText;
  iconButton: string;
  /** Claude's chat: the text is sent as soon as it is ready. */
  sendsAtOnce?: boolean;
}) {
  const doneLabel = sendsAtOnce ? "Done: send as text" : "Done: turn into text";
  if (speech.phase === "converting") {
    return (
      <div className="flex items-center gap-3 py-1" aria-live="polite">
        <button
          type="button"
          className={iconButton}
          aria-label="Stop converting"
          onClick={speech.cancel}
        >
          <X size={22} />
        </button>
        <CircleNotch
          size={20}
          className="shrink-0 animate-spin text-(--accent-ink,var(--accent)) motion-reduce:animate-none"
          aria-hidden="true"
        />
        <span className="min-w-0 flex-1 truncate text-[0.9rem] text-(--muted)">
          {sendsAtOnce
            ? "Turning your voice into text and sending it…"
            : "Turning your voice into text…"}
        </span>
      </div>
    );
  }

  const nearLimit = speech.maxSeconds * 1000 - speech.elapsedMs <= 15_000;
  return (
    <div className="flex items-center gap-2 py-1 sm:gap-3">
      <button
        type="button"
        className={iconButton}
        aria-label="Cancel speak to text"
        onClick={speech.cancel}
      >
        <Trash size={22} />
      </button>
      <span
        className="size-2.5 shrink-0 animate-pulse rounded-full bg-red-500"
        aria-hidden="true"
      />
      <span
        className={cn(
          "shrink-0 text-[0.9rem] tabular-nums",
          nearLimit ? "text-red-500" : "text-(--text)",
        )}
        aria-live="polite"
      >
        {formatDuration(speech.elapsedMs)}
        <span className="text-(--muted)">
          {" "}
          / {formatDuration(speech.maxSeconds * 1000)}
        </span>
      </span>
      <div
        className="flex h-8 min-w-0 flex-1 items-center justify-end gap-[2px] overflow-hidden"
        aria-hidden="true"
      >
        {speech.levels.map((level, index) => (
          <span
            key={index}
            className="w-[3px] shrink-0 rounded-full bg-(--accent)"
            style={{ height: `${Math.max(10, level)}%` }}
          />
        ))}
      </div>
      <OutputChip speech={speech} />
      <button
        type="button"
        onClick={() => void speech.finish()}
        aria-label={doneLabel}
        title={doneLabel}
        className="inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-(--accent) text-(--on-accent) hover:bg-(--accent-hover)"
      >
        <Check size={22} weight="bold" />
      </button>
    </div>
  );
}
