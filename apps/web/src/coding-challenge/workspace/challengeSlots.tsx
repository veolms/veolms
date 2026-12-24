import type { AssignmentChallengeResponse } from "@veolms/contracts";
import { ArrowRightIcon as ArrowRight } from "@phosphor-icons/react/ArrowRight";
import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { InfoIcon as Info } from "@phosphor-icons/react/Info";
import { Link } from "react-router";
import { buttonClassName } from "../../components/Button";
import { practicePath } from "../../coding-practice/lab/practicePaths";
import type { WorkspaceSlots } from "../../coding-practice/learner/CodingWorkspace";
import { FOCUS_RING, HAIRLINE } from "../../coding-practice/shared/ui";
import { FOUND_TONES } from "../shared/tones";
import { Building, Crumbs } from "./ChallengeHeader";
import { challengePath } from "../shared/challenge";
import { PartSwitch } from "./PartSwitch";

export type LabChallenge = NonNullable<
  AssignmentChallengeResponse["challenge"]
>;

const TYPE_NAMES = {
  core: "Core",
  real_world: "Real-world",
  interview: "Interview",
} as const;

/** After the pass of a problem that hid its pattern: what it was. */
function PatternReveal({ challenge }: { challenge: LabChallenge }) {
  const { revealedPattern, pickWasRight, slug } = challenge;
  if (!revealedPattern) return null;
  const Mark = pickWasRight ? CheckCircle : Info;
  return (
    <section
      aria-label="The pattern"
      className={`grid gap-1.5 rounded-xl border p-3 text-sm ${HAIRLINE} ${FOUND_TONES}`}
    >
      <p className="flex items-start gap-2 font-bold text-(--text)">
        <Mark
          size={18}
          weight="fill"
          aria-hidden="true"
          className={`mt-px shrink-0 ${pickWasRight ? "text-(--found)" : "text-(--muted)"}`}
        />
        This problem was {revealedPattern.name}.
      </p>
      {pickWasRight === null ? null : (
        <p className="text-(--text-secondary)">
          {pickWasRight
            ? "You picked it before you solved it."
            : "You picked a different one this time. Your pass still counts; it just does not add to finding this pattern."}
        </p>
      )}
      <Link
        to={challengePath(slug, "patterns")}
        className={`w-fit rounded font-bold text-(--text) underline underline-offset-2 ${FOCUS_RING}`}
      >
        See the pattern map
      </Link>
    </section>
  );
}

/** What a challenge lab adds to the coding workspace. */
export function challengeSlots({
  challenge,
  courseSlug,
  lesson,
  linkState,
}: {
  challenge: LabChallenge;
  courseSlug: string;
  lesson: { passed: boolean };
  /** Carried to the other part, so Back still leads where the learner came from. */
  linkState: unknown;
}): WorkspaceSlots {
  const { item, partOne, partTwo, slug } = challenge;
  const reveal = challenge.revealedPattern ? (
    <PatternReveal challenge={challenge} />
  ) : null;
  const passed = item.state === "passed" || lesson.passed;
  const partTwoNext = partTwo?.open && !partTwo.passed ? partTwo : null;
  return {
    top: (
      <div className={`mb-4 grid gap-3 ${FOUND_TONES}`}>
        <Crumbs challenge={challenge} />
        <Building parts={challenge.parts} />
      </div>
    ),
    meta: (
      <>
        {[
          TYPE_NAMES[item.type],
          item.hidden && !reveal ? "Pattern hidden" : null,
        ].map((text) =>
          text ? (
            <span
              key={text}
              className="text-sm font-semibold text-(--text-secondary)"
            >
              {text}
            </span>
          ) : null,
        )}
      </>
    ),
    intro:
      partOne || partTwo || reveal ? (
        <div className={`mt-3 grid gap-3 ${FOUND_TONES}`}>
          {partOne || partTwo ? (
            <PartSwitch
              challenge={challenge}
              courseSlug={courseSlug}
              passed={passed}
              linkState={linkState}
            />
          ) : null}
          {reveal}
        </div>
      ) : null,
    result: reveal,
    passedAction: (
      <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
        {partTwoNext ? (
          <Link
            to={practicePath(courseSlug, partTwoNext.assignmentId)}
            replace
            state={linkState}
            className={buttonClassName({ className: "h-9" })}
          >
            Part 2: Make it fast
          </Link>
        ) : null}
        <Link
          to={challengePath(slug)}
          className={buttonClassName({
            variant: partTwoNext ? "quiet" : "primary",
            className: "h-9",
          })}
        >
          Next
          <ArrowRight size={16} weight="bold" aria-hidden="true" />
        </Link>
      </div>
    ),
  };
}
