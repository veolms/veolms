import { CaretDownIcon as CaretDown } from "@phosphor-icons/react/CaretDown";
import { MagnifyingGlassIcon as MagnifyingGlass } from "@phosphor-icons/react/MagnifyingGlass";
import type { AssignmentAnalytics } from "../../services/quizzes";

import { filterTriggerClasses } from "../../components/FilterDropdown";
import {
  MultiSelectFilter,
  type MultiSelectValue,
} from "../../components/MultiSelectFilter";
import { StudentAvatar } from "../../students/StudentAvatar";
import { FunnelIcon as Funnel } from "@phosphor-icons/react/Funnel";
import { panelCardClasses, panelLineClasses, Nothing } from "./PanelParts";
import { ago, percent, plural, QUIZ_RESULT, ResultIcon } from "./quizLook";

export type QuizStudent = AssignmentAnalytics["students"][number];

export interface StudentFilter {
  search: string;
  result: MultiSelectValue;
}

export function shownStudents(
  students: readonly QuizStudent[],
  { search, result }: StudentFilter,
) {
  const words = search.trim().toLowerCase();
  return students.filter(
    (student) =>
      (result.selected.length === 0 ||
        result.selected.includes(student.status) !==
          (result.mode === "exclude")) &&
      (!words ||
        `${student.studentName} ${student.studentEmail ?? ""}`
          .toLowerCase()
          .includes(words)),
  );
}

const RESULTS = Object.keys(QUIZ_RESULT) as (keyof typeof QUIZ_RESULT)[];

export function QuizStudents({
  students,
  filter,
  onSearch,
  onResult,
  shown,
  onShowMore,
  onOpen,
  onPrepare,
}: {
  students: readonly QuizStudent[];
  filter: StudentFilter;
  onSearch: (search: string) => void;
  onResult: (result: MultiSelectValue) => void;
  /** How many rows show so far. */
  shown: number;
  onShowMore: () => void;
  onOpen: (studentId: string) => void;
  onPrepare: () => void;
}) {
  const found = shownStudents(students, filter);
  const left = found.length - shown;
  const byEmail = students.some((student) => student.studentEmail);
  // Offered only while it would find someone, or is already picked.
  const results = RESULTS.filter(
    (result) =>
      result !== "being_checked" ||
      filter.result.selected.includes(result) ||
      students.some((student) => student.status === result),
  );
  return (
    <>
      <div className="-mb-2 flex gap-2.5">
        <label className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-xl border border-(--border) bg-[color-mix(in_srgb,var(--surface-strong)_72%,var(--canvas))] px-3 focus-within:border-(--accent)">
          <MagnifyingGlass
            size={16}
            aria-hidden="true"
            className="shrink-0 text-(--muted)"
          />
          <input
            type="search"
            value={filter.search}
            onChange={(event) => onSearch(event.target.value)}
            placeholder={byEmail ? "Search by name or email" : "Search by name"}
            aria-label={
              byEmail
                ? "Search students by name or email"
                : "Search students by name"
            }
            className="h-full w-full min-w-0 appearance-none border-0 bg-transparent p-0 text-base! text-ellipsis text-(--text) outline-none min-[781px]:text-sm! [&::-webkit-search-cancel-button]:hidden"
          />
        </label>
        <MultiSelectFilter
          name="Result"
          buttonLabel=""
          buttonLeading={
            <span className="relative">
              <Funnel size={18} aria-hidden="true" />
              {filter.result.selected.length ? (
                <span className="absolute -top-3.5 -right-3.5 grid h-4.5 min-w-4.5 place-items-center rounded-full bg-(--accent) px-1 text-[0.6875rem] font-bold text-(--on-accent)">
                  {filter.result.selected.length}
                </span>
              ) : null}
            </span>
          }
          noun="results"
          groups={[
            {
              id: "result",
              options: results.map((result) => ({
                id: result,
                label: QUIZ_RESULT[result].label,
                leading: <ResultIcon result={result} />,
              })),
            },
          ]}
          value={filter.result}
          defaultValue={{ selected: [], mode: "include" }}
          onChange={onResult}
          triggerClassName={`${filterTriggerClasses} w-11 shrink-0 justify-center px-0! [&>span:not(:first-child)]:hidden [&>svg:last-child]:hidden`}
        />
      </div>
      <div
        className={panelCardClasses}
        onPointerEnter={onPrepare}
        onFocus={onPrepare}
      >
        {found.slice(0, shown).map((student, index) => (
          <button
            key={student.studentId}
            type="button"
            data-student={student.studentId}
            onClick={() => onOpen(student.studentId)}
            className={`flex min-h-18 w-full cursor-pointer items-center gap-3 rounded-none! border-0 bg-transparent py-2.5 pr-4 pl-3.5 text-left text-(--text) hover:bg-(--hover) focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--accent) max-[350px]:px-3 ${index ? panelLineClasses : ""}`}
          >
            <StudentAvatar
              name={student.studentName}
              src={student.avatarUrl}
              size={44}
            />
            <span className="grid min-w-0 flex-1 gap-0.5">
              <b className="truncate text-[0.9375rem]/5.5 font-semibold">
                {student.studentName}
              </b>
              <span className="truncate text-[0.84375rem] text-(--muted)">
                {student.attemptCount
                  ? // A clock alone does not say what it waits for.
                    `${student.status === "being_checked" ? QUIZ_RESULT.being_checked.label : plural(student.attemptCount, "attempt")}${student.lastAttempt ? `, ${ago(student.lastAttempt)}` : ""}`
                  : "Not attempted"}
              </span>
            </span>
            {student.latestMarks && student.latestScore !== null ? (
              <b className="shrink-0 text-[0.9375rem] font-semibold">
                {percent(student.latestScore)}
              </b>
            ) : null}
            {student.attemptCount ? (
              <ResultIcon result={student.status} size={20} />
            ) : null}
          </button>
        ))}
        {found.length === 0 ? (
          <div className="p-4">
            <Nothing>No student fits this.</Nothing>
          </div>
        ) : null}
        {left > 0 ? (
          <button
            type="button"
            onClick={onShowMore}
            className={`flex h-12.5 w-full cursor-pointer items-center justify-center gap-2 rounded-none! border-0 bg-transparent text-sm! font-semibold! text-(--text-secondary) hover:bg-(--hover) ${panelLineClasses}`}
          >
            Show {Math.min(left, 20)} more
            <CaretDown size={14} aria-hidden="true" />
          </button>
        ) : null}
      </div>
    </>
  );
}
