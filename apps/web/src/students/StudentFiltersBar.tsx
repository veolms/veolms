import { useEffect, useState, type Ref } from "react";
import type { Icon } from "@phosphor-icons/react";
import { ArrowsDownUpIcon as ArrowsDownUp } from "@phosphor-icons/react/ArrowsDownUp";
import { BookOpenIcon as BookOpen } from "@phosphor-icons/react/BookOpen";
import { FunnelIcon as Funnel } from "@phosphor-icons/react/Funnel";
import { GraduationCapIcon as GraduationCap } from "@phosphor-icons/react/GraduationCap";
import { MagnifyingGlassIcon as MagnifyingGlass } from "@phosphor-icons/react/MagnifyingGlass";
import { ShoppingBagIcon as ShoppingBag } from "@phosphor-icons/react/ShoppingBag";
import { UsersIcon as Users } from "@phosphor-icons/react/Users";
import { XIcon as X } from "@phosphor-icons/react/X";

import { FilterBar, filterControlClasses } from "../components/FilterBar";
import { FilterDropdown } from "../components/FilterDropdown";
import { MultiSelectFilter } from "../components/MultiSelectFilter";
import { useSidePanelVariant } from "../components/useSidePanelVariant";
import {
  SEARCH_SHORTCUT_ARIA_KEYSHORTCUTS,
  SearchShortcutHint,
} from "../searchShortcut";
import { StudentChoiceFilter } from "./StudentChoiceFilter";
import {
  DEFAULT_STUDENT_FILTERS,
  NO_COURSES,
  studentFiltersInUse,
  studentSortOptions,
  type StudentFilters,
} from "./useStudentsFilter";

/** In a narrow list each filter is a line of the window: its name, its choice, ›. */
const lineClass =
  "h-14! w-full rounded-none! border-0! border-b! border-[color-mix(in_srgb,var(--text)_8%,transparent)]! bg-transparent! px-4! text-sm! hover:bg-(--hover)! focus-visible:-outline-offset-2! [&>span:last-of-type]:ml-auto [&>span:last-of-type]:font-medium [&>span:last-of-type]:text-(--muted) [&>svg:last-child]:ml-0! [&>svg:last-child]:-rotate-90";
/** A fixed width each, so nothing moves when a choice changes; search takes the rest. */
const rowButton =
  "w-43.5 min-w-0 text-sm! font-medium! not-data-open:border-[color-mix(in_srgb,var(--accent)_20%,transparent)]! not-data-open:not-hover:bg-[color-mix(in_srgb,var(--surface-strong)_72%,var(--canvas))]! [&>svg:last-child]:hidden";

const lead = (FilterIcon: Icon, name?: string) => (
  <>
    <FilterIcon
      size={17}
      aria-hidden="true"
      className="shrink-0 text-(--muted)"
    />
    {name ? <span className="shrink-0 font-semibold">{name}</span> : null}
  </>
);

const typeIcon = (TypeIcon: Icon) => (
  <TypeIcon size={17} aria-hidden="true" className="shrink-0 text-(--muted)" />
);
const typeOptions = [
  { id: "all", label: "All students", leading: typeIcon(Users) },
  { id: "free", label: "Free", leading: typeIcon(GraduationCap) },
  { id: "paid", label: "Paid", leading: typeIcon(ShoppingBag) },
] as const;
const sortOptions = studentSortOptions.map(([id, label]) => ({ id, label }));

export interface StudentCourseOption {
  id: string;
  title: string;
}

interface ControlProps {
  filters: StudentFilters;
  onChange: (filters: StudentFilters) => void;
  courses: readonly StudentCourseOption[];
  coursesLoading: boolean;
  onCoursesWanted: () => void;
  /** Whether this person may see who paid. */
  showsType: boolean;
}

