import type {
  StorageLearnerFilter,
  StorageLearnerSort,
} from "@veolms/contracts";
import type { Dispatch, SetStateAction } from "react";

import { ListFilters } from "../../components/ListFilters";
import {
  DEFAULT_STUDENT_STORAGE_VIEW,
  filterOptions,
  sortOptions,
  type StudentStorageView,
} from "./studentStorageView";

/** Search, filter and sort above the students' storage table. */
export function StudentStorageFilters({
  view,
  onChange,
}: {
  view: StudentStorageView;
  onChange: Dispatch<SetStateAction<StudentStorageView>>;
}) {
  // Any change starts the list again from the top (a new query).
  const set = (change: Partial<StudentStorageView>) =>
    onChange((current) => ({ ...current, ...change }));

  return (
    <ListFilters
      search={{
        id: "student-storage-search",
        value: view.search,
        onChange: (search) => set({ search }),
        placeholder: "Search by name, username or email...",
        label: "Search students",
      }}
      filters={[
        {
          id: "student-storage-filter",
          name: "Space",
          value: view.filter,
          initial: DEFAULT_STUDENT_STORAGE_VIEW.filter,
          options: filterOptions,
          onChange: (value) => set({ filter: value as StorageLearnerFilter }),
        },
      ]}
      sort={{
        id: "student-storage-sort",
        value: view.sort,
        options: sortOptions,
        onChange: (value) => set({ sort: value as StorageLearnerSort }),
      }}
    />
  );
}
