import { ArrowsDownUpIcon as ArrowsDownUp } from "@phosphor-icons/react/ArrowsDownUp";
import { BookOpenIcon as BookOpen } from "@phosphor-icons/react/BookOpen";
import { CircleHalfIcon as CircleHalf } from "@phosphor-icons/react/CircleHalf";
import { ClockIcon as Clock } from "@phosphor-icons/react/Clock";
import { TextAaIcon as TextAa } from "@phosphor-icons/react/TextAa";
import { TrendDownIcon as TrendDown } from "@phosphor-icons/react/TrendDown";
import { UsersIcon as Users } from "@phosphor-icons/react/Users";
import { MagnifyingGlassIcon as MagnifyingGlass } from "@phosphor-icons/react/MagnifyingGlass";
import { XIcon as X } from "@phosphor-icons/react/X";
import type { ComponentType, Ref } from "react";

import { FilterBar, filterControlClasses } from "../../components/FilterBar";
import { FilterWindow, filterLineClasses } from "../../components/FilterWindow";
import {
  MultiSelectFilter,
  type MultiSelectValue,
} from "../../components/MultiSelectFilter";
import {
  SEARCH_SHORTCUT_ARIA_KEYSHORTCUTS,
  SearchShortcutHint,
} from "../../searchShortcut";
import { StudentChoiceFilter } from "../../students/StudentChoiceFilter";
import {
  CourseCover,
  QUIZ_STATUS,
  StatusIcon,
  type QuizCourse,
} from "./quizLook";
import {
  NO_CHOICE,
  QUIZ_SORTS,
  STATUS_CHOICES,
  type StaffQuizFilters,
} from "./useStaffQuizFilters";

/** A fixed width each, so nothing moves when a choice changes; search takes the rest. */
const rowButton =
  "w-30 @min-[56rem]/quiz-bar:w-39.5 min-w-0 text-sm! font-medium! not-data-open:border-[color-mix(in_srgb,var(--accent)_20%,transparent)]! not-data-open:not-hover:bg-[color-mix(in_srgb,var(--surface-strong)_72%,var(--canvas))]! [&>svg:last-child]:hidden";

const lead = (
  FilterIcon: ComponentType<{ size?: number; className?: string }>,
  name?: string,
) => (
  <>
    <FilterIcon
      size={17}
      aria-hidden="true"
      className="shrink-0 text-(--muted)"
    />
    {name ? <span className="shrink-0 font-semibold">{name}</span> : null}
  </>
);

const statusGroups = [
  {
    id: "status",
    options: STATUS_CHOICES.map((status) => ({
      id: status,
      label: QUIZ_STATUS[status].label,
      leading: <StatusIcon status={status} />,
    })),
  },
];
const SORT_ICON = {
  recent: Clock,
  pass: TrendDown,
  tried: Users,
  name: TextAa,
};
const sortOptions = QUIZ_SORTS.map(([id, label]) => {
  const SortIcon = SORT_ICON[id];
  return { id, label, leading: <SortIcon size={18} aria-hidden="true" /> };
});

function chosenText(
  { selected, mode }: MultiSelectValue,
  label: (id: string) => string,
  noun: string,
) {
  if (selected.length === 0) return "";
  const text =
    selected.length === 1 ? label(selected[0]!) : `${selected.length} ${noun}`;
  return mode === "exclude" ? `Except ${text}` : text;
}

interface ControlProps {
  filter: StaffQuizFilters;
  courses: readonly QuizCourse[];
  /** The order by pass rate needs the right to see results. */
  canSeeResults: boolean;
}

