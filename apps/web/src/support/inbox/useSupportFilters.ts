import {
  SUPPORT_SEARCH_MAX,
  type SupportTicketKind,
  type SupportTicketStatus,
} from "@veolms/contracts/support";
import { useCallback, useMemo } from "react";

import { fullId, isUuid } from "../../components/addressIds";
import type { MultiSelectValue } from "../../components/MultiSelectFilter";
import {
  ADDRESS_KEYS,
  readSelection,
  useAddressFilters,
  useSearchBox,
  writeSelection,
} from "../../components/useAddressFilters";
import type { SupportAdminFilters } from "../../services/support";
import { useAuthStore } from "../../store/auth.store";
import {
  FEEDBACK_CATEGORY_ORDER,
  FEEDBACK_STATUS_ORDER,
  PROBLEM_CATEGORY_ORDER,
  PROBLEM_STATUS_ORDER,
  SUPPORT_RATINGS,
} from "../supportCatalog";

export interface SupportListFilters {
  status: MultiSelectValue;
  assignee: MultiSelectValue;
  category: MultiSelectValue;
  rating: MultiSelectValue;
  sort: "newest" | "oldest";
}

export const NOTHING_TICKED: MultiSelectValue = {
  selected: [],
  mode: "include",
};
/** Reports open on what is still to do. */
const ACTIVE: MultiSelectValue = {
  selected: ["open", "in_progress", "waiting"] satisfies SupportTicketStatus[],
  mode: "include",
};

export function defaultFilters(kind: SupportTicketKind): SupportListFilters {
  return {
    status: kind === "problem" ? ACTIVE : NOTHING_TICKED,
    assignee: NOTHING_TICKED,
    category: NOTHING_TICKED,
    rating: NOTHING_TICKED,
    sort: "newest",
  };
}

export const sameChoice = (a: MultiSelectValue, b: MultiSelectValue) =>
  a.selected.join() === b.selected.join() &&
  (a.mode === b.mode || a.selected.length === 0);

/** How many filters are not as the page opens with. */
export function filtersInUse(
  kind: SupportTicketKind,
  filters: SupportListFilters,
): number {
  const usual = defaultFilters(kind);
  return (
    (["status", "assignee", "category", "rating"] as const).filter(
      (field) => !sameChoice(filters[field], usual[field]),
    ).length + (filters.sort === usual.sort ? 0 : 1)
  );
}

const {
  search: SEARCH,
  status: STATUS,
  exceptStatus: EXCEPT_STATUS,
  assignee: ASSIGNEE,
  exceptAssignee: EXCEPT_ASSIGNEE,
  category: CATEGORY,
  exceptCategory: EXCEPT_CATEGORY,
  type: TYPE,
  exceptType: EXCEPT_TYPE,
  rating: RATING,
  exceptRating: EXCEPT_RATING,
  sort: SORT,
} = ADDRESS_KEYS;
const FILTER_KEYS = [
  SEARCH,
  STATUS,
  EXCEPT_STATUS,
  ASSIGNEE,
  EXCEPT_ASSIGNEE,
  CATEGORY,
  EXCEPT_CATEGORY,
  TYPE,
  EXCEPT_TYPE,
  RATING,
  EXCEPT_RATING,
  SORT,
] as const;
const RATING_IDS = SUPPORT_RATINGS.map(({ value }) => String(value));

/** The viewer's own id, as in a link from a colleague, is "Assigned to me". */
function withMe(
  { selected, mode }: MultiSelectValue,
  viewerId: string | undefined,
): MultiSelectValue {
  const ids = selected.map((id) => (id === viewerId ? "me" : id));
  return { selected: [...new Set(ids)], mode };
}

/** The team is loaded later than the address is read: any person's id counts. */
const namedAssignees = (named: string) => [
  "me",
  "none",
  ...named.split(/[.,]/).map(fullId).filter(isUuid),
];

/**
 * The list's filters and search, kept in the address, and what to ask the
 * server for from them.
 */
export function useSupportFilters(kind: SupportTicketKind) {
  const [values, setValues] = useAddressFilters(FILTER_KEYS);
  const viewerId = useAuthStore((state) => state.user?.id);
  const problem = kind === "problem";
  // Feedback calls its categories types.
  const [categoryKey, exceptCategoryKey] = problem
    ? ([CATEGORY, EXCEPT_CATEGORY] as const)
    : ([TYPE, EXCEPT_TYPE] as const);
  const written = JSON.stringify(values);
  const filters = useMemo<SupportListFilters>(() => {
    const at = JSON.parse(written) as typeof values;
    return {
      status: readSelection(
        at[STATUS],
        at[EXCEPT_STATUS],
        problem ? PROBLEM_STATUS_ORDER : FEEDBACK_STATUS_ORDER,
        defaultFilters(kind).status.selected,
      ),
      assignee: withMe(
        readSelection(
          at[ASSIGNEE],
          at[EXCEPT_ASSIGNEE],
          namedAssignees(at[ASSIGNEE]),
        ),
        viewerId,
      ),
      category: readSelection(
        at[categoryKey],
        at[exceptCategoryKey],
        problem ? PROBLEM_CATEGORY_ORDER : FEEDBACK_CATEGORY_ORDER,
      ),
      rating: problem
        ? NOTHING_TICKED
        : readSelection(at[RATING], at[EXCEPT_RATING], RATING_IDS),
      sort: at[SORT] === "-newest" ? "oldest" : "newest",
    };
  }, [written, kind, problem, categoryKey, exceptCategoryKey, viewerId]);
  const setFilters = useCallback(
    (next: SupportListFilters, more: { [SEARCH]?: string } = {}) => {
      const status = writeSelection(
        next.status,
        defaultFilters(kind).status.selected,
      );
      const assignee = writeSelection(next.assignee);
      const category = writeSelection(next.category);
      const rating = writeSelection(next.rating);
      setValues({
        [STATUS]: status.chosen,
        [EXCEPT_STATUS]: status.except,
        [ASSIGNEE]: assignee.chosen,
        [EXCEPT_ASSIGNEE]: assignee.except,
        [categoryKey]: category.chosen,
        [exceptCategoryKey]: category.except,
        [RATING]: rating.chosen,
        [EXCEPT_RATING]: rating.except,
        [SORT]: next.sort === "oldest" ? "-newest" : "",
        ...more,
      });
    },
    [kind, categoryKey, exceptCategoryKey, setValues],
  );
  const search = values[SEARCH].trim().slice(0, SUPPORT_SEARCH_MAX).trim();
  const box = useSearchBox(search, (next) => setValues({ [SEARCH]: next }));
  const query = useMemo<SupportAdminFilters>(() => {
    const { status, assignee, category, rating, sort } = filters;
    return {
      kind,
      sort,
      ...(status.selected.length
        ? { statuses: status.selected.join(), statusMode: status.mode }
        : {}),
      ...(assignee.selected.length
        ? { assignees: assignee.selected.join(), assigneeMode: assignee.mode }
        : {}),
      ...(category.selected.length
        ? { categories: category.selected.join(), categoryMode: category.mode }
        : {}),
      ...(rating.selected.length
        ? { ratings: rating.selected.join(), ratingMode: rating.mode }
        : {}),
      ...(search ? { search } : {}),
    };
  }, [kind, filters, search]);
  const inUse = filtersInUse(kind, filters);
  return {
    filters,
    setFilters,
    searchInput: box.text,
    setSearchInput: box.type,
    query,
    inUse,
    narrowed: inUse > 0 || Boolean(search),
    clear: () => {
      box.empty();
      setFilters(defaultFilters(kind), { [SEARCH]: "" });
    },
  };
}
