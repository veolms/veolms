import { useState } from "react";
import { CaretRightIcon as CaretRight } from "@phosphor-icons/react/CaretRight";
import type { CourseValidationIssue } from "@veolms/contracts";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../../components/ui/popover";
import { STATUS_DOTS } from "../../components/lesson-editor/chips";
import type { CurriculumSectionItem } from "../course-editor/curriculumItems";
import { issueTarget, issuesHoverText, issueWhere } from "./curriculumIssues";

/**
 * The Curriculum header's "N things to fix". Hover says what and where.
 * One problem with a place: a click goes there. Otherwise a click opens the
 * list, each row going to its place; a problem with no place is only read.
 */
export function CurriculumIssuesButton({
  issues,
  sections,
  label,
  onGo,
}: {
  issues: readonly CourseValidationIssue[];
  sections: readonly CurriculumSectionItem[];
  /** The count as the part's list says it ("2 things to fix"). */
  label: string;
  onGo: (target: { sectionId?: string; lessonId?: string }) => void;
}) {
  const [open, setOpen] = useState(false);
  const only = issues.length === 1 ? issueTarget(issues[0]!) : null;
  const className =
    "group/issues inline-flex min-h-6 cursor-pointer items-center gap-1.75 rounded-md text-[0.8125rem] font-semibold whitespace-nowrap text-(--text-secondary) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) max-sm:min-h-11";
  const dot = (
    <span
      aria-hidden="true"
      className={`h-2 w-2 shrink-0 rounded-full ${STATUS_DOTS.changes}`}
    />
  );
  // The dotted rule sits under the words only, not the dot.
  const words = (
    <span className="underline decoration-(--muted) decoration-dotted underline-offset-4 group-hover/issues:decoration-solid">
      {label}
    </span>
  );
  const hover = issuesHoverText(issues, sections);

  if (only) {
    return (
      <button
        type="button"
        title={hover}
        onClick={() => onGo(only)}
        className={className}
      >
        {dot}
        {words}
        <span className="sr-only">: {hover}. Go there</span>
      </button>
    );
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        title={hover}
        className={className}
        aria-label={`${label}. Show the list`}
      >
        {dot}
        {words}
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-[min(24rem,calc(100vw-1rem))] p-1.5"
      >
        <ul className="m-0 flex max-h-72 list-none flex-col overflow-y-auto p-0">
          {issues.map((issue, index) => {
            const target = issueTarget(issue);
            const where = issueWhere(issue, sections);
            const words = (
              <span className="flex min-w-0 flex-1 flex-col text-left">
                {where ? (
                  <span className="text-[0.75rem] font-semibold text-(--le-text-3)">
                    {where}
                  </span>
                ) : null}
                <span className="text-[0.8125rem] leading-snug text-(--text)">
                  {issue.message}
                </span>
              </span>
            );
            return (
              <li key={`${index}-${issue.message}`}>
                {target ? (
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      onGo(target);
                    }}
                    className="flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-(--accent)"
                  >
                    {words}
                    <CaretRight
                      size={14}
                      weight="bold"
                      aria-hidden="true"
                      className="shrink-0 text-(--muted)"
                    />
                  </button>
                ) : (
                  <p className="m-0 flex min-h-11 items-center gap-2 px-2.5 py-1.5">
                    {words}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