function Controls({
  filter,
  courses,
  canSeeResults,
  asLines = false,
}: ControlProps & { asLines?: boolean }) {
  const triggerClassName = asLines ? filterLineClasses : rowButton;
  const courseText = chosenText(
    filter.course,
    (id) => courses.find((course) => course.id === id)?.title ?? "1 course",
    "courses",
  );
  const statusText = chosenText(
    filter.status,
    (id) => QUIZ_STATUS[id as (typeof STATUS_CHOICES)[number]].label,
    "statuses",
  );
  const sortName = QUIZ_SORTS.find(([id]) => id === filter.sort)![1];
  return (
    <>
      <MultiSelectFilter
        name="Courses"
        buttonLabel={courseText || (asLines ? "" : "Courses")}
        buttonLeading={lead(BookOpen, asLines ? "Courses" : undefined)}
        noun="courses"
        groups={[
          {
            id: "courses",
            options: courses.map((course) => ({
              id: course.id,
              label: course.title,
              leading: (
                <CourseCover url={course.thumbnailUrl} className="w-11" />
              ),
            })),
          },
        ]}
        value={filter.course}
        defaultValue={NO_CHOICE}
        onChange={filter.setCourse}
        searchPlaceholder="Search courses..."
        emptyText="No course has a quiz yet."
        triggerClassName={triggerClassName}
      />
      <MultiSelectFilter
        name="Status"
        buttonLabel={statusText || (asLines ? "" : "Status")}
        buttonLeading={lead(CircleHalf, asLines ? "Status" : undefined)}
        noun="statuses"
        groups={statusGroups}
        value={filter.status}
        defaultValue={NO_CHOICE}
        onChange={filter.setStatus}
        triggerClassName={triggerClassName}
      />
      <StudentChoiceFilter
        name="Order"
        note="Showing the selected order"
        buttonText={sortName}
        buttonLeading={lead(ArrowsDownUp, asLines ? "Order" : undefined)}
        options={
          canSeeResults
            ? sortOptions
            : sortOptions.filter(
                // Both of these are made of results.
                (option) => option.id !== "pass" && option.id !== "tried",
              )
        }
        value={filter.sort}
        defaultValue="recent"
        onChange={filter.setSort}
        triggerClassName={
          asLines ? triggerClassName : `${triggerClassName} w-39.5!`
        }
      />
    </>
  );
}

export function StaffQuizFiltersBar({
  ref,
  compact,
  total,
  ...controls
}: ControlProps & {
  ref: Ref<HTMLDivElement>;
  /** One filter button beside the search, as on a phone. */
  compact: boolean;
  total: number | undefined;
}) {
  const { filter } = controls;
  return (
    <FilterBar ref={ref} className="@container/quiz-bar mb-4">
      <div className="flex items-center gap-2.5">
        <label
          className={`${filterControlClasses} @container/search min-w-0 flex-1 basis-0 cursor-text gap-2.5`}
        >
          <MagnifyingGlass
            size={17}
            className="shrink-0 text-(--muted)"
            aria-hidden="true"
          />
          <input
            type="search"
            role="searchbox"
            value={filter.searchBox.text}
            maxLength={200}
            onChange={(event) => filter.searchBox.type(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape" && !event.currentTarget.value)
                event.currentTarget.blur();
            }}
            placeholder="Search quizzes"
            aria-label="Search quizzes"
            aria-keyshortcuts={SEARCH_SHORTCUT_ARIA_KEYSHORTCUTS}
            data-search-shortcut-target
            className="w-full min-w-0 appearance-none border-0 bg-transparent p-0 text-base! text-ellipsis text-(--text) outline-none placeholder:text-(--muted) min-[781px]:text-sm! [&::-webkit-search-cancel-button]:hidden"
          />
          {filter.narrowed && total !== undefined ? (
            <>
              <span
                role="status"
                className="sr-only shrink-0 text-xs whitespace-nowrap text-(--muted) @min-[15rem]/search:not-sr-only"
              >
                {total} found
              </span>
              <button
                type="button"
                onClick={filter.clear}
                aria-label="Clear search and filters"
                title="Clear search and filters"
                className="relative shrink-0 cursor-pointer text-(--muted) after:absolute after:-inset-3 hover:text-(--text)"
              >
                <X size={14} />
              </button>
            </>
          ) : compact || filter.searchBox.text ? null : (
            <span className="hidden @min-[13.5rem]/search:contents">
              <SearchShortcutHint />
            </span>
          )}
        </label>
        {compact ? (
          <FilterWindow
            inUse={filter.inUse}
            of={3}
            showing={
              total === undefined
                ? null
                : `Showing ${total} ${total === 1 ? "quiz" : "quizzes"}`
            }
            onReset={filter.reset}
          >
            <Controls {...controls} asLines />
          </FilterWindow>
        ) : (
          <div className="flex min-w-0 gap-2.5">
            <Controls {...controls} />
          </div>
        )}
      </div>
    </FilterBar>
  );
}