function StudentFilterControls({
  filters,
  onChange,
  courses,
  coursesLoading,
  onCoursesWanted,
  showsType,
  asLines = false,
}: ControlProps & { asLines?: boolean }) {
  const { selected, mode } = filters.course;
  const chosen =
    selected.length === 0
      ? ""
      : selected.length === 1
        ? (courses.find((course) => course.id === selected[0])?.title ?? "")
        : `${selected.length} courses`;
  const courseText = chosen && mode === "exclude" ? `Except ${chosen}` : chosen;
  const typeText =
    filters.type === "all" ? "" : filters.type === "paid" ? "Paid" : "Free";
  const [, sortName, reversedName] = studentSortOptions.find(
    ([sort]) => sort === filters.sortBy,
  )!;
  const triggerClassName = asLines ? lineClass : rowButton;
  return (
    <>
      {/* The box around it holds the whole choice for the pointer, and asks
          for the titles as soon as the filter is reached for. */}
      <span
        title={courseText || undefined}
        className="contents"
        onPointerEnter={onCoursesWanted}
        onPointerDownCapture={onCoursesWanted}
        onFocus={onCoursesWanted}
      >
        <MultiSelectFilter
          name="Course"
          buttonLabel={courseText || (asLines ? "" : "Courses")}
          buttonLeading={lead(BookOpen, asLines ? "Courses" : undefined)}
          noun="courses"
          groups={[
            {
              id: "course",
              options: courses.map((course) => ({
                id: course.id,
                label: course.title,
              })),
            },
          ]}
          value={filters.course}
          defaultValue={NO_COURSES}
          onChange={(next) => onChange({ ...filters, course: next })}
          searchPlaceholder="Search courses..."
          isLoading={coursesLoading}
          emptyText="No courses yet."
          triggerClassName={triggerClassName}
        />
      </span>
      {showsType ? (
        <StudentChoiceFilter
          name="Student type"
          note="Paid means they bought a course"
          buttonText={typeText || (asLines ? "" : "Student type")}
          buttonLeading={lead(Users, asLines ? "Student type" : undefined)}
          options={typeOptions}
          value={filters.type}
          defaultValue="all"
          onChange={(type) => onChange({ ...filters, type })}
          triggerClassName={triggerClassName}
        />
      ) : null}
      <StudentChoiceFilter
        name="Sort students"
        note="Showing the selected order"
        buttonText={filters.reverse ? reversedName : sortName}
        buttonLeading={lead(ArrowsDownUp, asLines ? "Sort by" : undefined)}
        options={sortOptions}
        value={filters.sortBy}
        reverse={filters.reverse}
        defaultValue="recent"
        onChange={(sortBy, reverse) =>
          onChange({ ...filters, sortBy, reverse })
        }
        triggerClassName={triggerClassName}
      />
    </>
  );
}

