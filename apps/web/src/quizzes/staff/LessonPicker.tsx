import { CaretDownIcon as CaretDown } from "@phosphor-icons/react/CaretDown";
import type { StaffQuizRow } from "@veolms/contracts";
import type { ReactElement } from "react";

import { TaskMenu } from "../../tasks/TaskMenu";
import { panelCardClasses } from "./PanelParts";
import type { QuizCourse } from "./quizLook";

/** For a quiz on several lessons: which lesson's facts and results show. */
export function LessonPicker({
  quiz,
  courses,
  assignmentId,
  onPick,
  trigger,
}: {
  quiz: StaffQuizRow;
  courses: ReadonlyMap<string, QuizCourse>;
  assignmentId: string;
  onPick: (assignmentId: string) => void;
  /** What opens the menu, where the caller has its own lesson row. */
  trigger?: ReactElement;
}) {
  const chosen = quiz.lessons.find(
    (lesson) => lesson.assignmentId === assignmentId,
  );
  return (
    <TaskMenu
      heading={`On ${quiz.lessons.length} lessons`}
      value={assignmentId}
      options={quiz.lessons.map((lesson) => ({
        value: lesson.assignmentId,
        label: lesson.lessonTitle,
        note: courses.get(lesson.courseId)?.title,
      }))}
      onPick={onPick}
      trigger={
        trigger ?? (
          <button
            type="button"
            aria-label={`Lesson: ${chosen?.lessonTitle}. Show another`}
            className={`flex min-h-11 w-full min-w-0 cursor-pointer items-center gap-3 border-0 px-3.5 text-left text-(--text) hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-(--accent) ${panelCardClasses}`}
          >
            <span className="text-[0.8125rem] text-(--muted)">Lesson</span>
            <b className="ml-auto min-w-0 truncate text-sm font-semibold">
              {chosen?.lessonTitle}
            </b>
            <CaretDown size={14} aria-hidden="true" className="shrink-0" />
          </button>
        )
      }
    />
  );
}
