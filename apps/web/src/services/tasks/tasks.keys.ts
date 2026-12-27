import type { TaskListQuery, TaskScope } from "@veolms/contracts";

export type TaskFilters = Omit<TaskListQuery, "cursor" | "limit">;

export const taskKeys = {
  all: ["tasks"] as const,
  lists: () => [...taskKeys.all, "list"] as const,
  list: (filters: TaskFilters) => [...taskKeys.lists(), filters] as const,
  stats: (scope?: TaskScope, roomId?: string, assignee?: string) =>
    scope
      ? ([
          ...taskKeys.all,
          "stats",
          scope,
          roomId ?? "all",
          assignee ?? "anyone",
        ] as const)
      : ([...taskKeys.all, "stats"] as const),
  detail: (taskId: string) => [...taskKeys.all, "detail", taskId] as const,
  team: () => [...taskKeys.all, "team"] as const,
};
