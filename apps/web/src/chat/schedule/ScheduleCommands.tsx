import { ClockCountdownIcon as ClockCountdown } from "@phosphor-icons/react/ClockCountdown";
import { ListChecksIcon as ListChecks } from "@phosphor-icons/react/ListChecks";

import { cn } from "../../lib/utils";

const COMMANDS = [
  { word: "schedule", Icon: ClockCountdown, label: "Send a message later" },
  { word: "scheduled", Icon: ListChecks, label: "See everything that waits" },
] as const;
export type ScheduleCommand = (typeof COMMANDS)[number];

/** The command being typed, and where it stands in the text. */
export interface TypedCommand {
  options: readonly ScheduleCommand[];
  from: number;
  to: number;
}

/**
 * "/" as the first letter lists both; after other words it takes "/sch", so
 * a slash in normal text is never caught.
 */
export function matchScheduleCommands(
  text: string,
  caret: number,
): TypedCommand | null {
  const before = text.slice(0, caret);
  const word =
    /^\/([a-z]*)$/i.exec(before)?.[1] ?? /\s\/(sch[a-z]*)$/i.exec(before)?.[1];
  if (word === undefined) return null;
  const options = COMMANDS.filter((command) =>
    command.word.startsWith(word.toLowerCase()),
  );
  return options.length > 0
    ? { options, from: before.lastIndexOf("/"), to: caret }
    : null;
}

/**
 * "/schedule see you tomorrow" or "See you tomorrow /schedule", sent as it
 * is: the command, and the rest. The text must never go out at once.
 */
export function readScheduleCommand(
  text: string,
): { word: ScheduleCommand["word"]; rest: string } | null {
  const typed = text.trim();
  const first = /^\/(scheduled?)(?:\s+([\s\S]*))?$/i.exec(typed);
  const last = /^([\s\S]*)\s\/(scheduled?)$/i.exec(typed);
  const word = (first?.[1] ?? last?.[2])?.toLowerCase();
  if (!word) return null;
  return {
    word: word as ScheduleCommand["word"],
    rest: (first ? first[2] : last?.[1])?.trim() ?? "",
  };
}

export function ScheduleCommands({
  id,
  options,
  active,
  full,
  onPick,
  className,
}: {
  id: string;
  options: readonly ScheduleCommand[];
  active: ScheduleCommand | null;
  /** The most that may wait, when that many wait already. */
  full: number | null;
  onPick: (command: ScheduleCommand) => void;
  className?: string | undefined;
}) {
  return (
    <div
      id={id}
      role="listbox"
      aria-label="Commands"
      className={cn(
        "absolute right-3 bottom-full left-3 z-40 mb-1 rounded-xl border border-solid border-(--chat-line) bg-(--chat-in) p-1 shadow-[0_18px_48px_rgb(0_0_0/0.3)]",
        className,
      )}
    >
      {options.map((command) => (
        <button
          key={command.word}
          id={`${id}-${command.word}`}
          type="button"
          role="option"
          aria-selected={command === active}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onPick(command)}
          className={cn(
            "grid h-11.5 w-full cursor-pointer grid-cols-[20px_6.6rem_minmax(0,1fr)] items-center gap-3 rounded-lg border-0 bg-transparent px-3 text-left text-[0.9rem]! text-(--text) hover:bg-(--chat-selected) max-[640px]:grid-cols-[20px_6.2rem_minmax(0,1fr)] max-[640px]:gap-2.25 max-[640px]:px-2.25 max-[640px]:text-[0.88rem]!",
            command === active && "bg-(--chat-selected)",
          )}
        >
          <command.Icon
            size={19}
            weight="regular"
            className="text-(--muted)"
            aria-hidden="true"
          />
          <span>
            <code className="rounded-md bg-(--accent-soft) px-1.75 py-0.75 text-[0.8rem] font-semibold text-(--accent-ink)">
              /{command.word}
            </code>
          </span>
          <span>
            {full !== null && command.word === "schedule"
              ? `All ${full} are waiting already`
              : command.label}
          </span>
        </button>
      ))}
    </div>
  );
}
