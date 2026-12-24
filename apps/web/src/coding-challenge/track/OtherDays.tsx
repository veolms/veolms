import type { ChallengeMeResponse } from "@veolms/contracts";
import { HAIRLINE } from "../../coding-practice/shared/ui";
import { isPassed, plural } from "../shared/challenge";
import { Disclosure } from "./Disclosure";
import { ProblemRow } from "./ProblemRow";

type Day = ChallengeMeResponse["dayPlan"][number];

const KINDS = {
  learn: null,
  review: "Review",
  mock: "Mock test",
  final: "Final test",
} as const;

export const dayKey = (day: number) => `day:${day}`;

/** The problems that belong to no part of the project, day by day. */
export function OtherDays({
  me,
  days,
  parts,
  openKey,
  onToggle,
}: {
  me: ChallengeMeResponse;
  days: Day[];
  /** How many parts stand above, for the heading. */
  parts: number;
  openKey: string | null;
  onToggle: (key: string) => void;
}) {
  if (days.length === 0) return null;
  return (
    <div className="grid gap-3">
      <h2 className="text-xl font-bold tracking-[-0.02em] text-(--text)">
        {parts > 0 ? `Besides the ${plural(parts, "part")}` : "Day by day"}
      </h2>
      <ul className="m-0 grid list-none p-0">
        {days.map((day) => {
          const label = day.label ?? KINDS[day.kind];
          const key = dayKey(day.day);
          return (
            <li
              key={day.day}
              className={`border-t first:border-t-0 ${HAIRLINE}`}
            >
              <Disclosure
                id={`challenge-day-${day.day}`}
                open={openKey === key}
                onToggle={() => onToggle(key)}
                className="min-h-12 px-3 py-2"
                summary={
                  <span className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-4">
                    <span className="text-base font-bold">
                      Day {day.day}
                      {label ? ` · ${label}` : ""}
                    </span>
                    <span className="text-sm text-(--text-secondary)">
                      {day.otherItems.filter(isPassed).length} of{" "}
                      {day.otherItems.length} passed
                    </span>
                  </span>
                }
              >
                <ol className="m-0 grid list-none gap-5 px-3 pt-2 pb-5">
                  {day.otherItems.map((item) => (
                    <ProblemRow key={item.assignmentId} me={me} item={item} />
                  ))}
                </ol>
              </Disclosure>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
