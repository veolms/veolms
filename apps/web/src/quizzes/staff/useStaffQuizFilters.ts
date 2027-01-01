import type { StaffQuizSort } from "@veolms/contracts";
import { useMemo } from "react";

import { fullId, isUuid } from "../../components/addressIds";
import type { MultiSelectValue } from "../../components/MultiSelectFilter";
import {
  ADDRESS_KEYS,
  readSelection,
  useAddressFilters,
  useSearchBox,
  writeSelection,
} from "../../components/useAddressFilters";

export const STATUS_CHOICES = ["published", "draft", "archived"] as const;
export const NO_CHOICE: MultiSelectValue = { selected: [], mode: "include" };
export const QUIZ_SORTS = [
  ["recent", "Newest"],
  ["pass", "Lowest pass rate"],
  ["tried", "Most taken"],
  ["name", "Name (A-Z)"],
] as const satisfies readonly (readonly [StaffQuizSort, string])[];

const ADDRESS_NAMES = [
  ADDRESS_KEYS.search,
  ADDRESS_KEYS.course,
  ADDRESS_KEYS.exceptCourse,
  ADDRESS_KEYS.status,
  ADDRESS_KEYS.exceptStatus,
  ADDRESS_KEYS.sort,
  // Of the open quiz: its section, lesson and student.
  ADDRESS_KEYS.tab,
  "lesson",
  "student",
  // Of its students: the search and the picked results.
  "find",
  "result",
  "xresult",
] as const;

/** The Quizzes page's search, filters and order, kept in the address. */
export function useStaffQuizFilters(returnTo: { path: string; list: string }) {
  const [address, setAddress] = useAddressFilters(ADDRESS_NAMES, returnTo);
  const search = address.q.trim();
  const searchBox = useSearchBox(search, (q) => setAddress({ q }));

  const courseIds = address.course.split(/[.,]/).map(fullId).filter(isUuid);
  const courseKey = courseIds.join(",");
  const course: MultiSelectValue = {
    selected: courseIds,
    mode: address.xc === "1" ? "exclude" : "include",
  };
  const status = readSelection(address.status, address.xs, STATUS_CHOICES);
  const statusKey = status.selected.join(",");
  const sort: StaffQuizSort =
    QUIZ_SORTS.find(([id]) => id === address.sort)?.[0] ?? "recent";

  const params = useMemo(
    () => ({
      search: search.slice(0, 200),
      courseIds: courseKey,
      courseMode: courseKey ? course.mode : undefined,
      statuses: statusKey,
      statusMode: statusKey ? status.mode : undefined,
      sort,
    }),
    [search, courseKey, course.mode, statusKey, status.mode, sort],
  );

  const clearAll = { q: "", course: "", xc: "", status: "", xs: "" };
  return {
    address,
    setAddress,
    searchBox,
    course,
    status,
    sort,
    params,
    narrowed: Boolean(search || courseKey || statusKey),
    /** How many filters stand away from how the page opens. */
    inUse: [courseKey, statusKey, sort !== "recent"].filter(Boolean).length,
    setCourse: (value: MultiSelectValue) => {
      const { chosen, except } = writeSelection(value);
      setAddress({ course: chosen, xc: except });
    },
    setStatus: (value: MultiSelectValue) => {
      const { chosen, except } = writeSelection(value);
      setAddress({ status: chosen, xs: except });
    },
    setSort: (next: StaffQuizSort) =>
      setAddress({ sort: next === "recent" ? "" : next }),
    /** The search and the filters; the order stays. */
    clear: () => {
      searchBox.empty();
      setAddress(clearAll);
    },
    reset: () =>
      setAddress({ course: "", xc: "", status: "", xs: "", sort: "" }),
  };
}

export type StaffQuizFilters = ReturnType<typeof useStaffQuizFilters>;
