import type {
  ChallengeBasicsResponse,
  ChallengeMeResponse,
} from "@veolms/contracts";
import type { Icon } from "@phosphor-icons/react";
import { ClockIcon as Clock } from "@phosphor-icons/react/Clock";
import { MonitorPlayIcon as MonitorPlay } from "@phosphor-icons/react/MonitorPlay";
import { SealQuestionIcon as SealQuestion } from "@phosphor-icons/react/SealQuestion";
import { TimerIcon as Timer } from "@phosphor-icons/react/Timer";
import type { ReactNode } from "react";
import { useLocation, useNavigate } from "react-router";
import { Button } from "../../components/Button";
import { ElevatedCard } from "../../components/ElevatedCard";
import { LESSON_CARD_ACTIVE_SURFACE } from "../../learning/lessonCardSurfaces";
import { getApiError } from "../../lib/api-error";
import { cn } from "../../lib/utils";
import { useStartMock } from "../../services/coding-challenge";
import type { LessonFacts } from "../video/useLessonFacts";
import { Brick, Facts, Segments } from "../shared/bits";
import { challengeIcon } from "../shared/ChallengeIcon";
import { KeyLink } from "../shared/KeyLink";
import { problemLink, viewPath } from "../shared/challenge";
import { MinutesLeft } from "../shared/MinutesLeft";
import {
  clock,
  dayProblems,
  lessonDay,
  LEVELS,
  minutes,
  type BasicsLesson,
} from "./challengeModel";

function UpBox({
  icon,
  small,
  title,
  text,
  action,
}: {
  icon: Icon;
  small: ReactNode;
  title: string;
  text: ReactNode;
  action: ReactNode;
}) {
  return (
    <section
      aria-label="Up next"
      className={`grid grid-cols-[4.75rem_minmax(0,1fr)_auto] items-center gap-x-5 gap-y-3.5 rounded-2xl p-4.5 ${LESSON_CARD_ACTIVE_SURFACE} @max-[37.5rem]:grid-cols-[3.25rem_minmax(0,1fr)] @max-[37.5rem]:items-start @max-[37.5rem]:gap-x-3.5 @max-[37.5rem]:p-3.5`}
    >
      <Brick icon={icon} tone="now" />
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1">
        <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm font-semibold text-(--soft)">
          {small}
        </p>
        <h2 className="text-[1.375rem] leading-tight font-bold tracking-[-0.015em] @max-[37.5rem]:text-lg">
          {title}
        </h2>
        <p className="text-[0.9375rem] text-(--text-secondary)">{text}</p>
      </div>
      <div className="grid justify-items-center gap-2 @max-[37.5rem]:col-span-2 @max-[37.5rem]:[&_a]:w-full @max-[37.5rem]:[&_button]:w-full @max-[37.5rem]:justify-items-stretch">
        {action}
      </div>
    </section>
  );
}

const META =
  "flex items-center justify-center gap-1.5 text-sm font-medium text-(--soft) [&>svg]:size-4 [&>svg]:shrink-0";

/** The next problem, or the start of a timed day. */
export function UpNextProblem({
  me,
  today,
}: {
  me: ChallengeMeResponse;
  /** The day being worked on. */
  today: number;
}) {
  const { pathname } = useLocation();
  const { upNext, mock } = me;
  if (!upNext) return null;
  const { item } = upNext;
  const problems = dayProblems(me, item.day);
  const at = problems.findIndex(
    (one) => one.assignmentId === item.assignmentId,
  );
  if (mock && !mock.startedAt) return <MockStart me={me} mock={mock} />;
  return (
    <UpBox
      icon={
        item.hidden && !item.pattern
          ? SealQuestion
          : challengeIcon(
              me.patterns.tiles.find((tile) => tile.key === item.pattern?.key)
                ?.icon,
            )
      }
      small={
        item.day === today ? (
          <>
            <Segments
              states={problems.map((one) =>
                one.state === "passed"
                  ? "done"
                  : one.assignmentId === item.assignmentId
                    ? "now"
                    : "open",
              )}
            />
            {at < 0
              ? "Part 2: Make it fast"
              : `Problem ${at + 1} of ${problems.length} today`}
            {mock?.endsAt ? <MinutesLeft endsAt={mock.endsAt} /> : null}
          </>
        ) : (
          `Next up, Day ${item.day}`
        )
      }
      title={item.title}
      text={item.line}
      action={
        <>
          <KeyLink {...problemLink(me.courseSlug, item.assignmentId, pathname)}>
            Start problem
          </KeyLink>
          <p className={META}>
            <Clock aria-hidden="true" />
            <Facts
              facts={[`${item.estimatedMinutes} min`, LEVELS[item.difficulty]]}
            />
          </p>
        </>
      }
    />
  );
}

