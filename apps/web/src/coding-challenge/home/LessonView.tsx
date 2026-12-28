import type { ChallengeBasicsResponse } from "@veolms/contracts";
import { useLocation, useNavigate } from "react-router";
import {
  getLearningMiniPlayerSnapshot,
  openLearningMiniPlayerSession,
} from "../../learning/player/learningMiniPlayerStore";
import { LessonVideo } from "../video/LessonVideo";
import type { LessonFacts } from "../video/useLessonFacts";
import { challengePath, plural, problemLink } from "../shared/challenge";
import { clock, lessonDay, minutes, type BasicsLesson } from "./challengeModel";
import { ItemList, ItemRow } from "./ItemRow";
import { BELOW } from "./ProblemView";
import { Watch } from "./Watch";

/** A video day of the first course, with its questions. */
export function LessonView({
  slug,
  basics,
  lesson,
  lessons,
  isNow,
  facts,
  chapters,
  previous,
  next,
  onClose,
  onList,
}: {
  /** The challenge. */
  slug: string;
  basics: ChallengeBasicsResponse;
  lesson: BasicsLesson;
  lessons: BasicsLesson[];
  /** The learner's day: its first unsolved question is up next. */
  isNow: boolean;
  facts: ReadonlyMap<string, LessonFacts>;
  chapters: HTMLElement | null;
  previous: string | null;
  next: string | null;
  onClose: () => void;
  onList: () => void;
}) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const go = (to: string | null) =>
    to
      ? () => void navigate(to, { replace: true, state: { fromClimb: true } })
      : undefined;
  const after = lessons[lessons.indexOf(lesson) + 1];
  const day = lessonDay(lesson, lessons);
  const { questions } = lesson;
  const upNext = isNow ? questions.find((one) => !one.passed) : undefined;
  const length = facts.get(lesson.lessonId)?.durationSeconds;
  const courseSlug = basics.course?.slug;
  const inClass = questions.filter((question) => !question.homework);
  const homework = questions.filter((question) => question.homework);
  const video = length ? `${minutes(length)} min video` : "Watch the video";

  const list = (title: string, group: typeof questions) =>
    group.length > 0 && courseSlug ? (
      <ItemList
        title={title}
        note={`${group.filter((one) => one.passed).length} of ${group.length} solved`}
      >
        {group.map((question, index) => (
          <ItemRow
            key={question.assignmentId}
            lead={index + 1}
            title={question.title}
            note={
              question.answerAt === null
                ? null
                : question.passed
                  ? `Video answer at ${clock(question.answerAt)}`
                  : `The video solves it at ${clock(question.answerAt)}`
            }
            level={question.difficulty}
            minutes={question.estimatedMinutes}
            state={
              question.passed ? "done" : question === upNext ? "now" : "open"
            }
            link={problemLink(
              courseSlug,
              question.assignmentId,
              pathname,
              slug,
            )}
          />
        ))}
      </ItemList>
    ) : null;

  return (
    <>
      <Watch
        top={`${day} of ${basics.days}`}
        previous={previous}
        next={next}
        onClose={onClose}
        onList={onList}
        video
      >
        {courseSlug ? (
          <LessonVideo
            courseSlug={courseSlug}
            lessonId={lesson.lessonId}
            title={`${day}. ${lesson.title}`}
            // Back from the small player: it goes on where it was.
            autoPlay={getLearningMiniPlayerSnapshot()?.lessonPath === pathname}
            chaptersPanelHost={chapters}
            onPrevious={go(previous)}
            onNext={go(next)}
            upNext={
              after && {
                lessonId: after.lessonId,
                title: `${lessonDay(after, lessons)}. ${after.title}`,
              }
            }
            onMinimize={(request) => {
              openLearningMiniPlayerSession({
                ...request,
                lessonPath: pathname,
                returnPath: challengePath(slug),
              });
              onClose();
            }}
          />
        ) : null}
      </Watch>
      <div className={BELOW}>
        <div className="grid gap-1">
          <h1
            id="challenge-home-title"
            className="text-xl font-bold tracking-[-0.015em]"
          >
            {day}. {lesson.title}
          </h1>
          <p className="text-[0.9375rem] text-(--text-secondary)">
            {inClass.length > 0
              ? `${video}. Stop it before each answer and try the question yourself first.`
              : `${video}, then ${plural(homework.length, "question")}.`}
          </p>
        </div>
        {list("Class questions", inClass)}
        {list("Homework", homework)}
      </div>
    </>
  );
}
