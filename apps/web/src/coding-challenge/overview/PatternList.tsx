import type { ChallengeOverviewResponse } from "@veolms/contracts";
import { HAIRLINE } from "../../coding-practice/shared/ui";
import { PatternPicture } from "../shared/PatternPicture";

type Pattern = ChallengeOverviewResponse["patterns"][number] & {
  number: number;
};

/** Patterns under their headings, one line each: number, drawing, use. */
export function PatternList({
  patterns,
  inset = "",
  stacked = false,
}: {
  patterns: Pattern[];
  /** Side room of each group, when the list sits edge to edge in a card. */
  inset?: string;
  /** Heading over its patterns, for a list in a narrow column. */
  stacked?: boolean;
}) {
  const groups = [...new Set(patterns.map((pattern) => pattern.group))];
  return groups.map((group) => {
    const members = patterns.filter((pattern) => pattern.group === group);
    const first = members[0]!.number;
    const last = members[members.length - 1]!.number;
    return (
      <div
        key={group}
        className={`grid gap-x-8 gap-y-3.5 border-t py-6 ${stacked ? "" : "min-[700px]:grid-cols-[8rem_minmax(0,1fr)]"} ${HAIRLINE} ${inset}`}
      >
        <div
          className={`flex flex-wrap items-baseline justify-between gap-x-3.5 ${stacked ? "" : "min-[700px]:block"}`}
        >
          <h3 className="text-[1.0625rem] font-bold text-(--text)">{group}</h3>
          <p className="text-sm text-(--text-secondary) min-[700px]:mt-1">
            {first === last
              ? `Pattern ${first}`
              : `Patterns ${first} to ${last}`}
          </p>
        </div>
        <ol className="m-0 grid list-none gap-4 p-0">
          {members.map((pattern) => (
            <li
              key={pattern.key}
              className="grid grid-cols-[1.5rem_2.25rem_minmax(0,1fr)] items-baseline gap-x-3 gap-y-0.5 min-[700px]:grid-cols-[1.5rem_2.25rem_12.25rem_minmax(0,1fr)]"
            >
              <span className="text-sm font-bold text-(--text-secondary) tabular-nums">
                {pattern.number}
              </span>
              {pattern.picture ? (
                <PatternPicture
                  picture={pattern.picture}
                  number={pattern.number}
                  className="mt-0.5 h-5.25 w-9 self-start text-(--text-secondary)"
                />
              ) : (
                <span />
              )}
              <b className="text-[1.0625rem] font-bold text-(--text)">
                {pattern.name}
              </b>
              <span className="text-base text-(--text-secondary) max-[699px]:col-start-3">
                {pattern.realWork}
              </span>
            </li>
          ))}
        </ol>
      </div>
    );
  });
}
