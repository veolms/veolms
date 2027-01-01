import { cn } from "../../lib/utils";

function Choice({
  label,
  chosen,
  low = false,
  onPick,
}: {
  label: string;
  chosen: boolean;
  low?: boolean;
  onPick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={chosen}
      onClick={onPick}
      className={cn(
        "cursor-pointer rounded-[10px] border-0 p-0 text-[0.88rem]! tabular-nums focus-visible:outline-2 focus-visible:outline-(--accent)",
        low ? "h-9" : "h-9.5",
        chosen
          ? "bg-(--accent) font-bold! text-(--on-accent)"
          : "bg-transparent text-(--text) hover:bg-(--hover)",
      )}
    >
      {label}
    </button>
  );
}

const twelve = Array.from({ length: 12 }, (_, index) => index);
const next =
  "mt-1.25 border-0 border-t border-solid border-(--chat-line) pt-1.25";

/** The hour, the minutes by five, and AM or PM. */
export function ScheduleClock({
  value,
  onPick,
}: {
  value: Date;
  onPick: (hours: number, minutes: number) => void;
}) {
  const hours = value.getHours();
  const minutes = value.getMinutes();
  const half = hours >= 12 ? 12 : 0;
  return (
    <div className="px-2.5 pt-1">
      <div
        role="group"
        aria-label="Hour"
        className="grid grid-cols-6 gap-x-1 gap-y-0.5"
      >
        {twelve.map((index) => (
          <Choice
            key={index}
            label={String(index + 1)}
            chosen={(hours % 12 || 12) === index + 1}
            onPick={() => onPick(((index + 1) % 12) + half, minutes)}
          />
        ))}
      </div>
      <div
        role="group"
        aria-label="Minutes"
        className={cn("grid grid-cols-6 gap-x-1 gap-y-0.5", next)}
      >
        {twelve.map((index) => (
          <Choice
            key={index}
            label={String(index * 5).padStart(2, "0")}
            chosen={minutes === index * 5}
            onPick={() => onPick(hours, index * 5)}
          />
        ))}
      </div>
      <div
        role="group"
        aria-label="Morning or evening"
        className={cn("grid grid-cols-2 gap-x-1", next)}
      >
        <Choice
          low
          label="AM"
          chosen={half === 0}
          onPick={() => onPick(hours % 12, minutes)}
        />
        <Choice
          low
          label="PM"
          chosen={half === 12}
          onPick={() => onPick((hours % 12) + 12, minutes)}
        />
      </div>
    </div>
  );
}
