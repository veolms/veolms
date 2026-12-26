import { CalendarDotsIcon as CalendarDots } from "@phosphor-icons/react/CalendarDots";
import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { createPortal } from "react-dom";

import { ElevatedCard } from "../../components/ElevatedCard";
import { addDays, formatDay } from "../../progress/progressDates";
import { formatDuration } from "../../progress/progressFormat";
import {
  publicActivityLevel,
  publicProgressWeeks,
  type PublicActivityLevel,
  type PublicProgressDay,
} from "./publicProgressData";
import { screenBox } from "../../shell/readAppInsets";

const DAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

/** The gap kept between the tooltip and the edge of the window. */
const TOOLTIP_EDGE = 8;

/** How long a day rests under the pointer before its tooltip appears. */
const HOVER_DELAY_MS = 500;

const activityClasses: Record<PublicActivityLevel, string> = {
  none: "bg-(--text)/6",
  low: "bg-emerald-500/20",
  medium: "bg-emerald-500/40",
  high: "bg-emerald-500/60",
  complete: "bg-emerald-500/85",
  over: "bg-emerald-400",
};

const legend: ReadonlyArray<{
  level: PublicActivityLevel;
  label: string;
}> = [
  { level: "none", label: "No activity" },
  { level: "low", label: "1-49%" },
  { level: "medium", label: "50-74%" },
  { level: "high", label: "75-99%" },
  { level: "complete", label: "100%" },
  { level: "over", label: ">100%" },
];

const monthLabel = new Intl.DateTimeFormat("en", {
  month: "short",
  timeZone: "UTC",
});

function monthOf(date: string) {
  return date.slice(0, 7);
}

function monthName(date: string) {
  return monthLabel.format(new Date(`${date}T00:00:00Z`));
}

/** How many qualified days in a row end at `date`, staying inside the graph. */
function runEndingAt(
  date: string,
  dayByDate: ReadonlyMap<string, PublicProgressDay>,
  graphStart: string,
) {
  let length = 0;
  let cursor = date;
  while (cursor >= graphStart && dayByDate.get(cursor)?.qualified) {
    length += 1;
    cursor = addDays(cursor, -1);
  }
  return length;
}

/**
 * Why a day that did not qualify broke the run before it, if it did. A run
 * that reaches the first square may have begun before the twelve months on
 * show, so its length is a lower bound.
 */
function streakBreakNote(
  date: string,
  dayByDate: ReadonlyMap<string, PublicProgressDay>,
  graphStart: string,
  today: string,
) {
  if (dayByDate.get(date)?.qualified) return null;
  if (date === today) return "Today isn't over yet.";
  const previousDate = addDays(date, -1);
  if (!dayByDate.get(previousDate)?.qualified) return null;
  const run = runEndingAt(previousDate, dayByDate, graphStart);
  const reach = addDays(previousDate, -(run - 1));
  const clipped =
    reach <= graphStart && Boolean(dayByDate.get(graphStart)?.qualified);
  return clipped
    ? `Broke a streak of at least ${run} days.`
    : `Broke a ${run}-day streak.`;
}

/** What a square is called to a screen reader. */
function dayAriaLabel(
  date: string,
  day: PublicProgressDay | undefined,
  today: string,
  note: string | null,
) {
  const seconds = day?.seconds ?? 0;
  const completions = day?.completions ?? 0;
  const time =
    seconds > 0
      ? formatDuration(seconds)
      : completions > 0
        ? `${completions} ${completions === 1 ? "lesson" : "lessons"} completed`
        : "No learning";
  return `${formatDay(date)}: ${time}${day?.qualified ? ", streak day" : ""}${
    date === today ? ", today" : ""
  }${note ? `. ${note}` : ""}`;
}

interface HoveredDay {
  date: string;
  rect: DOMRect;
}

/**
 * Twelve months of learning as a small square for each day, the way the
 * public profile shows the streak at a glance. The grid keeps its day shape
 * on a phone and scrolls to the most recent week.
 *
 * Resting on a day shows a small tooltip with its time and date, and says
 * when that day ended a run. The graph is public, so the copy speaks about
 * the member, never about the visitor.
 */
