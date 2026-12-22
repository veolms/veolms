import type { Dispatch, SetStateAction } from "react";

import { ListFilters } from "../../components/ListFilters";
import type {
  LinkFilters,
  LinkSort,
  LinkStatusFilter,
  LinkTypeFilter,
} from "./linkFilters";

/** Search and filters above the links table. */
export function LinkFiltersBar({
  filters,
  onChange,
  shownCount,
}: {
  filters: LinkFilters;
  onChange: Dispatch<SetStateAction<LinkFilters>>;
  shownCount: number;
}) {
  const set = (change: Partial<LinkFilters>) =>
    onChange((current) => ({ ...current, ...change }));

  return (
    <ListFilters
      search={{
        id: "links-search-input",
        value: filters.search,
        onChange: (search) => set({ search }),
        placeholder: "Search by address, destination or creator...",
        label: "Search links",
      }}
      filters={[
        {
          id: "links-type-filter",
          name: "Type",
          value: filters.type,
          initial: "all",
          options: [
            ["all", "All types"],
            ["redirect", "Redirects"],
            ["rewrite", "Shown here"],
          ],
          onChange: (value) => set({ type: value as LinkTypeFilter }),
        },
        {
          id: "links-status-filter",
          name: "Status",
          value: filters.status,
          initial: "all",
          options: [
            ["all", "All statuses"],
            ["active", "Active"],
            ["paused", "Paused"],
          ],
          onChange: (value) => set({ status: value as LinkStatusFilter }),
        },
      ]}
      sort={{
        id: "links-sort",
        value: filters.sort,
        options: [
          ["newest", "Newest first"],
          ["visits", "Most visits"],
          ["recent-visit", "Recently visited"],
          ["path", "Address (A-Z)"],
        ],
        onChange: (value) => set({ sort: value as LinkSort }),
      }}
      count={`${shownCount} ${shownCount === 1 ? "link" : "links"}`}
    />
  );
}
