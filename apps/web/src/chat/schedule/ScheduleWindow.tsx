import { ArrowLeftIcon as ArrowLeft } from "@phosphor-icons/react/ArrowLeft";
import { CaretLeftIcon as CaretLeft } from "@phosphor-icons/react/CaretLeft";
import { CaretRightIcon as CaretRight } from "@phosphor-icons/react/CaretRight";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { ClockCountdownIcon as ClockCountdown } from "@phosphor-icons/react/ClockCountdown";
import { IconContext } from "@phosphor-icons/react/dist/lib/context";
import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
  type RefObject,
} from "react";

import { cn } from "../../lib/utils";
import { ScheduleCalendar, pageTitle } from "./ScheduleCalendar";
import { ScheduleClock } from "./ScheduleClock";
import { DANGER, MAIN_BUTTON, PLAIN_BUTTON, TIME_BLUE } from "./scheduleStyles";
import {
  clockText,
  daysFromToday,
  parseTime,
  quickTimes,
} from "./scheduleTime";

export const SCHEDULE_TITLE = "When should it go out?";
const ICONS = { weight: "regular" } as const;
/** About a year of four-week steps. */
const LAST_PAGE = 12;
/** "Already over" shows by itself when the chosen time passes. */
const LOOK_AGAIN_MS = 15_000;

const headButton =
  "grid size-10 shrink-0 cursor-pointer place-items-center rounded-[10px] border-0 bg-transparent text-(--text-secondary) hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-(--accent) disabled:cursor-default disabled:bg-transparent disabled:opacity-30";
const field =
  "mt-1.25 flex h-10.5 w-full items-center rounded-xl border border-solid border-(--chat-line-strong) bg-(--chat-bg) px-3 text-left text-[0.9rem]! font-medium! text-(--text) outline-none focus-visible:border-(--accent) focus-visible:shadow-[inset_0_0_0_1px_var(--accent)] focus-visible:outline-none";
const fieldOn = "border-(--accent) shadow-[inset_0_0_0_1px_var(--accent)]";

export interface ScheduleWindowHandle {
  /** Enter and the round button do the same as its own button. */
  save: () => void;
}

/**
 * "When should it go out?": five quick choices, or a day and a time. The
 * same inside for a new message and for one in the list; what is around it
 * puts it in its place.
 */
export const ScheduleWindow = forwardRef<
  ScheduleWindowHandle,
  {
    value: Date;
    onChange: (value: Date) => void;
    saveLabel: string;
    saveRef?: RefObject<HTMLButtonElement | null>;
    onSave: (value: Date) => void;
    onClose: () => void;
    /** Something over the window takes Escape first (names, emoji). */
    escapeTaken?: boolean;
  }
