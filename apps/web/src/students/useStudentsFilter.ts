import { MAX_STUDENT_COURSES, type StudentListParams } from "@veolms/contracts";

import { fullId, isUuid } from "../components/addressIds";
import type { MultiSelectValue } from "../components/MultiSelectFilter";
import {
  ADDRESS_KEYS,
  readSelection,
  useAddressFilters,
  useSearchBox,
  writeSelection,
} from "../components/useAddressFilters";

/** Each order: what its button says, and what it says turned round. */
export const studentSortOptions = [
  ["recent", "Recently Joined", "Joined First"],
  ["enrolled", "Recently Enrolled", "Enrolled First"],
  ["name", "Name (A-Z)", "Name (Z-A)"],
  ["courses", "Most Courses", "Fewest Courses"],
  ["progress", "Highest Progress", "Lowest Progress"],
] as const;
export type StudentSort = (typeof studentSortOptions)[number][0];
export type StudentType = "all" | "free" | "paid" | "deactivated";

export interface StudentFilters {
  course: MultiSelectValue;
  type: StudentType;
  sortBy: StudentSort;
  reverse: boolean;
}

export const NO_COURSES: MultiSelectValue = { selected: [], mode: "include" };
export const DEFAULT_STUDENT_FILTERS: StudentFilters = {
  course: NO_COURSES,
  type: "all",
  sortBy: "recent",
  reverse: false,
};

/** How many of the three (courses, type, order) are not as they start. */
export const studentFiltersInUse = (filters: StudentFilters) =>
  Number(filters.course.selected.length > 0) +
  Number(filters.type !== "all") +
  Number(filters.sortBy !== "recent" || filters.reverse);

const ADDRESS_NAMES = [
  ADDRESS_KEYS.search,
  ADDRESS_KEYS.course,
  ADDRESS_KEYS.exceptCourse,
  ADDRESS_KEYS.type,
  ADDRESS_KEYS.sort,
] as const;

export function useStudentsFilter({
  openUsername,
  courseIds,
  showsType,
  showsDeactivated,
}: {
  openUsername: string | null;
  /** The courses that can be chosen; undefined until they are known. */
  courseIds: readonly string[] | undefined;
  /** Whether this person may see who paid. */
  showsType: boolean;
  /** Whether this person may see and restore deactivated accounts. */
  showsDeactivated: boolean;
}) {
  // Search, courses, type and order are kept in the address: Back, a reload, a
  // shared link and the menu bring the same list back.
  const [address, setAddress] = useAddressFilters(ADDRESS_NAMES, {
    path: openUsername
      ? `/students/${encodeURIComponent(openUsername)}`
      : "/students",
    list: "/students",
  });
  // An id that is none of the filter's own options filters nothing. Until the
  // options are here, the address is believed.
  const known =
    courseIds ?? address.course.split(/[.,]/).map(fullId).filter(isUuid);
  const reversed = address.sort.startsWith("-");
  const sort = reversed ? address.sort.slice(1) : address.sort;
  const sortBy = studentSortOptions.find(([id]) => id === sort)?.[0];
  const chosen = readSelection(address.course, address.xc, known);
  // The server takes no more: the first of them are used, and the page says so.
  const tooManyCourses = chosen.selected.length > MAX_STUDENT_COURSES;
  const filters: StudentFilters = {
    course: tooManyCourses
      ? { ...chosen, selected: chosen.selected.slice(0, MAX_STUDENT_COURSES) }
      : chosen,
    type:
      (showsType && (address.type === "free" || address.type === "paid")) ||
      (showsDeactivated && address.type === "deactivated")
        ? address.type
        : "all",
    sortBy: sortBy ?? "recent",
    reverse: Boolean(sortBy && reversed),
  };
  const search = address.q.trim();
  const searchBox = useSearchBox(search, (q) => setAddress({ q }));

  const courses = filters.course.selected.join();
  const excluding = courses !== "" && filters.course.mode === "exclude";
  const cleanSearch = search.replace(/^@+/, "").trim();
  const query: Omit<StudentListParams, "cursor"> = {
    search: cleanSearch || undefined,
    courseIds: courses || undefined,
    courseMode: excluding ? "exclude" : undefined,
    ...(filters.type === "deactivated"
      ? { status: "deactivated" as const }
      : { studentType: filters.type === "all" ? undefined : filters.type }),
    sortBy: filters.sortBy,
    reverse: filters.reverse ? "true" : undefined,
    limit: 50,
  };

  const write = ({ course, type, sortBy, reverse }: StudentFilters) => {
    const { chosen, except } = writeSelection(course);
    return {
      course: chosen,
      xc: except,
      type: type === "all" ? "" : type,
      sort: reverse ? `-${sortBy}` : sortBy === "recent" ? "" : sortBy,
    };
  };

  return {
    filters,
    query,
    tooManyCourses,
    search: searchBox.text,
    setSearch: searchBox.type,
    // Only what differs: another filter set a moment ago is not here yet.
    setFilters: (next: StudentFilters) => {
      const before = write(filters);
      setAddress(
        Object.fromEntries(
          Object.entries(write(next)).filter(
            ([name, value]) => value !== before[name as keyof typeof before],
          ),
        ),
      );
    },
    clearAll: () => {
      searchBox.empty();
      setAddress({ q: "", ...write(DEFAULT_STUDENT_FILTERS) });
    },
    /** Whether the list is narrowed: a search, a filter, or only the enrolled. */
    narrowed:
      search !== "" ||
      courses !== "" ||
      filters.type !== "all" ||
      filters.sortBy === "enrolled",
  };
}
