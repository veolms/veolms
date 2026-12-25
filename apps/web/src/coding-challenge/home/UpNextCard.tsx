import type { ChallengeMeResponse } from "@veolms/contracts";
import { Link } from "react-router";
import { isPassed, plural, shownItems } from "../shared/challenge";
import { ProblemFoot } from "../shared/ProblemFoot";

const ROOM = "px-5.5 py-6 @min-[38rem]:px-10 @min-[38rem]:py-9";
/** The card's one raised area. */
const RAISED_TOP = `bg-[color-mix(in_srgb,var(--text)_5%,transparent)] ${ROOM}`;

/** Why there is no next problem. */
function NothingNext({ me }: { me: ChallengeMeResponse }) {
  const { prerequisite } = me;
  if (prerequisite && !prerequisite.met) {
    if (!prerequisite.courseSlug)
      return (
        <p className={`${RAISED_TOP} text-base text-(--text)`}>
          The course that comes first is not open right now.
        </p>
      );
    return (
      <p className={`${RAISED_TOP} text-base text-(--text)`}>
        Day 1 opens after you solve {plural(prerequisite.needed, "problem")} of{" "}
        <Link
          to={`/courses/${encodeURIComponent(prerequisite.courseSlug)}/overview`}
          className="font-bold text-(--text) underline"
        >
          {prerequisite.courseTitle}
        </Link>
        ; you have solved {prerequisite.passed}.
      </p>
    );
  }
  // A lab that cannot be opened is never required.
  const items = shownItems(me).filter((item) => item.state !== "unavailable");
  const passed = items.filter(isPassed).length;
  return (
    <p className={`${RAISED_TOP} text-xl font-bold text-(--text)`}>
      {items.length === 0
        ? "No problem is available right now."
        : passed === items.length
          ? `All ${plural(passed, "problem")} passed.`
          : `${passed} of ${items.length} problems passed. Nothing else is open right now.`}
    </p>
  );
}

export function UpNextCard({ me }: { me: ChallengeMeResponse }) {
  const { upNext } = me;
  if (!upNext) return <NothingNext me={me} />;
  const { item, partName, stage, stagesInPart, dayLabel } = upNext;
  const place = [
    item.day === null ? null : `Day ${item.day}`,
    dayLabel,
    partName ? `${partName}, stage ${stage} of ${stagesInPart}` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <section
      aria-labelledby="challenge-up-next"
      className={`grid gap-3.5 ${RAISED_TOP}`}
    >
      <p className="text-sm font-bold text-(--text-secondary)">
        Up next · {place}
      </p>
      <h2
        id="challenge-up-next"
        className="max-w-[20ch] text-[clamp(1.75rem,1.2rem+1.8vw,2.5rem)] leading-[1.1] font-bold tracking-[-0.03em] text-balance wrap-anywhere text-(--text)"
      >
        {item.title}
      </h2>
      {item.line ? (
        <p className="max-w-[46ch] text-[1.0625rem] text-(--text-secondary)">
          {item.line}
        </p>
      ) : null}
      <ProblemFoot item={item} courseSlug={me.courseSlug} />
    </section>
  );
}
