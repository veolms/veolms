import { CaretRightIcon as CaretRight } from "@phosphor-icons/react/CaretRight";
import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { ClockIcon as Clock } from "@phosphor-icons/react/Clock";
import { LockSimpleIcon as Lock } from "@phosphor-icons/react/LockSimple";
import { PlayIcon as Play } from "@phosphor-icons/react/Play";
import type { ReactNode } from "react";
import { Link, type LinkProps } from "react-router";
import { ElevatedCard } from "../../components/ElevatedCard";
import { LESSON_CARD_ACTIVE_SURFACE } from "../../learning/lessonCardSurfaces";
import { cn } from "../../lib/utils";
import { LEVELS, type RowState } from "./challengeModel";

/** A titled card of rows under what is open. */
export function ItemList({
  title,
  note,
  children,
}: {
  title: string;
  note?: string;
  children: ReactNode;
}) {
  return (
    <ElevatedCard aria-label={title} className="overflow-hidden">
      <div className="flex items-baseline justify-between gap-4 px-5 pt-4.5 pb-2 @max-[37.5rem]:px-4">
        <h2 className="text-[1.0625rem] font-bold">{title}</h2>
        {note ? <p className="text-sm text-(--soft)">{note}</p> : null}
      </div>
      <ul className="m-0 list-none p-0 pb-2">{children}</ul>
    </ElevatedCard>
  );
}

const STATES: Record<
  RowState,
  { word: string; icon: ReactNode; tone: string }
> = {
  done: {
    word: "Solved",
    icon: <CheckCircle weight="fill" />,
    tone: "[&>svg]:text-(--pass)",
  },
  now: {
    word: "Up next",
    icon: <Play weight="fill" />,
    tone: "[&>svg]:text-(--gold)",
  },
  checking: { word: "Being checked", icon: <Clock />, tone: "text-(--soft)" },
  open: {
    word: "Solve",
    icon: <CaretRight weight="bold" />,
    tone: "text-(--soft)",
  },
  locked: {
    word: "Locked",
    icon: <Lock weight="fill" />,
    tone: "text-(--soft)",
  },
};

const BARS = { easy: 1, medium: 2, hard: 3 } as const;
function LevelBars({ level }: { level: keyof typeof BARS }) {
  return (
    <span
      role="img"
      aria-label={LEVELS[level]}
      title={LEVELS[level]}
      className="flex items-end gap-0.5"
    >
      {[6, 10, 14].map((height, index) => (
        <i
          key={height}
          style={{ height }}
          className={cn(
            "w-1 rounded-[1px]",
            index < BARS[level]
              ? "bg-(--text-secondary)"
              : "bg-[color-mix(in_srgb,var(--text)_18%,transparent)]",
          )}
        />
      ))}
    </span>
  );
}

export function ItemRow({
  lead,
  title,
  note,
  level,
  minutes,
  state,
  link,
}: {
  /** A number or an icon. */
  lead: ReactNode;
  title: string;
  note?: string | null;
  level?: keyof typeof BARS;
  minutes?: number;
  state: RowState;
  link: Pick<LinkProps, "to" | "state" | "replace">;
}) {
  const { word, icon, tone } = STATES[state];
  return (
    <li className="border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] first:border-0">
      <Link
        {...link}
        className={cn(
          "grid min-h-15 grid-cols-[1.75rem_minmax(0,1fr)_auto] items-center gap-x-3 px-5 py-2.5 text-(--text) no-underline hover:bg-[color-mix(in_srgb,var(--text)_5%,transparent)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--accent) @min-[56.25rem]:grid-cols-[1.75rem_minmax(0,1fr)_auto_3.5rem_7.75rem] @max-[37.5rem]:px-4",
          state === "now" &&
            `mx-2 rounded-xl px-3! ${LESSON_CARD_ACTIVE_SURFACE}`,
        )}
      >
        <span className="grid place-items-center text-sm font-semibold text-(--soft) tabular-nums [&>svg]:size-5.5">
          {typeof lead === "number" ? (
            <span className="grid size-7 place-items-center rounded-lg bg-[color-mix(in_srgb,var(--text)_9%,transparent)] font-bold text-(--text-secondary)">
              {lead}
            </span>
          ) : (
            lead
          )}
        </span>
        <span className="min-w-0">
          <b className="block text-[0.9375rem] font-semibold">{title}</b>
          {note ? (
            <small className="block text-[0.8125rem] text-(--soft)">
              {note}
            </small>
          ) : null}
        </span>
        <span className="hidden @min-[56.25rem]:block">
          {level ? <LevelBars level={level} /> : null}
        </span>
        <span className="text-right text-sm text-(--soft) tabular-nums hidden @min-[56.25rem]:block">
          {minutes ? `${minutes} min` : null}
        </span>
        <span
          className={cn(
            "flex items-center justify-end gap-1.5 text-sm font-semibold [&>svg]:size-4 [&>svg]:shrink-0",
            tone,
          )}
        >
          {icon}
          {word}
        </span>
      </Link>
    </li>
  );
}
