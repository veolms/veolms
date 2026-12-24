import type { ChallengeMeResponse } from "@veolms/contracts";
import { HAIRLINE } from "../../coding-practice/shared/ui";
import { plural, shownPhases } from "../shared/challenge";
import {
  PART_TONE,
  PartNode,
  partStateText,
  railTone,
} from "../shared/PartNode";

/** Up to this many parts stand side by side; more read better as a list. */
const MOST_IN_A_ROW = 5;

/** The project of the phase being worked in, part by part. */
export function ProjectPath({ me }: { me: ChallengeMeResponse }) {
  const nextPhaseKey = me.dayPlan.find(
    (day) => day.day === me.upNext?.item.day,
  )?.phaseKey;
  const phase =
    me.phases.find((p) => p.key === nextPhaseKey) ?? shownPhases(me).at(-1);
  const parts = me.parts.filter((part) => part.phaseKey === phase?.key);
  if (!phase || parts.length === 0) return null;
  const row = parts.length <= MOST_IN_A_ROW;
  const working = parts.filter((part) => part.state === "working").length;

  return (
    <section
      aria-labelledby="challenge-project"
      className={`grid gap-6 border-t px-5.5 py-6 @min-[38rem]:px-10 @min-[38rem]:py-8 ${HAIRLINE}`}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2
          id="challenge-project"
          className="text-[1.0625rem] font-bold text-(--text)"
        >
          {phase.project.name} so far
        </h2>
        <p className="text-sm text-(--text-secondary)">
          {working} of {plural(parts.length, "part")} working
        </p>
      </div>
      <ol
        className={`m-0 grid list-none gap-5.5 p-0 ${row ? "@min-[38rem]:auto-cols-fr @min-[38rem]:grid-flow-col @min-[38rem]:gap-0" : ""}`}
      >
        {parts.map((part, index) => (
          <li
            key={part.key}
            className={`relative grid min-w-0 grid-cols-[2.75rem_minmax(0,1fr)] content-start gap-x-3.5 gap-y-1 ${row ? "@min-[38rem]:grid-cols-1 @min-[38rem]:justify-items-center @min-[38rem]:px-2 @min-[38rem]:text-center" : ""}`}
          >
            {row && index < parts.length - 1 ? (
              <span
                aria-hidden="true"
                className={`absolute top-5.5 right-[calc(-50%+1.75rem)] left-[calc(50%+1.75rem)] hidden border-t-2 @min-[38rem]:block ${railTone(part.state === "working")}`}
              />
            ) : null}
            <span
              className={`row-span-3 ${row ? "@min-[38rem]:row-span-1 @min-[38rem]:mb-2.5" : ""}`}
            >
              <PartNode part={part} />
            </span>
            <h3
              className={`text-[1.0625rem] font-bold wrap-anywhere ${part.state === "locked" ? "text-(--muted)" : "text-(--text)"}`}
            >
              {part.name}
            </h3>
            <p className={`text-sm font-bold ${PART_TONE[part.state]}`}>
              {partStateText(part)}
            </p>
            <p className="max-w-[28ch] text-sm text-balance text-(--text-secondary)">
              {part.job}
            </p>
          </li>
        ))}
      </ol>
    </section>
  );
}
