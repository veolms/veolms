import type { ChallengeItemView, ChallengeMeResponse } from "@veolms/contracts";
import { LockSimpleIcon as Lock } from "@phosphor-icons/react/LockSimple";
import { SealQuestionIcon as SealQuestion } from "@phosphor-icons/react/SealQuestion";
import { Link, useLocation } from "react-router";
import { buttonClassName } from "../../components/Button";
import { QuestionPosts } from "../posts/QuestionPosts";
import { Brick, Facts } from "../shared/bits";
import { challengeIcon } from "../shared/ChallengeIcon";
import { canOpen, isPassed, problemLink } from "../shared/challenge";
import { KeyLink } from "../shared/KeyLink";
import { dayProblems, LEVELS } from "./challengeModel";
import { MockStart } from "./UpNext";
import { Watch, WATCH_META, WATCH_TITLE } from "./Watch";

/** "Day 11, problem 2 of 4" */
function placeWords(me: ChallengeMeResponse, item: ChallengeItemView) {
  if (item.partOneAssignmentId) return `Day ${item.day}, part 2`;
  const problems = dayProblems(me, item.day);
  const at = problems.findIndex(
    (one) => one.assignmentId === item.assignmentId,
  );
  return `Day ${item.day}, problem ${at + 1} of ${problems.length}`;
}

/** One problem before it is started: what it is, what it adds, its posts. */
export function ProblemView({
  me,
  item,
  gate,
  previous,
  next,
  onClose,
  onList,
}: {
  me: ChallengeMeResponse;
  item: ChallengeItemView;
  /** Why its whole stage is closed. */
  gate: string | null;
  previous: string | null;
  next: string | null;
  onClose: () => void;
  onList: () => void;
}) {
  const { pathname } = useLocation();
  const open = canOpen(item);
  const passed = isPassed(item);
  const unnamed = item.hidden && !item.pattern;
  const section = me.sections.find(
    ({ fromDay, toDay }) => item.day! >= fromDay && item.day! <= toDay,
  );
  const project = me.phases.find(
    (phase) => phase.key === section?.phaseKey,
  )?.project;
  // The part it builds, which a review problem has none of.
  const part = me.parts.find((one) =>
    one.stages.some((stage) =>
      stage.items.some((other) => other.assignmentId === item.assignmentId),
    ),
  );
  const link = problemLink(me.courseSlug, item.assignmentId, pathname);
  const mockWaits =
    me.mock && !me.mock.startedAt && me.mock.day === item.day && !passed;

  return (
    <>
      <Watch
        top={placeWords(me, item)}
        previous={previous}
        next={next}
        onClose={onClose}
        onList={onList}
      >
        <Brick
          size="lg"
          icon={
            unnamed
              ? SealQuestion
              : challengeIcon(
                  me.patterns.tiles.find(({ key }) => key === item.pattern?.key)
                    ?.icon,
                )
          }
          tone={passed ? "done" : open ? "now" : "wait"}
        />
        <h1 id="challenge-home-title" className={WATCH_TITLE}>
          {item.title}
        </h1>
        {item.line ? (
          <p className="text-base text-(--text-secondary)">{item.line}</p>
        ) : null}
        <Facts
          className={WATCH_META}
          facts={[
            `${item.estimatedMinutes} min`,
            LEVELS[item.difficulty],
            unnamed ? "Name the pattern first" : item.pattern?.name,
          ]}
        />
        <div className="mt-2">
          {!open ? (
            <p className="flex items-center gap-2 text-sm font-semibold text-(--soft)">
              <Lock size={17} weight="fill" aria-hidden="true" />
              {item.state === "unavailable"
                ? "Not available right now"
                : (gate ??
                  (item.waitingFor
                    ? `Opens after you solve “${item.waitingFor.title}”`
                    : "Opens later"))}
            </p>
          ) : passed ? (
            <Link
              {...link}
              className={buttonClassName({
                variant: "helper",
                className: "h-11!",
              })}
            >
              Open again
            </Link>
          ) : mockWaits ? null : (
            <KeyLink {...link}>Start problem</KeyLink>
          )}
        </div>
      </Watch>
      <div className={BELOW}>
        {open && mockWaits ? <MockStart me={me} mock={me.mock!} /> : null}
        <div className="grid gap-1">
          <h2 className="text-[1.0625rem] font-bold">
            {part
              ? `Adds to the ${part.name.toLowerCase()}`
              : "Mixes what you learned so far"}
          </h2>
          <p className="text-[0.9375rem] text-(--text-secondary)">
            {part
              ? part.job
              : project
                ? `It adds no new part to ${project.name}.`
                : null}
          </p>
        </div>
        <QuestionPosts assignmentId={item.assignmentId} />
      </div>
    </>
  );
}

/** What stands under the stage. */
export const BELOW =
  "mx-auto grid w-full max-w-260 grid-cols-[minmax(0,1fr)] gap-5.5 p-5.5 @max-[37.5rem]:gap-4.5 @max-[37.5rem]:px-4 @max-[37.5rem]:py-3.75";
