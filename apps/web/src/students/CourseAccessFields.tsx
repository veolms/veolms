import { useId, useMemo, useState } from "react";
import { LoadError } from "../components/LoadError";
import { useCourses } from "../services/courses";

export const FIELD_CLASS =
  "min-h-11 w-full rounded-xl border-0 bg-[color-mix(in_srgb,var(--surface-strong)_72%,var(--canvas))] px-3 text-sm text-(--text) placeholder-(--muted) shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--text)_12%,transparent)] outline-none transition-shadow focus:shadow-[inset_0_0_0_1px_var(--accent),0_0_0_3px_color-mix(in_srgb,var(--accent)_16%,transparent)] aria-invalid:shadow-[inset_0_0_0_1px_var(--danger)]";

/** Tomorrow, as the `yyyy-mm-dd` an `<input type="date">` takes. */
function tomorrowInputValue(): string {
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  const month = String(tomorrow.getMonth() + 1).padStart(2, "0");
  const day = String(tomorrow.getDate()).padStart(2, "0");
  return `${tomorrow.getFullYear()}-${month}-${day}`;
}

export const NO_END_DATE =
  "Choose the last day of access, or switch Lifetime access on.";

/**
 * The end of the chosen day in the viewer's time zone, as the API takes it.
 * null is lifetime. "" (dated, no day chosen yet) must be refused before it
 * gets here, or it would be read as lifetime.
 */
export function accessEndFromInput(value: string | null): string | null {
  return value ? new Date(`${value}T23:59:59`).toISOString() : null;
}

/**
 * Pick published courses to open for a student, and how long for. Only the
 * published catalogue is offered: the API refuses any other course.
 */
export function CourseAccessFields({
  selectedIds,
  onSelectedIdsChange,
  excludedIds = [],
  accessEnd,
  onAccessEndChange,
  error,
  dateError,
}: {
  selectedIds: readonly string[];
  onSelectedIdsChange: (ids: string[]) => void;
  /** Courses the student already has; left out of the list. */
  excludedIds?: readonly string[];
  /** null for lifetime; else `yyyy-mm-dd`, "" until a day is chosen. */
  accessEnd: string | null;
  onAccessEndChange: (value: string | null) => void;
  error?: string | undefined;
  dateError?: string | undefined;
}) {
  const { data, isLoading, isError, error: loadError, refetch } = useCourses();
  const [search, setSearch] = useState("");
  const baseId = useId();

  const courses = useMemo(() => {
    const excluded = new Set(excludedIds);
    const term = search.trim().toLowerCase();
    return (data?.courses ?? []).filter(
      (course) =>
        !excluded.has(course.id) &&
        (!term || course.title.toLowerCase().includes(term)),
    );
  }, [data?.courses, excludedIds, search]);

  const toggle = (courseId: string) =>
    onSelectedIdsChange(
      selectedIds.includes(courseId)
        ? selectedIds.filter((id) => id !== courseId)
        : [...selectedIds, courseId],
    );

  // Ticks or clears every course the search shows.
  const shownIds = courses.map((course) => course.id);
  const allTicked =
    shownIds.length > 0 && shownIds.every((id) => selectedIds.includes(id));
  const toggleAll = () =>
    onSelectedIdsChange(
      allTicked
        ? selectedIds.filter((id) => !shownIds.includes(id))
        : [...new Set([...selectedIds, ...shownIds])],
    );
  const lifetime = accessEnd === null;

  const errorId = `${baseId}-error`;

  return (
    <>
      <fieldset className="flex min-w-0 flex-col gap-1.5">
        <legend className="mb-1.5 text-xs font-semibold text-(--text-secondary)">
          Courses{" "}
          <span className="font-normal text-(--muted)">
            {selectedIds.length > 0
              ? `(${selectedIds.length} selected)`
              : "(published only)"}
          </span>
        </legend>
        <input
          type="search"
          aria-label="Search courses"
          placeholder="Search courses"
          autoComplete="off"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          className={FIELD_CLASS}
        />
        {courses.length > 1 ? (
          <button
            type="button"
            onClick={toggleAll}
            className="min-h-9 cursor-pointer self-start rounded-lg border-0 bg-transparent px-2.5 text-xs font-semibold text-(--accent-ink,var(--accent)) hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-(--accent)"
          >
            {allTicked ? "Clear all" : "Select all"}
          </button>
        ) : null}
        <div
          className="max-h-52 overflow-y-auto overscroll-contain rounded-xl shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--text)_10%,transparent)]"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
        >
          {isLoading ? (
            <p className="m-0 p-3 text-sm text-(--muted)">Loading courses…</p>
          ) : isError && !data ? (
            <LoadError
              compact
              subject="the courses"
              error={loadError}
              onRetry={() => void refetch()}
            />
          ) : courses.length === 0 ? (
            <p className="m-0 p-3 text-sm text-(--muted)">
              {search ? "No course matches." : "No published course to add."}
            </p>
          ) : (
            <ul className="m-0 list-none p-1">
              {courses.map((course) => (
                <li key={course.id}>
                  <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2.5 py-2 text-sm text-(--text) transition-colors hover:bg-[color-mix(in_srgb,var(--text)_5%,transparent)]">
                    <input
                      type="checkbox"
                      checked={selectedIds.includes(course.id)}
                      onChange={() => toggle(course.id)}
                      className="size-4 shrink-0 accent-(--accent)"
                    />
                    <span className="min-w-0 truncate">{course.title}</span>
                  </label>
                </li>
              ))}
            </ul>
          )}
        </div>
        {error ? (
          <p id={errorId} role="alert" className="m-0 text-xs text-(--danger)">
            {error}
          </p>
        ) : null}
      </fieldset>

      {selectedIds.length > 0 ? (
        <>
          <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3 text-sm font-medium text-(--text)">
            Lifetime access
            <input
              type="checkbox"
              role="switch"
              checked={lifetime}
              onChange={() => onAccessEndChange(lifetime ? "" : null)}
              className="size-4 shrink-0 accent-(--accent)"
            />
          </label>
          {accessEnd === null ? null : (
            <label className="flex flex-col gap-1.5">
              <span className="text-xs font-semibold text-(--text-secondary)">
                Access until
              </span>
              <input
                type="date"
                min={tomorrowInputValue()}
                value={accessEnd}
                onChange={(event) => onAccessEndChange(event.target.value)}
                aria-invalid={dateError ? true : undefined}
                aria-describedby={
                  dateError ? `${baseId}-date-error` : undefined
                }
                className={FIELD_CLASS}
              />
              {dateError ? (
                <span
                  id={`${baseId}-date-error`}
                  role="alert"
                  className="text-xs text-(--danger)"
                >
                  {dateError}
                </span>
              ) : null}
            </label>
          )}
        </>
      ) : null}
    </>
  );
}
