import { BookOpenIcon as BookOpen } from "@phosphor-icons/react/BookOpen";
import { CaretDownIcon as CaretDown } from "@phosphor-icons/react/CaretDown";
import type { StaffQuizRow } from "@veolms/contracts";
import type { ReactElement, ReactNode } from "react";

import { panelCardClasses, panelLineClasses, Pairs } from "./PanelParts";
import { QUIZ_STATUS, StatusIcon } from "./quizLook";
import { StatusMenu } from "./StatusMenu";

const factName =
  "w-21 shrink-0 text-[0.8125rem] text-(--muted) max-[780px]:w-19";
const rowClasses =
  "flex min-h-11 w-full min-w-0 items-center gap-2.5 px-3.5 text-left";
const pressClasses =
  "cursor-pointer bg-transparent text-(--text) hover:bg-(--hover) focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--accent)";
const caret = (
  <CaretDown
    size={14}
    aria-hidden="true"
    className="ml-auto shrink-0 text-(--muted)"
  />
);

export function QuizDetails({
  quiz,
  assignmentId,
  canChange,
  onStatus,
  pickLesson,
}: {
  quiz: StaffQuizRow;
  assignmentId: string | undefined;
  canChange: boolean;
  onStatus: (status: "draft" | "published") => void;
  /** For a quiz on several lessons: makes the lesson row open the choice. */
  pickLesson?: (row: ReactElement) => ReactNode;
}) {
  const lesson = quiz.lessons.find(
    (item) => item.assignmentId === assignmentId,
  );
  const status = QUIZ_STATUS[quiz.status].label;
  const name = <span className={factName}>Status</span>;
  const value = (
    <>
      <StatusIcon status={quiz.status} size={18} />
      <b className="text-sm font-semibold">{status}</b>
    </>
  );
  const lessonFacts = (
    <>
      <span className={factName}>Lesson</span>
      <BookOpen
        size={18}
        aria-hidden="true"
        className="shrink-0 text-(--muted)"
      />
      <b
        className="min-w-0 truncate text-sm font-semibold text-(--text)"
        title={lesson?.lessonTitle}
      >
        {lesson?.lessonTitle ?? "Not on a lesson yet"}
      </b>
    </>
  );
  return (
    <div className={panelCardClasses}>
      {canChange && quiz.status !== "archived" ? (
        <StatusMenu
          value={quiz.status}
          onPick={onStatus}
          trigger={
            <button
              type="button"
              aria-label={`Status: ${status}. Change`}
              className={`${rowClasses} border-0 ${pressClasses}`}
            >
              {name}
              <span className="flex min-w-0 items-center gap-2">{value}</span>
              {caret}
            </button>
          }
        />
      ) : (
        <div className={rowClasses}>
          {name}
          <span className="flex min-w-0 items-center gap-2 text-(--text)">
            {value}
          </span>
        </div>
      )}
      {pickLesson ? (
        pickLesson(
          <button
            type="button"
            aria-label={`Lesson: ${lesson?.lessonTitle}. Show another`}
            className={`${rowClasses} border-x-0 border-b-0 ${panelLineClasses} ${pressClasses}`}
          >
            {lessonFacts}
            {caret}
          </button>,
        )
      ) : (
        <div className={`${rowClasses} ${panelLineClasses}`}>{lessonFacts}</div>
      )}
      <div data-ruled="">
        <Pairs
          items={[
            ["Questions", quiz.questionCount],
            ["Pass mark", lesson ? `${lesson.passPercentage}%` : "None"],
            ["Attempts", lesson?.maxAttempts ?? "None"],
            [
              "Time limit",
              lesson?.timeLimitSeconds
                ? `${Math.round(lesson.timeLimitSeconds / 60)} min`
                : "None",
            ],
            ["Required", lesson ? (lesson.required ? "Yes" : "No") : "None"],
            [
              "Changed",
              new Date(quiz.updatedAt).toLocaleDateString(undefined, {
                day: "numeric",
                month: "short",
              }),
            ],
          ]}
        />
      </div>
    </div>
  );
}
