import type {
  SupportTicketKind,
  SupportTicketStatus,
} from "@veolms/contracts/support";
import { useMemo, useState } from "react";

import type { MultiSelectValue } from "../../components/MultiSelectFilter";
import type { SupportAdminFilters } from "../../services/support";
import { useDebounce } from "../../hooks/useDebounce";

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

/** What to ask the server for, from the filters and the search box. */
export function useSupportFilters(kind: SupportTicketKind) {
  const [filters, setFilters] = useState(() => defaultFilters(kind));
  const [searchInput, setSearchInput] = useState("");
  const search = useDebounce(searchInput.trim(), 300);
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
    searchInput,
    setSearchInput,
    query,
    inUse,
    narrowed: inUse > 0 || Boolean(search),
    clear: () => {
      setFilters(defaultFilters(kind));
      setSearchInput("");
    },
  };
}