/** The one filter button of a narrow list and the window it opens. */
function StudentFilterWindow({
  matchingCount,
  totalCount,
  ...controls
}: ControlProps & { matchingCount?: number; totalCount?: number }) {
  const [open, setOpen] = useState(false);
  const inUse = studentFiltersInUse(controls.filters);

  // A tap outside puts everything away. The tap itself closes (and applies)
  // the menu on top; the window under it follows once that has happened.
  useEffect(() => {
    if (!open) return undefined;
    let timer = 0;
    const closeFromOutside = (event: MouseEvent) => {
      if (
        event.target instanceof Element &&
        event.target.closest(
          "[data-slot=drawer-popup], [data-slot=popover-content]",
        )
      )
        return;
      timer = window.setTimeout(() => setOpen(false), 0);
    };
    window.addEventListener("click", closeFromOutside, true);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("click", closeFromOutside, true);
    };
  }, [open]);

  return (
    <FilterDropdown
      open={open}
      onOpenChange={setOpen}
      label={inUse > 0 ? `Filters, ${inUse} in use` : "Filters"}
      align="end"
      hideCaret
      triggerClassName="relative w-11 shrink-0 justify-center px-0! not-data-open:border-[color-mix(in_srgb,var(--accent)_20%,transparent)]! not-data-open:not-hover:bg-[color-mix(in_srgb,var(--surface-strong)_72%,var(--canvas))]!"
      contentClassName="w-88"
      trigger={
        <>
          <Funnel size={19} aria-hidden="true" />
          {inUse > 0 ? (
            <span
              aria-hidden="true"
              className="absolute -top-1.5 -right-1.5 grid size-5 place-items-center rounded-full bg-(--accent) text-[0.6875rem] font-bold text-(--on-accent)"
            >
              {inUse}
            </span>
          ) : null}
        </>
      }
    >
      <p
        aria-live="polite"
        className="m-0 min-h-10 border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)] px-4 py-3 text-xs text-(--muted)"
      >
        {matchingCount === undefined || totalCount === undefined
          ? null
          : matchingCount === totalCount
            ? `Showing all ${totalCount} students`
            : `Showing ${matchingCount} of ${totalCount} students`}
      </p>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <StudentFilterControls {...controls} asLines />
      </div>
      <div className="flex items-center gap-2 px-4 py-3">
        <span className="mr-auto text-xs text-(--muted)" aria-live="polite">
          {inUse} of {controls.showsType ? 3 : 2} in use
        </span>
        <button
          type="button"
          onClick={() => controls.onChange(DEFAULT_STUDENT_FILTERS)}
          className="h-9 rounded-lg px-3 text-sm font-semibold text-[color-mix(in_srgb,var(--accent-ink,var(--accent))_55%,var(--text))] hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-(--accent)"
        >
          Reset
        </button>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="h-9 rounded-lg bg-(--accent) px-4 text-sm font-bold text-(--on-accent) hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)"
        >
          Done
        </button>
      </div>
    </FilterDropdown>
  );
}

export function StudentFiltersBar({
  ref,
  compact,
  searchQuery,
  onSearchChange,
  matchingCount,
  totalCount,
  narrowed,
  onClear,
  ...controls
}: ControlProps & {
  ref: Ref<HTMLDivElement>;
  /** One filter button beside the search, as on a phone. */
  compact: boolean;
  searchQuery: string;
  onSearchChange: (query: string) => void;
  /** How many students match, and how many there are. */
  matchingCount?: number;
  totalCount?: number;
  /** A search or a filter is on: the number found shows, with a way out. */
  narrowed: boolean;
  onClear: () => void;
}) {
  const phone = useSidePanelVariant() === "phone";
  return (
    <FilterBar ref={ref}>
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
            id="students-search-input"
            type="text"
            value={searchQuery}
            maxLength={200}
            onChange={(event) => onSearchChange(event.target.value)}
            placeholder="Search students"
            aria-label="Search students"
            aria-keyshortcuts={SEARCH_SHORTCUT_ARIA_KEYSHORTCUTS}
            data-search-shortcut-target
            className="w-full min-w-0 border-0 bg-transparent p-0 text-base! text-(--text) outline-none placeholder:text-(--muted) min-[781px]:text-sm!"
          />
          {narrowed && matchingCount !== undefined ? (
            <>
              <span
                role="status"
                className="shrink-0 text-xs whitespace-nowrap text-(--muted)"
              >
                {matchingCount} found
              </span>
              <button
                type="button"
                onClick={onClear}
                aria-label="Clear search and filters"
                title="Clear search and filters"
                className="relative shrink-0 cursor-pointer text-(--muted) after:absolute after:-inset-3 hover:text-(--text)"
              >
                <X size={14} />
              </button>
            </>
          ) : phone || compact || searchQuery ? null : (
            <span className="hidden @min-[13.5rem]/search:contents">
              <SearchShortcutHint />
            </span>
          )}
        </label>
        {compact ? (
          <StudentFilterWindow
            {...controls}
            matchingCount={matchingCount}
            totalCount={totalCount}
          />
        ) : (
          // Three times the search box's one share: all four are equal.
          <div
            className={`flex min-w-0 basis-0 gap-2.5 ${controls.showsType ? "flex-[3]" : "flex-[2]"}`}
          >
            <StudentFilterControls {...controls} />
          </div>
        )}
      </div>
    </FilterBar>
  );
}
