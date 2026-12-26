import { BookOpenIcon as BookOpen } from "@phosphor-icons/react/BookOpen";
import { CaretDownIcon as CaretDown } from "@phosphor-icons/react/CaretDown";
import type { StaffQuizRow } from "@veolms/contracts";

import { panelCardClasses, panelLineClasses, Pairs } from "./PanelParts";
import { QUIZ_STATUS, StatusIcon } from "./quizLook";
import { StatusMenu } from "./StatusMenu";

const factName =
  "w-21 shrink-0 text-[0.8125rem] text-(--muted) max-[780px]:w-19";
const rowClasses =
  "flex min-h-11 w-full min-w-0 items-center gap-2.5 px-3.5 text-left";

export function QuizDetails({
  quiz,
  assignmentId,
  canChange,
  onStatus,
}: {
  quiz: StaffQuizRow;
  assignmentId: string | undefined;
  canChange: boolean;
  onStatus: (status: "draft" | "published") => void;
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
              className={`${rowClasses} cursor-pointer border-0 bg-transparent text-(--text) hover:bg-(--hover) focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--accent)`}
            >
              {name}
              <span className="flex min-w-0 items-center gap-2">{value}</span>
              <CaretDown
                size={14}
                aria-hidden="true"
                className="ml-auto shrink-0 text-(--muted)"
              />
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
      <div className={`${rowClasses} ${panelLineClasses}`}>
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
      </div>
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
