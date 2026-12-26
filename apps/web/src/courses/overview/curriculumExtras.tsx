/**
 * What a page may add to the outline without changing how it looks for the
 * others (the Downloads page does).
 */

import type { ReactNode } from "react";
import type { CourseSection } from "../../learning/courseContent";

export interface CurriculumLessonExtras {
  /** Beside the lesson's row, outside its button. */
  aside?: ReactNode;
  /** Under the lesson's row, outside its button. */
  detail?: ReactNode;
  /** Greyed and not pressable, with "Not on this device". */
  unavailable?: boolean;
  /** Not pressable, for a reason `detail` gives. */
  disabled?: boolean;
  /** Left out of the list; the lessons shown keep their numbers. */
  hidden?: boolean;
}

export interface CurriculumExtras {
  /** Every section listed, with no "Show all" button. */
  showAllSections?: boolean;
  /** Between the heading and the list. */
  toolbar?: ReactNode;
  lesson?: (lessonNumber: number) => CurriculumLessonExtras;
  /** One more fact on a section's line: "3 on this device". */
  sectionFact?: (section: CourseSection) => string | null;
  /** Left out of the list; the sections shown keep their numbers. */
  sectionHidden?: (section: CourseSection) => boolean;
}

/** A lesson's row with what stands beside and under its button. */
export function CurriculumLessonFrame({
  extras,
  detailId,
  children,
}: {
  extras: CurriculumLessonExtras;
  /** Names the line under the row, which describes the lesson's button. */
  detailId: string;
  children: ReactNode;
}) {
  return (
    <div className="group/lesson flex min-w-0 flex-col">
      <div className="flex min-w-0 items-center gap-1">
        <div className="min-w-0 flex-1">{children}</div>
        {extras.aside ? (
          <div className="flex shrink-0 items-center">{extras.aside}</div>
        ) : null}
      </div>
      {extras.unavailable || extras.detail ? (
        <div
          id={detailId}
          className="min-w-0 px-3.5 pt-1 pb-1.5 text-[0.76rem] leading-5 text-(--muted) tabular-nums lg:pl-10"
        >
          {extras.unavailable ? "Not on this device" : extras.detail}
        </div>
      ) : null}
    </div>
  );
}
