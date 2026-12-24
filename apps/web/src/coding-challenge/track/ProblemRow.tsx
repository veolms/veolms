import type { ChallengeItemView, ChallengeMeResponse } from "@veolms/contracts";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { LockSimpleIcon as Lock } from "@phosphor-icons/react/LockSimple";
import { Link, useLocation } from "react-router";
import { FOCUS_RING, HAIRLINE } from "../../coding-practice/shared/ui";
import { canOpen, isPassed, problemLink } from "../shared/challenge";
import { DifficultyChip } from "../shared/DifficultyChip";
import { ProblemFoot } from "../shared/ProblemFoot";

/** The next problem's box, which "Jump to today" goes to. */
export const TODAY_ID = "challenge-today";

const TYPES = {
  core: "Core",
  real_world: "Real-world",
  interview: "Interview",
} as const;

const stateWords = (item: ChallengeItemView) =>
  isPassed(item)
    ? "Passed"
    : item.state === "locked"
      ? "Locked"
      : item.state === "unavailable"
        ? "Not available"
        : "Open";

function Line({ item }: { item: ChallengeItemView }) {
  return item.line ? (
    <p className="max-w-[60ch] text-base text-(--text-secondary)">
      {item.line}
    </p>
  ) : null;
}

function Facts({ item }: { item: ChallengeItemView }) {
  return (
    <p className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm font-semibold text-(--text-secondary)">
      <DifficultyChip difficulty={item.difficulty} />
      <span>{TYPES[item.type]}</span>
      {item.hidden && !item.pattern ? <span>Pattern hidden</span> : null}
      {item.waitingFor ? (
        <span>This opens when “{item.waitingFor.title}” passes.</span>
      ) : null}
    </p>
  );
}

export function ProblemRow({
  me,
  item,
}: {
  me: ChallengeMeResponse;
  item: ChallengeItemView;
}) {
  const location = useLocation();
  const link = problemLink(me.courseSlug, item.assignmentId, location.pathname);
  const next = me.upNext;

  if (next?.item.assignmentId === item.assignmentId) {
    return (
      <li
        id={TODAY_ID}
        tabIndex={-1}
        className={`grid gap-2.5 rounded-xl border bg-[color-mix(in_srgb,var(--text)_5%,transparent)] p-5 @min-[30rem]:p-7 ${HAIRLINE} ${FOCUS_RING}`}
      >
        <p className="text-sm font-bold text-(--text-secondary)">
          {item.day === me.dayNumber ? "Today" : "Up next"}
          {next.stage ? ` · Stage ${next.stage} of ${next.stagesInPart}` : ""}
        </p>
        <h4 className="text-xl font-bold tracking-[-0.02em] text-balance wrap-anywhere text-(--text)">
          {item.title}
        </h4>
        <Line item={item} />
        <ProblemFoot item={item} courseSlug={me.courseSlug} />
      </li>
    );
  }

  const passed = isPassed(item);
  return (
    <li className="grid grid-cols-[1.5rem_minmax(0,1fr)] items-start gap-x-3">
      <span
        aria-hidden="true"
        className={`grid h-6 place-items-center ${passed ? "text-(--code-pass)" : "text-(--muted)"}`}
      >
        {passed ? (
          <Check size={18} weight="bold" />
        ) : canOpen(item) ? (
          <i className="size-3.5 rounded-full border-2 border-[color-mix(in_srgb,var(--text)_34%,transparent)]" />
        ) : (
          <Lock size={18} />
        )}
      </span>
      <div className="grid min-w-0 gap-1.5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
          <h4 className="min-w-0 text-base font-bold wrap-anywhere">
            {canOpen(item) ? (
              <Link
                {...link}
                className={`rounded-sm text-(--text) underline decoration-[color-mix(in_srgb,var(--text)_30%,transparent)] underline-offset-4 hover:decoration-current ${FOCUS_RING}`}
              >
                {item.title}
              </Link>
            ) : (
              <span className="text-(--text-secondary)">{item.title}</span>
            )}
          </h4>
          <span
            className={`text-sm font-bold ${passed ? "text-(--code-pass)" : "text-(--muted)"}`}
          >
            {stateWords(item)}
          </span>
        </div>
        <Line item={item} />
        <Facts item={item} />
      </div>
    </li>
  );
}