/** A timed day opens with its clock, which starts once. */
export function MockStart({
  me,
  mock,
}: {
  me: ChallengeMeResponse;
  mock: NonNullable<ChallengeMeResponse["mock"]>;
}) {
  const start = useStartMock(me.slug, mock.day);
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const problems = dayProblems(me, mock.day);
  const first = me.upNext?.item.assignmentId;
  return (
    <UpBox
      icon={Timer}
      small={`Day ${mock.day}, timed`}
      title={me.upNext?.dayLabel ?? "Practice interview"}
      text={`${problems.length} problems in ${mock.minutes} minutes. The clock starts when you press Start and does not stop, so pick a quiet time.`}
      action={
        <>
          <Button
            className="h-11.5! px-5! text-base! font-bold!"
            disabled={start.isPending}
            onClick={() =>
              start.mutate(undefined, {
                onSuccess: () => {
                  if (!first) return;
                  const { to, state } = problemLink(
                    me.courseSlug,
                    first,
                    pathname,
                  );
                  void navigate(to, { state });
                },
              })
            }
          >
            Start the clock
          </Button>
          <p
            role={start.error ? "alert" : undefined}
            className={cn(META, start.error && "text-rose-500")}
          >
            {start.error ? (
              getApiError(start.error).message
            ) : (
              <>
                <Clock aria-hidden="true" />
                {mock.minutes} min
              </>
            )}
          </p>
        </>
      }
    />
  );
}

/** The next video day of the first course. */
export function UpNextLesson({
  slug,
  basics,
  lesson,
  lessons,
  facts,
}: {
  slug: string;
  basics: ChallengeBasicsResponse;
  lesson: BasicsLesson;
  lessons: BasicsLesson[];
  facts: ReadonlyMap<string, LessonFacts>;
}) {
  const day = lessonDay(lesson, lessons);
  const { questions } = lesson;
  const next = questions.find((question) => !question.passed);
  const length = facts.get(lesson.lessonId)?.durationSeconds;
  const group = basics.groups.find((one) => one.lessons.includes(lesson));
  return (
    <UpBox
      icon={challengeIcon(group?.icon)}
      small={
        <>
          <Segments
            states={questions.map((question) =>
              question.passed ? "done" : question === next ? "now" : "open",
            )}
          />
          {questions.filter((question) => question.passed).length} of{" "}
          {questions.length} solved
        </>
      }
      title={`${day}. ${lesson.title}`}
      text={
        next
          ? `Next: ${next.title}.${
              next.answerAt
                ? ` The video solves it at ${clock(next.answerAt)}, so try it first.`
                : ""
            }`
          : null
      }
      action={
        <>
          <KeyLink
            to={viewPath(slug, "video", lesson.lessonId)}
            state={{ fromClimb: true }}
          >
            {questions.some((question) => question.passed)
              ? `Continue ${day}`
              : `Start ${day}`}
          </KeyLink>
          {length ? (
            <p className={META}>
              <MonitorPlay aria-hidden="true" />
              {minutes(length)} min video
            </p>
          ) : null}
        </>
      }
    />
  );
}

/** One line of news with a way on: a closed stage, the quick check. */
export function NoticeBox({
  icon: Mark,
  iconClass = "text-(--muted)",
  title,
  children,
  action,
}: {
  icon: Icon;
  iconClass?: string;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <ElevatedCard
      aria-label={title}
      className="flex flex-wrap items-center gap-x-4 gap-y-3 px-5 py-4.5 @max-[37.5rem]:px-4 [&>a]:font-bold! [&>button]:font-bold! @max-[37.5rem]:[&>a]:w-full @max-[37.5rem]:[&>button]:w-full"
    >
      <Mark
        size={28}
        weight="fill"
        aria-hidden="true"
        className={cn("shrink-0", iconClass)}
      />
      <div className="min-w-0 flex-1 basis-60">
        <h2 className="text-[1.0625rem] font-bold">{title}</h2>
        <div className="text-sm text-(--soft)">{children}</div>
      </div>
      {action}
    </ElevatedCard>
  );
}
