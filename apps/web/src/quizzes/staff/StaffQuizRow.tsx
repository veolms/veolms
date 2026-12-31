import type { StaffQuizRow as Quiz } from "@veolms/contracts";
import { useEffect, useRef } from "react";

import {
  openRowLineClasses,
  PanelRowArrow,
  PanelRowButton,
} from "../../components/PanelRowButton";
import {
  CourseCover,
  passRate,
  percent,
  QUIZ_STATUS,
  StatusIcon,
  type QuizCourse,
} from "./quizLook";
import { StatusMenu } from "./StatusMenu";

/** The wide list's columns, also the header's. */
export const quizColumns = (results: boolean) =>
  `grid items-center gap-x-3.5 px-5.5 ${
    results
      ? "grid-cols-[5rem_minmax(0,1fr)_6.5rem_3.625rem_4rem_0.9375rem] @min-[860px]/quiz-list:grid-cols-[5rem_minmax(0,1fr)_7.25rem_4.5rem_7.375rem_0.9375rem]"
      : "grid-cols-[5rem_minmax(0,1fr)_7.25rem_0.9375rem]"
  }`;

/** "Course", "Course +1 more", or that it is on no lesson. */
export function courseLine(
  quiz: Quiz,
  courses: ReadonlyMap<string, QuizCourse>,
) {
  const ids = [...new Set(quiz.lessons.map((lesson) => lesson.courseId))];
  const first = ids[0] ? courses.get(ids[0])?.title : undefined;
  if (!first) return "Not on a lesson yet";
  return ids.length > 1 ? `${first} +${ids.length - 1} more` : first;
}

export function StaffQuizRow({
  quiz,
  courses,
  open,
  compact,
  showResults,
  canChange,
  onStatus,
  onOpen,
}: {
  quiz: Quiz;
  courses: ReadonlyMap<string, QuizCourse>;
  open: boolean;
  compact: boolean;
  /** The viewer may see results at all: the list then has their columns. */
  showResults: boolean;
  canChange: boolean;
  onStatus: (status: "draft" | "published") => void;
  onOpen: () => void;
}) {
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (open) ref.current?.scrollIntoView({ block: "nearest" });
  }, [open]);

  const { results } = quiz;
  const rate = results ? passRate(results) : null;
  const low = rate !== null && rate < 50;
  const course = courses.get(quiz.lessons[0]?.courseId ?? "");
  const cover = (
    <CourseCover
      url={course?.thumbnailUrl}
      className={`${compact ? "w-16 self-start" : "w-20"} ${quiz.status === "archived" ? "opacity-50" : ""}`}
    />
  );
  const name = (
    <span className="min-w-0">
      <span className="flex min-w-0 text-[0.9375rem]/5.5 font-semibold text-(--text)">
        <PanelRowButton open={open} onOpen={onOpen}>
          {quiz.title}
        </PanelRowButton>
      </span>
      <span className="block truncate text-sm text-(--muted)">
        {courseLine(quiz, courses)}
      </span>
    </span>
  );
  const label = QUIZ_STATUS[quiz.status].label;
  const statusClasses = `-mx-2 flex min-h-10 min-w-0 items-center gap-1.5 px-2 text-sm! font-medium! ${compact ? "w-28 shrink-0" : ""}`;
  const status =
    canChange && quiz.status !== "archived" ? (
      <StatusMenu
        value={quiz.status}
        onPick={onStatus}
        trigger={
          <button
            type="button"
            aria-label={`Status: ${label}. Change`}
            title="Change status"
            className={`${statusClasses} relative z-1 cursor-pointer rounded-lg border-0 bg-transparent text-left text-(--text) hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-(--accent) data-popup-open:bg-(--hover)`}
          >
            <StatusIcon status={quiz.status} />
            <span className="whitespace-nowrap">{label}</span>
          </button>
        }
      />
    ) : (
      <span className={`${statusClasses} text-(--muted)`}>
        <StatusIcon status={quiz.status} />
        <span className="whitespace-nowrap">{label}</span>
      </span>
    );

  // Not theirs to see is left blank: never a zero or "nobody".
  const none =
    results && rate === null
      ? results.attempted
        ? "No results yet"
        : "Nobody yet"
      : null;
  const bar = (
    <span
      aria-hidden="true"
      className="hidden h-1.5 flex-1 overflow-hidden rounded-full bg-(--surface-strong) @min-[860px]/quiz-list:block"
    >
      <span
        className={`block h-full rounded-full ${low ? "bg-rose-400" : "bg-(--muted)"}`}
        style={{ width: percent(rate ?? 0) }}
      />
    </span>
  );
  const rateText = (
    <b
      className={`w-9.5 font-semibold ${low ? "text-rose-500" : "text-(--text)"}`}
    >
      {percent(rate ?? 0)}
    </b>
  );

  return (
    <li
      ref={ref}
      data-quiz={quiz.id}
      data-open={open ? "" : undefined}
      className={`item-look relative border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] first:border-t-0 ${openRowLineClasses} ${
        compact
          ? "grid grid-cols-[4rem_minmax(0,1fr)] gap-x-3.5 px-3.5 pt-3 pb-1.5"
          : `${quizColumns(showResults)} min-h-19`
      }`}
    >
      {cover}
      {name}
      {compact ? (
        <span className="col-start-2 flex min-w-0 items-center gap-2 text-[0.84375rem]">
          {status}
          {none ? (
            <span className="ml-auto whitespace-nowrap text-(--muted)">
              {none}
            </span>
          ) : rate !== null ? (
            <span className="ml-auto flex items-center gap-1.5 whitespace-nowrap">
              <b
                className={`font-semibold ${low ? "text-rose-500" : "text-(--text)"}`}
              >
                {percent(rate)}
              </b>
              <span className="text-(--muted) max-[350px]:sr-only">passed</span>
            </span>
          ) : null}
        </span>
      ) : (
        <>
          {status}
          {!showResults ? null : none ? (
            <span className="col-span-2 text-sm whitespace-nowrap text-(--muted)">
              {none}
            </span>
          ) : rate !== null ? (
            <>
              <b className="text-sm font-semibold text-(--text)">
                {results!.averageScore === null
                  ? ""
                  : percent(results!.averageScore)}
              </b>
              <span className="flex items-center gap-2.5 text-sm">
                {rateText}
                {bar}
              </span>
            </>
          ) : (
            <span className="col-span-2" />
          )}
          <PanelRowArrow />
        </>
      )}
    </li>
  );
}
