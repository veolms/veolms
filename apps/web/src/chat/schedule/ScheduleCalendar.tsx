import { cn } from "../../lib/utils";
import { dayStart, daysFromToday } from "./scheduleTime";

/** The first Monday of a page: this week, or four weeks on per page. */
export function pageStart(page: number): Date {
  const today = dayStart(Date.now());
  return dayStart(today, page * 28 - ((today.getDay() + 6) % 7));
}

/** "December", or "Dec to Jan" when the five weeks are in two months. */
export function pageTitle(page: number): string {
  const first = pageStart(page);
  const last = dayStart(first, 34);
  const one = first.getMonth() === last.getMonth();
  const month = (date: Date) =>
    date.toLocaleDateString("en-GB", { month: one ? "long" : "short" });
  return one ? month(first) : `${month(first)} to ${month(last)}`;
}

/** Five weeks from Monday; days that are over can't be chosen. */
export function ScheduleCalendar({
  page,
  value,
  onPick,
}: {
  page: number;
  value: Date;
  onPick: (day: Date) => void;
}) {
  const first = pageStart(page);
  return (
    <div className="grid grid-cols-7 grid-rows-[20px_repeat(5,40px)] px-2.5 text-center">
      {["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].map((name) => (
        <b
          key={name}
          aria-hidden="true"
          className="text-[0.72rem] leading-5.5 font-semibold text-(--muted)"
        >
          {name}
        </b>
      ))}
      {Array.from({ length: 35 }, (_, index) => {
        const day = dayStart(first, index);
        const away = daysFromToday(day);
        const chosen = daysFromToday(value) === away;
        return (
          <button
            key={+day}
            type="button"
            disabled={away < 0}
            aria-pressed={chosen}
            aria-label={day.toLocaleDateString("en-GB", {
              weekday: "long",
              day: "numeric",
              month: "long",
            })}
            onClick={() => onPick(day)}
            className={cn(
              "mx-auto my-px h-9.5 w-full max-w-10.5 cursor-pointer rounded-[10px] border-0 bg-transparent p-0 text-[0.88rem]! text-(--text) tabular-nums focus-visible:outline-2 focus-visible:outline-(--accent) enabled:hover:bg-(--hover) disabled:cursor-default disabled:text-(--muted) disabled:opacity-40",
              away === 0 && "shadow-[inset_0_0_0_1px_var(--chat-line-strong)]",
              chosen &&
                "bg-(--accent) font-bold! text-(--on-accent) enabled:hover:bg-(--accent)",
            )}
          >
            {day.getDate()}
            {day.getDate() === 1 || index === 0 ? (
              <span
                className={cn(
                  "-mt-0.75 block text-[0.625rem] leading-2.75 font-semibold",
                  chosen ? "text-inherit" : "text-(--muted)",
                )}
              >
                {day.toLocaleDateString("en-GB", { month: "short" })}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
