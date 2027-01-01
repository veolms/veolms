import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import type {
  TaskDetailResponse,
  TaskListResponse,
  TaskScope,
  TaskStatsResponse,
  TaskTeamResponse,
} from "@veolms/contracts";

import type { ApiError } from "../../lib/api-error";
import { useAuthStore } from "../../store/auth.store";
import { taskKeys, type TaskFilters } from "./tasks.keys";
import { tasksService } from "./tasks.service";

/**
 * Tasks change by other people's hands, so what is cached is shown at once
 * and asked for again each time a list or task is shown, and when the tab is
 * returned to. No polling.
 */
const freshOnEveryVisit = {
  staleTime: 0,
  refetchOnMount: "always",
  refetchOnWindowFocus: true,
} as const;

/** Each account's answers are kept apart. */
function useAccountKey(): string {
  return useAuthStore((state) => state.user?.id) ?? "";
}

export function useTasks(filters: TaskFilters, enabled = true) {
  const account = useAccountKey();
  return useInfiniteQuery<
    TaskListResponse,
    ApiError,
    { pages: TaskListResponse[] },
    readonly unknown[],
    string | undefined
  >({
    queryKey: [...taskKeys.list(filters), account],
    queryFn: ({ pageParam }) => tasksService.list(filters, pageParam),
    initialPageParam: undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    enabled,
    ...freshOnEveryVisit,
  });
}

export function useTaskStats(
  scope: TaskScope,
  roomId?: string,
  enabled = true,
  assignee?: string,
) {
  const account = useAccountKey();
  return useQuery<TaskStatsResponse, ApiError>({
    queryKey: [...taskKeys.stats(scope, roomId, assignee), account],
    queryFn: () => tasksService.stats(scope, roomId, assignee),
    enabled,
    ...freshOnEveryVisit,
  });
}

export function useTask(taskId: string | null | undefined) {
  const account = useAccountKey();
  return useQuery<TaskDetailResponse, ApiError>({
    queryKey: [...taskKeys.detail(taskId ?? ""), account],
    queryFn: () => tasksService.get(taskId!),
    enabled: Boolean(taskId),
    ...freshOnEveryVisit,
  });
}

/** The people a task can be given or forwarded to; changes rarely. */
export function useTaskTeam(enabled = true) {
  const account = useAccountKey();
  return useQuery<TaskTeamResponse, ApiError>({
    queryKey: [...taskKeys.team(), account],
    queryFn: () => tasksService.team(),
    enabled,
    staleTime: 60_000,
  });
}