>(function ScheduleWindow(
  { value, onChange, saveLabel, saveRef, onSave, onClose, escapeTaken },
  ref,
) {
  const [part, setPart] = useState<"quick" | "day" | "time">("quick");
  const [page, setPage] = useState(0);
  /** What stands in the time box while it is typed in; else the time. */
  const [typed, setTyped] = useState<string | null>(null);
  const [unreadable, setUnreadable] = useState(false);
  const [, lookAgain] = useReducer((count: number) => count + 1, 0);
  const rootRef = useRef<HTMLDivElement>(null);
  const dayRef = useRef<HTMLButtonElement>(null);
  const timeRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const timer = window.setInterval(lookAgain, LOOK_AGAIN_MS);
    return () => window.clearInterval(timer);
  }, []);

  const over = +value <= Date.now();
  // The clocks go forward that day: this time is left out.
  const asked = typed === null ? null : parseTime(typed);
  const skipped =
    asked !== null &&
    (value.getHours() !== asked[0] || value.getMinutes() !== asked[1]);
  const wrong = unreadable
    ? "Like 9:30 PM"
    : skipped
      ? "No such time that day"
      : over
        ? "Already over"
        : null;

  function show(next: "quick" | "day" | "time") {
    // The pressed button goes with its page: the focus stays in the window.
    const inside = rootRef.current?.contains(document.activeElement);
    setPart(next);
    setPage(0);
    if (inside && next !== "time") {
      requestAnimationFrame(() => {
        if (document.activeElement === document.body) {
          dayRef.current?.focus({ preventScroll: true });
        }
      });
    }
  }
  function choose(next: Date) {
    setTyped(null);
    setUnreadable(false);
    onChange(next);
  }
  function save() {
    if (typed !== null && !asked) setUnreadable(true);
    else if (+value > Date.now() && !skipped) return onSave(value);
    else lookAgain();
    timeRef.current?.focus({ preventScroll: true });
  }
  useImperativeHandle(ref, () => ({ save }));

  // Escape goes one step out, wherever the focus is: to the quick choices,
  // then it closes. Heard first, so nothing behind it closes as well.
  const escapeRef = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    escapeRef.current = escapeTaken
      ? null
      : () => (part === "quick" ? onClose() : show("quick"));
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !escapeRef.current) return;
      event.preventDefault();
      event.stopPropagation();
      escapeRef.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const days = daysFromToday(value);
  return (
    <IconContext.Provider value={ICONS}>
      <div ref={rootRef}>
        <div className="flex h-12 items-center gap-2.5 border-0 border-b border-solid border-(--chat-line) pr-1.5 pl-4 text-[0.94rem] font-semibold">
          {part === "quick" ? (
            <ClockCountdown size={19} className={TIME_BLUE} aria-hidden />
          ) : (
            <button
              type="button"
              className={cn(headButton, "-ml-2.5")}
              aria-label="Back to the quick choices"
              onClick={() => show("quick")}
            >
              <ArrowLeft size={18} />
            </button>
          )}
          <span className="min-w-0 flex-1 truncate" aria-live="polite">
            {part === "quick"
              ? SCHEDULE_TITLE
              : part === "day"
                ? pageTitle(page)
                : "Which time?"}
          </span>
          {part === "day" ? (
            <>
              <button
                type="button"
                className={headButton}
                aria-label="Earlier weeks"
                disabled={page === 0}
                onClick={() => setPage(page - 1)}
              >
                <CaretLeft size={16} />
              </button>
              <button
                type="button"
                className={headButton}
                aria-label="Later weeks"
                disabled={page === LAST_PAGE}
                onClick={() => setPage(page + 1)}
              >
                <CaretRight size={16} />
              </button>
            </>
          ) : null}
        </div>

        <div
          className="h-55"
          // A press here leaves the caret (and a phone's keyboard) where it is.
          onMouseDown={(event) => event.preventDefault()}
        >
          {part === "quick" ? (
            quickTimes().map(({ label, Icon, at }) => (
              <button
                key={label}
                type="button"
                aria-pressed={+at === +value}
                onClick={() => choose(at)}
                className="flex h-11 w-full cursor-pointer items-center gap-3 border-0 bg-transparent px-4 text-left text-[0.9rem]! text-(--text) hover:bg-(--chat-selected) focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-(--accent)"
              >
                <Icon size={18} className="shrink-0 text-(--muted)" />
                <span className="flex-1">{label}</span>
                <time className="text-(--muted) tabular-nums">
                  {clockText(at)}
                </time>
                <span className="grid w-4">
                  {+at === +value ? <Check size={16} aria-hidden /> : null}
                </span>
              </button>
            ))
          ) : part === "day" ? (
            <ScheduleCalendar
              page={page}
              value={value}
              onPick={(day) => {
                const next = new Date(day);
                next.setHours(value.getHours(), value.getMinutes());
                choose(next);
              }}
            />
          ) : (
            <ScheduleClock
              value={value}
              onPick={(hours, minutes) => {
                const next = new Date(value);
                next.setHours(hours, minutes, 0, 0);
                choose(next);
              }}
            />
          )}
        </div>

        <div className="grid grid-cols-2 gap-2.5 border-0 border-t border-solid border-(--chat-line) px-4 pt-2.5">
          <div className="text-[0.81rem] text-(--muted)">
            <span>Day</span>
            <button
              ref={dayRef}
              type="button"
              aria-label={`Day: ${value.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}`}
              onClick={() => show(part === "day" ? "quick" : "day")}
              className={cn(field, "cursor-pointer", part === "day" && fieldOn)}
            >
              {days === 0
                ? "Today"
                : days === 1
                  ? "Tomorrow"
                  : value.toLocaleDateString("en-GB", {
                      weekday: "short",
                      day: "numeric",
                      month: "short",
                    })}
            </button>
          </div>
          <label className="block text-[0.81rem] text-(--muted)">
            <span role="status" className={wrong ? DANGER : undefined}>
              {wrong ?? "Time"}
            </span>
            <input
              ref={timeRef}
              type="text"
              autoComplete="off"
              spellCheck={false}
              aria-label="Time, for example 9:30 PM"
              aria-invalid={wrong !== null}
              value={typed ?? clockText(value)}
              onFocus={(event) => {
                if (part !== "time") show("time");
                event.currentTarget.select();
              }}
              onChange={(event) => {
                const text = event.target.value;
                setTyped(text);
                setUnreadable(false);
                const time = parseTime(text);
                if (!time) return;
                const next = new Date(value);
                next.setHours(time[0], time[1], 0, 0);
                onChange(next);
              }}
              onBlur={() => {
                if (asked && !skipped) setTyped(null);
              }}
              onKeyDown={(event) => {
                if (event.key !== "Enter") return;
                event.preventDefault();
                save();
              }}
              className={cn(
                field,
                "max-[640px]:text-base!",
                wrong
                  ? "border-rose-400 focus-visible:border-rose-400 focus-visible:shadow-none"
                  : part === "time" && fieldOn,
              )}
            />
          </label>
        </div>

        <div className="grid grid-cols-2 gap-2.5 px-4 pt-3.5 pb-4">
          <button type="button" className={PLAIN_BUTTON} onClick={onClose}>
            Cancel
          </button>
          <button
            ref={saveRef}
            type="button"
            className={MAIN_BUTTON}
            onClick={save}
          >
            {saveLabel}
          </button>
        </div>
      </div>
    </IconContext.Provider>
  );
});
