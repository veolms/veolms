import { ListFilters } from "../components/ListFilters";

type StudentStatusFilter = "all" | "active" | "completed" | "inactive";
type StudentSort = "recent" | "name" | "courses" | "progress";

export interface StudentFiltersBarProps {
  searchQuery: string;
  onSearchChange: (query: string) => void;
  courseFilter: string;
  onCourseFilterChange: (course: string) => void;
  statusFilter: StudentStatusFilter;
  onStatusFilterChange: (status: StudentStatusFilter) => void;
  sortBy: StudentSort;
  onSortByChange: (sort: StudentSort) => void;
  availableCourses: readonly { id: string; title: string }[];
  onCourseFilterOpen: () => void;
  onCourseFilterClose: () => void;
  /** How many match; undefined while the first of them load. */
  totalCount?: number;
}

export function StudentFiltersBar({
  searchQuery,
  onSearchChange,
  courseFilter,
  onCourseFilterChange,
  statusFilter,
  onStatusFilterChange,
  sortBy,
  onSortByChange,
  availableCourses,
  onCourseFilterOpen,
  onCourseFilterClose,
  totalCount,
}: StudentFiltersBarProps) {
  return (
    <ListFilters
      search={{
        id: "students-search-input",
        value: searchQuery,
        onChange: onSearchChange,
        placeholder: "Search by name, @username, email or phone...",
        label: "Search students",
      }}
      filters={[
        {
          id: "students-course-filter",
          name: "Course",
          value: courseFilter,
          initial: "all",
          options: [
            ["all", "All courses"],
            ...availableCourses.map(
              (course) => [course.id, course.title] as const,
            ),
          ],
          onChange: onCourseFilterChange,
          searchable: true,
          searchPlaceholder: "Search courses...",
          onOpen: onCourseFilterOpen,
          onClose: onCourseFilterClose,
        },
        {
          id: "students-status-filter",
          name: "Status",
          value: statusFilter,
          initial: "all",
          options: [
            ["all", "All statuses"],
            ["active", "Active learners"],
            ["completed", "Completed course"],
            ["inactive", "Inactive"],
          ],
          onChange: (value) =>
            onStatusFilterChange(value as StudentStatusFilter),
        },
      ]}
      sort={{
        id: "students-sort-filter",
        value: sortBy,
        options: [
          ["recent", "Recently joined"],
          ["name", "Name (A-Z)"],
          ["courses", "Most courses"],
          ["progress", "Highest progress"],
        ],
        onChange: (value) => onSortByChange(value as StudentSort),
      }}
      count={
        totalCount === undefined
          ? undefined
          : `${totalCount.toLocaleString("en-IN")} ${totalCount === 1 ? "student" : "students"}`
      }
    />
  );
}
