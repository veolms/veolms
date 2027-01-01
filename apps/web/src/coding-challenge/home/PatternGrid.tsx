import type { ChallengeMeResponse } from "@veolms/contracts";
import { Link } from "react-router";
import { elevatedCardClasses } from "../../components/ElevatedCard";
import { FOCUS_RING } from "../../coding-practice/shared/ui";
import { cn } from "../../lib/utils";
import { challengePath, viewPath } from "../shared/challenge";
import { Medal } from "../shared/Medal";

const LINK = `rounded-sm py-2 text-sm font-bold text-[color-mix(in_srgb,var(--accent)_78%,var(--text))] no-underline hover:underline ${FOCUS_RING}`;

/** The day a pattern is first practised by name. */
export function firstDayOf(me: ChallengeMeResponse, key: string) {
  return me.dayPlan.find((day) =>
    day.items.some((item) => !item.hidden && item.pattern?.key === key),
  )?.day;
}

export function PatternGrid({
  me,
  locked,
}: {
  me: ChallengeMeResponse;
  /** The first day has not opened yet. */
  locked: boolean;
}) {
  const { found, total, tiles, closestNext, solvesToFind } = me.patterns;
  return (
    <section aria-labelledby="challenge-patterns" className="grid gap-3.5">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h2 id="challenge-patterns" className="text-[1.0625rem] font-bold">
          Patterns to find
        </h2>
        <p className="text-sm font-semibold text-(--text-secondary)">
          {found} of {total} found.{" "}
          {closestNext
            ? `Closest next: ${closestNext.name}, ${closestNext.finds} of ${solvesToFind}`
            : locked
              ? "You meet the first one on Day 1"
              : solvesToFind === 2
                ? "Name a hidden pattern right twice to find it"
                : `Name a hidden pattern right ${solvesToFind} times to find it`}
        </p>
      </div>
      <ul className="m-0 grid list-none grid-cols-3 gap-2 p-0 min-[761px]:grid-cols-5 min-[761px]:gap-3">
        {tiles.map((tile) => {
          const day = firstDayOf(me, tile.key);
          const half = !tile.found && tile.finds > 0;
          return (
            <li key={tile.key} className="min-w-0">
              <Link
                to={viewPath(me.slug, "pattern", tile.key)}
                state={{ fromClimb: true }}
                className={cn(
                  elevatedCardClasses,
                  "grid h-full content-start justify-items-center gap-0.75 px-2 pt-4.5 pb-3.5 text-center text-sm text-(--text) no-underline hover:brightness-105 @max-[37.5rem]:px-1 @max-[37.5rem]:pt-3.5 @max-[37.5rem]:pb-3",
                  FOCUS_RING,
                  tile.found &&
                    "outline-1 -outline-offset-1 outline-[color-mix(in_srgb,var(--pass)_60%,transparent)]",
                )}
              >
                <Medal
                  icon={tile.icon}
                  metal={tile.found ? "gold" : half ? "silver" : null}
                  className="mb-1.5 h-24.5 @max-[37.5rem]:h-21"
                />
                <b className="leading-[1.35] wrap-anywhere">{tile.name}</b>
                <small
                  className={cn(
                    "text-[0.8125rem]",
                    tile.found
                      ? "font-bold text-(--pass)"
                      : half
                        ? "font-bold"
                        : "text-(--soft)",
                  )}
                >
                  {tile.found
                    ? "Found"
                    : half
                      ? `${tile.finds} of ${solvesToFind}`
                      : locked || (day && day > me.dayNumber)
                        ? `From Day ${day ?? 1}`
                        : "Not found yet"}
                </small>
              </Link>
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <Link
          to={`${challengePath(me.slug, "about")}#why-patterns`}
          className={LINK}
        >
          Why these {total} patterns
        </Link>
        <Link to={challengePath(me.slug, "patterns")} className={LINK}>
          Open Patterns
        </Link>
      </div>
    </section>
  );
}