export function LearningActivityGraph({
  dayByDate,
  today,
  graphStart,
  goalMinutes,
  qualifiedDays,
}: {
  dayByDate: ReadonlyMap<string, PublicProgressDay>;
  today: string;
  graphStart: string;
  goalMinutes: number;
  qualifiedDays: number;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const dayRefs = useRef(new Map<string, HTMLElement>());
  const [hovered, setHovered] = useState<HoveredDay | null>(null);
  const [activeDate, setActiveDate] = useState(today);
  const [tooltipShown, setTooltipShown] = useState(false);
  const hoverTimer = useRef<number | null>(null);
  const [tooltipPosition, setTooltipPosition] = useState<{
    left: number;
    top: number;
  } | null>(null);
  const weeks = useMemo(
    () => publicProgressWeeks(graphStart, today),
    [graphStart, today],
  );
  const labels = useMemo(() => {
    return weeks.map((week, index) => {
      const first = week.find((date): date is string => Boolean(date));
      if (!first) return "";
      const previousFirst = weeks[index - 1]?.find((date): date is string =>
        Boolean(date),
      );
      if (previousFirst && monthOf(previousFirst) === monthOf(first)) {
        return "";
      }
      return monthName(first);
    });
  }, [weeks]);

  const clearHover = useCallback(() => {
    if (hoverTimer.current !== null) {
      window.clearTimeout(hoverTimer.current);
      hoverTimer.current = null;
    }
    setHovered(null);
    setTooltipShown(false);
  }, []);

  const scheduleHover = useCallback((next: HoveredDay) => {
    if (hoverTimer.current !== null) {
      window.clearTimeout(hoverTimer.current);
    }
    hoverTimer.current = window.setTimeout(() => {
      hoverTimer.current = null;
      setHovered(next);
    }, HOVER_DELAY_MS);
  }, []);

  /** Show a day at once: the keyboard reaches its tooltip with no delay. */
  const showHoveredDay = useCallback((date: string, element: HTMLElement) => {
    if (hoverTimer.current !== null) {
      window.clearTimeout(hoverTimer.current);
      hoverTimer.current = null;
    }
    setActiveDate(date);
    setHovered({ date, rect: element.getBoundingClientRect() });
  }, []);

  /**
   * One Tab stop for the whole graph: the arrow keys move between days and
   * Enter or Space shows the day under focus. Only the active square is
   * reachable by Tab.
   */
  const handleDayKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      const current = (event.target as HTMLElement).dataset.date;
      if (!current) return;
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        const element = dayRefs.current.get(current);
        if (element) showHoveredDay(current, element);
        return;
      }
      const step =
        event.key === "ArrowLeft"
          ? -1
          : event.key === "ArrowRight"
            ? 1
            : event.key === "ArrowUp"
              ? -7
              : event.key === "ArrowDown"
                ? 7
                : 0;
      if (step === 0) return;
      event.preventDefault();
      const next = addDays(current, step);
      if (next < graphStart || next > today) return;
      dayRefs.current.get(next)?.focus();
    },
    [graphStart, today, showHoveredDay],
  );

  useEffect(
    () => () => {
      if (hoverTimer.current !== null) {
        window.clearTimeout(hoverTimer.current);
      }
    },
    [],
  );

  // Fade the tooltip in on the frame after it mounts, so the transition has
  // a hidden state to move from.
  useEffect(() => {
    if (!hovered) {
      setTooltipShown(false);
      return;
    }
    const frame = window.requestAnimationFrame(() => setTooltipShown(true));
    return () => window.cancelAnimationFrame(frame);
  }, [hovered]);

  // Above the square, centred on it, kept inside the screen; below it when
  // there is no room above (the pattern `TimeAgo` uses for its tooltip).
  useLayoutEffect(() => {
    if (!hovered) {
      setTooltipPosition(null);
      return;
    }
    const tooltip = tooltipRef.current?.getBoundingClientRect();
    if (!tooltip) return;
    // TOOLTIP_EDGE from the window's edges and clear of the safe areas.
    const box = screenBox(TOOLTIP_EDGE);
    const left = Math.min(
      Math.max(
        box.left,
        hovered.rect.left + hovered.rect.width / 2 - tooltip.width / 2,
      ),
      box.right - tooltip.width,
    );
    const above = hovered.rect.top - tooltip.height - 6;
    const top = above >= box.top ? above : hovered.rect.bottom + 6;
    setTooltipPosition({ left, top });
  }, [hovered]);

  // A scroll moves the square out from under the tooltip.
  useEffect(() => {
    if (!hovered) return;
    const clear = clearHover;
    window.addEventListener("scroll", clear, true);
    window.addEventListener("resize", clear);
    return () => {
      window.removeEventListener("scroll", clear, true);
      window.removeEventListener("resize", clear);
    };
  }, [hovered, clearHover]);

  useEffect(() => {
    const node = scrollRef.current;
    if (node) node.scrollLeft = node.scrollWidth;
  }, [weeks.length]);

  const hoveredDay = hovered ? dayByDate.get(hovered.date) : undefined;
  const hoveredSeconds = hoveredDay?.seconds ?? 0;
  const hoveredCompletions = hoveredDay?.completions ?? 0;
  const hoveredNote = hovered
    ? streakBreakNote(hovered.date, dayByDate, graphStart, today)
    : null;

  return (
    <>
      <ElevatedCard
        aria-labelledby="public-activity-title"
        className="p-4 sm:p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
          <div className="flex items-center gap-2.5">
            <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-(--accent)/12 text-(--accent-ink,var(--accent))">
              <CalendarDots size={18} weight="fill" aria-hidden="true" />
            </span>
            <h3
              id="public-activity-title"
              className="text-base font-semibold text-(--text)"
            >
              Contribution graph
            </h3>
          </div>
          <div
            className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[0.64rem] text-(--muted)"
            aria-hidden="true"
          >
            {legend.map((item) => (
              <span
                key={item.level}
                className="inline-flex items-center gap-1.5"
              >
                <span
                  className={`size-2.5 rounded-[2px] ${activityClasses[item.level]}`}
                />
                {item.label}
              </span>
            ))}
          </div>
        </div>

        <p className="mt-3 text-xs text-(--muted)">
          Last 12 months · A square for each day of learning · Hover or focus a
          day to see its time
        </p>

        <div ref={scrollRef} className="mt-4 overflow-x-auto pb-1">
          <div
            role="group"
            aria-label="Learning activity by day"
            onKeyDown={handleDayKeyDown}
            className="grid min-w-[700px] gap-x-0.5 gap-y-1"
            style={{
              gridTemplateColumns: `1.45rem repeat(${weeks.length}, minmax(0, 1fr))`,
            }}
          >
            <span
              aria-hidden="true"
              className="sticky left-0 z-10 bg-(--elevated-card)"
            />
            {weeks.map((week, index) => (
              <span
                key={`month-${week[0] ?? index}`}
                className="whitespace-nowrap text-[0.6rem] leading-none text-(--muted)"
              >
                {labels[index]}
              </span>
            ))}

            {DAY_LABELS.map((dayLabel, row) => (
              <Fragment key={dayLabel}>
                <span className="sticky left-0 z-10 bg-(--elevated-card) pr-1 text-right text-[0.58rem] leading-none text-(--muted)">
                  {dayLabel}
                </span>
                {weeks.map((week, column) => {
                  const date = week[row];
                  if (!date) {
                    return (
                      <span
                        key={`${dayLabel}-${column}`}
                        aria-hidden="true"
                        className="aspect-square rounded-[2px] opacity-0"
                      />
                    );
                  }
                  const day = dayByDate.get(date);
                  const level = publicActivityLevel(day, goalMinutes);
                  return (
                    <span
                      key={date}
                      ref={(element) => {
                        if (element) dayRefs.current.set(date, element);
                        else dayRefs.current.delete(date);
                      }}
                      role="img"
                      tabIndex={date === activeDate ? 0 : -1}
                      data-date={date}
                      aria-label={dayAriaLabel(
                        date,
                        day,
                        today,
                        streakBreakNote(date, dayByDate, graphStart, today),
                      )}
                      onMouseEnter={(event) =>
                        scheduleHover({
                          date,
                          rect: event.currentTarget.getBoundingClientRect(),
                        })
                      }
                      onMouseLeave={clearHover}
                      onFocus={(event) =>
                        showHoveredDay(date, event.currentTarget)
                      }
                      onBlur={clearHover}
                      className={`aspect-square rounded-[2px] ${activityClasses[level]} transition-[box-shadow] hover:ring-1 hover:ring-(--text)/25 focus-visible:ring-1 focus-visible:ring-(--accent) focus-visible:outline-none`}
                    />
                  );
                })}
              </Fragment>
            ))}
          </div>
        </div>

        <div className="mt-3 flex items-center justify-between gap-3 text-[0.7rem] text-(--muted)">
          <p>
            <strong className="font-semibold text-(--text)">
              {qualifiedDays}
            </strong>{" "}
            streak {qualifiedDays === 1 ? "day" : "days"} in the last 12 months
          </p>
          <span>12 months</span>
        </div>
      </ElevatedCard>

      {hovered
        ? createPortal(
            <div
              ref={tooltipRef}
              role="tooltip"
              style={
                tooltipPosition
                  ? { left: tooltipPosition.left, top: tooltipPosition.top }
                  : { left: 0, top: 0, visibility: "hidden" }
              }
              className={`pointer-events-none fixed z-1000 w-max max-w-64 rounded-md border border-(--border) bg-(--surface) px-2 py-1 text-center text-xs shadow-lg transition-[opacity,translate] duration-150 ease-out ${
                tooltipShown
                  ? "translate-y-0 opacity-100"
                  : "translate-y-1 opacity-0"
              }`}
            >
              <p className="font-semibold text-(--text)">
                {hoveredSeconds > 0
                  ? `${formatDuration(hoveredSeconds)} on ${formatDay(hovered.date)}`
                  : hoveredCompletions > 0
                    ? `${hoveredCompletions} ${
                        hoveredCompletions === 1 ? "lesson" : "lessons"
                      } completed on ${formatDay(hovered.date)}`
                    : `No study on ${formatDay(hovered.date)}`}
              </p>
              {hoveredNote ? (
                <p className="mt-0.5 text-(--muted)">{hoveredNote}</p>
              ) : null}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
