import type {
  AssignmentChallengeResponse,
  ChallengeMeResponse,
} from "@veolms/contracts";
import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import type { ReactNode, Ref } from "react";
import { Link } from "react-router";
import { Button, buttonClassName } from "../../components/Button";
import { PracticeMarkdown } from "../../coding-practice/shared/PracticeMarkdown";
import { Meter } from "../shared/bits";
import {
  challengeIcon,
  Glyph,
  HUE_CLASS,
  sectionHue,
} from "../shared/ChallengeIcon";
import { solvePath } from "../shared/challenge";
import { KeyButton, KeyLink } from "../shared/KeyLink";
import { Medal } from "../shared/Medal";
import type { SolvePlan } from "./useSolvePlan";

export type LabChallenge = NonNullable<
  AssignmentChallengeResponse["challenge"]
>;

const ROW =
  "grid items-center gap-3.5 rounded-xl bg-(--surface) px-4 py-3 text-sm text-(--text-secondary)";

/** What the solve brought, and the way on. */
export function SolvedBox({
  headingRef,
  total,
  plan,
  challenge,
  me,
  linkState,
  onBack,
  onCompare,
}: {
  headingRef?: Ref<HTMLHeadingElement>;
  /** How many tests there are; none on a lab that is only marked as done. */
  total: number;
  plan: SolvePlan | null;
  /** Set for a problem of the challenge itself. */
  challenge: LabChallenge | null;
  me: ChallengeMeResponse | undefined;
  /** Carried on, so leaving still leads to where the learner came from. */
  linkState: unknown;
  /** A step back where the way out is the page before this one. */
  onBack: () => void;
  /** Null: there is no answer to compare with. */
  onCompare: (() => void) | null;
}) {
  const partTwo = challenge?.partTwo;
  return (
    <div className="grid gap-3">
      <h3
        ref={headingRef}
        tabIndex={-1}
        className="flex items-center gap-2.25 text-[1.375rem] font-bold tracking-[-0.02em] outline-none"
      >
        <CheckCircle
          size={26}
          weight="fill"
          aria-hidden="true"
          className="text-(--pass)"
        />
        Solved
      </h3>
      <p className="-mt-1.5 text-[0.9375rem] text-(--text-secondary)">
        {[
          total > 1
            ? `All ${total} tests passed.`
            : total === 1
              ? "The test passed."
              : "Marked as done.",
          plan?.done,
          challenge?.solutionViewed
            ? "You opened the answer first, so it does not count for the ranking."
            : null,
        ]
          .filter(Boolean)
          .join(" ")}
      </p>
      {challenge?.revealedPattern ? (
        <PatternRow
          challenge={challenge}
          pattern={challenge.revealedPattern}
          me={me}
        />
      ) : null}
      {challenge && me ? <PartRow challenge={challenge} me={me} /> : null}
      <div className="sticky -bottom-5 -mb-5 flex flex-wrap items-center gap-x-3.5 gap-y-3 bg-(--main-surface) pt-1 pb-4 @max-[47.5rem]:grid @max-[47.5rem]:[&>*]:min-h-12 @max-[47.5rem]:[&>*]:justify-center">
        {plan?.next ? (
          <KeyLink
            to={plan.next.to}
            replace
            state={linkState}
            className="h-auto! min-h-11.5 py-2 text-left"
          >
            Next: {plan.next.title}
          </KeyLink>
        ) : plan ? (
          <KeyButton onClick={onBack}>{plan.back.words}</KeyButton>
        ) : null}
        {partTwo?.open && !partTwo.passed && me ? (
          <Link
            to={solvePath(me.courseSlug, partTwo.assignmentId)}
            replace
            state={linkState}
            className={buttonClassName({
              variant: "helper",
              className: "min-h-11.5 text-[0.9375rem]! font-bold!",
            })}
          >
            Part 2: Make it fast
          </Link>
        ) : null}
        {onCompare ? (
          <Button
            variant="quiet"
            className="min-h-11.5 font-bold!"
            onClick={onCompare}
          >
            Compare with our answer
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function PatternRow({
  challenge,
  pattern,
  me,
}: {
  challenge: LabChallenge;
  pattern: NonNullable<LabChallenge["revealedPattern"]>;
  me: ChallengeMeResponse | undefined;
}) {
  const tile = me?.patterns.tiles.find(({ key }) => key === pattern.key);
  const { pickWasRight, pick } = challenge;
  let words: ReactNode = null;
  if (pickWasRight === false)
    words = (
      <>
        {pick ? `You picked ${pick.name}. ` : null}
        Your solve still counts, only the pattern does not.
      </>
    );
  else if (pickWasRight)
    words = tile?.found
      ? "You named it before you solved it. Pattern found."
      : "You named it before you solved it.";
  return (
    <div className={`${ROW} grid-cols-[2.5rem_minmax(0,1fr)]`}>
      <Medal
        icon={tile?.icon ?? null}
        metal={tile?.found ? "gold" : tile?.finds ? "silver" : null}
        className="h-13"
      />
      <div className="min-w-0">
        <b className="block text-base text-(--text)">
          The pattern was {pattern.name}
        </b>
        {words}
        {pickWasRight === false ? (
          <div className="mt-2 text-(--text) [&_p]:my-0!">
            <b className="block">When to reach for it</b>
            <PracticeMarkdown
              text={pattern.whenToUse}
              label="When to reach for it"
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}

function PartRow({
  challenge,
  me,
}: {
  challenge: LabChallenge;
  me: ChallengeMeResponse;
}) {
  const { day } = challenge;
  const at = me.sections.findIndex(
    (section) => day !== null && day >= section.fromDay && day <= section.toDay,
  );
  const section = me.sections[at];
  if (!section?.part || section.total === 0) return null;
  const hue = sectionHue(
    me.sections
      .filter((one) => one.phaseKey === section.phaseKey)
      .indexOf(section),
  );
  const works = section.passed >= section.total;
  const count = `${section.passed} of ${section.total} problems solved`;
  return (
    <div
      className={`${ROW} grid-cols-[2.5rem_minmax(0,1fr)_minmax(0,11.25rem)] @max-[47.5rem]:grid-cols-[1.875rem_minmax(0,1fr)]`}
    >
      <Glyph
        icon={challengeIcon(section.part.icon)}
        className={`size-7 ${HUE_CLASS[hue]}`}
      />
      <p>
        <b className="block text-base text-(--text)">{section.part.name}</b>
        {works ? `This part of ${challenge.projectName} works now` : count}
      </p>
      <Meter
        share={section.passed / section.total}
        label={count}
        fill={works ? "bg-(--pass)" : "bg-(--gold)"}
        className="@max-[47.5rem]:col-span-2"
      />
    </div>
  );
}
