import { BookOpenIcon as BookOpen } from "@phosphor-icons/react/BookOpen";
import { ChartBarIcon as ChartBar } from "@phosphor-icons/react/ChartBar";
import { ToteIcon as Tote } from "@phosphor-icons/react/Tote";
import { UsersIcon as Users } from "@phosphor-icons/react/Users";

import { filterControlClasses } from "../components/FilterBar";
import { StatBoxes } from "../components/StatBoxes";
import { StudentsTableSkeleton } from "./StudentsTableSkeleton";

const STATS = [
  ["Total Learners", Users],
  ["Paid Learners", Tote],
  ["Total Enrollments", BookOpen],
  ["Avg Completion", ChartBar],
] as const;

/**
 * The Students page before its code is there: heading, numbers and search
 * where the page puts them, so the list does not jump down under them as they
 * arrive. In grey, since the icons' own colours are the person's choice.
 */
export function StudentsPageSkeleton() {
  return (
    <div
      className="@container/students-page flex w-full min-w-0 flex-col"
      role="status"
      aria-label="Loading students"
    >
      <div aria-hidden="true" className="contents">
        <div className="mb-4 flex flex-col gap-1.5">
          <div className="flex min-h-11 items-center gap-3 text-[clamp(1.8rem,2.4vw,2.15rem)] leading-tight font-bold tracking-[-0.035em] text-(--text) @max-[340px]/students-page:gap-2 @max-[340px]/students-page:text-2xl">
            <Users
              size={32}
              weight="fill"
              className="shrink-0 text-(--muted) @max-[340px]/students-page:size-6"
            />
            Students
          </div>
          <p className="m-0 text-[0.88rem] leading-6 text-(--muted) @max-[640px]/students-page:hidden">
            Review learners, access, and progress across your academy.
          </p>
        </div>
        <StatBoxes
          stats={STATS.map(([label, icon]) => ({
            label,
            value: undefined,
            icon,
            color: "var(--muted)",
          }))}
        />
        <div className={`${filterControlClasses} mb-4`} />
        <StudentsTableSkeleton />
      </div>
    </div>
  );
}
