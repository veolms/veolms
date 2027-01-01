import type { ChallengeMeResponse } from "@veolms/contracts";
import { CalendarCheckIcon as CalendarCheck } from "@phosphor-icons/react/CalendarCheck";
import { CodeIcon as Code } from "@phosphor-icons/react/Code";
import { FireIcon as Fire } from "@phosphor-icons/react/Fire";
import { StarIcon as Star } from "@phosphor-icons/react/Star";
import type { ReactNode } from "react";
import { ElevatedCard } from "../../components/ElevatedCard";
import { cn } from "../../lib/utils";
import { formatDay, formatWeekday } from "../../progress/progressDates";
import { Meter } from "../shared/bits";
import { plural } from "../shared/challenge";

function Chip({ colour, children }: { colour: string; children: ReactNode }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "grid size-9 shrink-0 place-items-center rounded-full bg-[color-mix(in_srgb,currentColor_18%,transparent)] [&>svg]:size-4.75",
        colour,
      )}
    >
      {children}
    </span>
  );
}

const LABEL =
  "flex items-center gap-2.5 text-sm leading-tight font-semibold text-(--text-secondary)";

function Tile({
  chip,
  label,
  value,
  unit,
  note,
  share,
  fill,
}: {
  chip: ReactNode;
  label: string;
  value: number;
  unit: string;
  note: string;
  share: number;
  fill: string;
}) {
  return (
    <ElevatedCard
      as="div"
      className="flex min-w-0 flex-col gap-2.5 p-4.5 @max-[37.5rem]:px-3.5 @max-[37.5rem]:py-4"
    >
      <p className={LABEL}>
        {chip}
        {label}
      </p>
      <p className="text-[1.75rem] leading-tight font-bold tabular-nums">
        {value} <small className="text-sm text-(--muted)">{unit}</small>
      </p>
      <p className="text-sm text-(--soft)">{note}</p>
      <Meter
        share={share}
        label={`${value} ${unit}`}
        fill={fill}
        className="mt-auto"
      />
    </ElevatedCard>
  );
}

/** The streak lengths worth looking forward to, as on the progress page. */
const MILESTONES = [7, 30, 50, 100, 365];

/** This week, today's problems and the streak: the ranking page's cards. */
export function WeekCards({
  me,
  day,
}: {
  me: ChallengeMeResponse;
  /** The day being worked on, and how much of it is solved. */
  day: { name: string; solved: number; total: number } | null;
}) {
  const { days, streak } = me.week;
  const active = days.filter((one) => one.goalMet).length;
  const today = days.find((one) => one.date === me.today);
  const goal = Math.round(me.goalSeconds / 60);
  const spent = Math.floor((today?.learnedSeconds ?? 0) / 60);
  const milestone = MILESTONES.find((length) => length > streak) ?? streak;
  const left = day ? day.total - day.solved : 0;
  return (
    <section
      aria-label="Your week"
      className="grid grid-cols-2 gap-4 @min-[56.25rem]:grid-cols-4 @max-[37.5rem]:gap-2.5"
    >
      <ElevatedCard
        as="div"
        className="relative col-span-2 grid content-start gap-3 overflow-hidden px-5.5 py-5 @max-[37.5rem]:p-4.5"
      >
        <Star
          weight="fill"
          aria-hidden="true"
          className="pointer-events-none absolute right-6.5 -bottom-6.5 size-37.5 text-[color-mix(in_srgb,var(--pass)_10%,transparent)] @max-[37.5rem]:hidden"
        />
        <p className={LABEL}>
          <Chip colour="text-(--pass)">
            <CalendarCheck />
          </Chip>
          Active days this week
        </p>
        <p className="flex items-baseline gap-2.5 font-semibold text-(--text-secondary)">
          <b className="bg-[linear-gradient(180deg,#c4ffe6,#2fbf8c_60%,#179a6f)] bg-clip-text text-[2.5rem] leading-none font-extrabold tracking-[-0.03em] text-transparent [:root[data-theme=light]_&]:bg-[linear-gradient(180deg,#148a63,#0b5c42)]">
            {active}
          </b>
          of 7 days
        </p>
        <ol
          aria-label="Days of this week"
          className="m-0 flex list-none gap-3.5 p-0 @max-[37.5rem]:justify-between @max-[37.5rem]:gap-1.5"
        >
          {days.map((one) => {
            const isToday = one.date === me.today;
            const share = one.goalMet
              ? 1
              : isToday
                ? one.learnedSeconds / me.goalSeconds
                : 0;
            return (
              <li
                key={one.date}
                aria-current={isToday ? "date" : undefined}
                className={cn(
                  "grid justify-items-center gap-1 text-[0.8125rem] font-semibold",
                  isToday ? "text-(--text)" : "text-(--muted)",
                )}
              >
                <span
                  aria-hidden="true"
                  className="relative [&_svg]:size-7.5 @max-[37.5rem]:[&_svg]:size-6.25"
                >
                  {share < 1 ? (
                    <Star
                      weight={isToday ? "bold" : "regular"}
                      className={
                        isToday
                          ? "text-(--accent)"
                          : "text-[color-mix(in_srgb,var(--text)_24%,transparent)]"
                      }
                    />
                  ) : null}
                  {share > 0 ? (
                    <span
                      className={cn(
                        "block overflow-hidden text-[#2fbf8c] [:root[data-theme=light]_&]:text-[#179a6f]",
                        share < 1 && "absolute inset-y-0 left-0",
                      )}
                      style={{ width: `${Math.min(1, share) * 100}%` }}
                    >
                      <Star weight="fill" />
                    </span>
                  ) : null}
                </span>
                <span aria-hidden="true">
                  {formatWeekday(one.date).slice(0, 3)}
                </span>
                <span className="sr-only">
                  {formatDay(one.date)}:{" "}
                  {one.goalMet ? "active" : isToday ? "today" : "not active"}
                </span>
              </li>
            );
          })}
        </ol>
        <p className="text-sm text-(--soft)">
          {today?.goalMet
            ? `${spent} min today. You have today's star.`
            : `${spent} of ${goal} min today. Reach ${goal} for today's star.`}
        </p>
      </ElevatedCard>
      {day ? (
        <Tile
          chip={
            <Chip colour="text-(--gold)">
              <Code weight="fill" />
            </Chip>
          }
          label={`Solved in ${day.name}`}
          value={day.solved}
          unit={`of ${day.total}`}
          note={
            left > 0
              ? `${left} more ${left === 1 ? "finishes" : "finish"} ${day.name}`
              : `${day.name} is done`
          }
          share={day.solved / day.total}
          fill="bg-(--gold)"
        />
      ) : null}
      <Tile
        chip={
          <Chip colour="text-(--streak)">
            <Fire weight="fill" />
          </Chip>
        }
        label="Learning streak"
        value={streak}
        unit={streak === 1 ? "day" : "days"}
        note={`Milestone at ${plural(milestone, "day")}`}
        share={streak / milestone}
        fill="bg-(--streak)"
      />
    </section>
  );
}
