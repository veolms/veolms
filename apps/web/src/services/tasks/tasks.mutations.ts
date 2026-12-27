import {
  useIsMutating,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import type {
  TaskCommentRequest,
  TaskCreateRequest,
  TaskDetailResponse,
  TaskForwardRequest,
  TaskFromMessageRequest,
  TaskListResponse,
  TaskUpdateRequest,
} from "@veolms/contracts";

import type { ApiError } from "../../lib/api-error";
import { useAuthStore } from "../../store/auth.store";
import { chatKeys } from "../chat/chat.keys";
import { taskKeys } from "./tasks.keys";
import { tasksService } from "./tasks.service";

/** After any change: the task as the server now has it; lists and counts move. */
function useStoreTask() {
  const queryClient = useQueryClient();
  const account = useAuthStore((state) => state.user?.id) ?? "";
  return (task: TaskDetailResponse) => {
    queryClient.setQueryData([...taskKeys.detail(task.task.id), account], task);
    // Its row shows what was saved at once, before the list is asked again.
    queryClient.setQueriesData<{ pages: TaskListResponse[] }>(
      {
        queryKey: taskKeys.lists(),
        // Not the next account's: a task can carry what only this one may see.
        predicate: ({ queryKey }) => queryKey.at(-1) === account,
      },
      (list) =>
        list && {
          ...list,
          pages: list.pages.map((page) => ({
            ...page,
            items: page.items.map((item) =>
              item.id === task.task.id ? { ...item, ...task.task } : item,
            ),
          })),
        },
    );
    void queryClient.invalidateQueries({ queryKey: taskKeys.lists() });
    void queryClient.invalidateQueries({ queryKey: taskKeys.stats() });
    // A task from a message shows on it, and in the chat's open count.
    void queryClient.invalidateQueries({ queryKey: chatKeys.rooms() });
    if (task.task.source.roomId) {
      void queryClient.invalidateQueries({
        queryKey: chatKeys.room(task.task.source.roomId),
      });
    }
  };
}

/** Every change to a task is filed under this, so its controls can rest. */
const CHANGE = "task-change";

/** A change of this task is on its way. */
export function useTaskSaving(taskId: string | undefined): boolean {
  return (
    useIsMutating({
      mutationKey: [CHANGE],
      predicate: ({ options, state }) =>
        (options.mutationKey?.[1] ??
          (state.variables as { taskId?: string } | undefined)?.taskId) ===
        taskId,
    }) > 0
  );
}

/** The New task form's send, to be seen by a form opened meanwhile. */
export const taskCreateKey = (account: string) =>
  ["task-create", account] as const;

export function useCreateTask() {
  const storeTask = useStoreTask();
  const account = useAuthStore((state) => state.user?.id) ?? "";
  return useMutation<TaskDetailResponse, ApiError, TaskCreateRequest>({
    mutationKey: taskCreateKey(account),
    mutationFn: tasksService.create,
    onSuccess: storeTask,
  });
}

export function useCreateTaskFromMessage() {
  const storeTask = useStoreTask();
  return useMutation<TaskDetailResponse, ApiError, TaskFromMessageRequest>({
    mutationFn: tasksService.createFromMessage,
    onSuccess: storeTask,
  });
}

/** Status, title, text, day, priority or (managers) assignee. */
export function useUpdateTask(taskId: string) {
  const storeTask = useStoreTask();
  return useMutation<TaskDetailResponse, ApiError, TaskUpdateRequest>({
    mutationKey: [CHANGE, taskId],
    mutationFn: (body) => tasksService.update(taskId, body),
    onSuccess: storeTask,
  });
}

/** `taskId` is given here, or with each call (a list's rows). */
export function useForwardTask(taskId?: string) {
  const storeTask = useStoreTask();
  return useMutation<
    TaskDetailResponse,
    ApiError,
    TaskForwardRequest & { taskId?: string }
  >({
    mutationKey: taskId ? [CHANGE, taskId] : [CHANGE],
    mutationFn: ({ taskId: own = taskId!, ...body }) =>
      tasksService.forward(own, body),
    onSuccess: storeTask,
  });
}

export function useAddTaskComment(taskId: string) {
  const storeTask = useStoreTask();
  return useMutation<TaskDetailResponse, ApiError, TaskCommentRequest>({
    mutationFn: (body) => tasksService.addComment(taskId, body),
    onSuccess: storeTask,
  });
}

export type TaskCommentAction =
  | { type: "edit"; commentId: string; content: string }
  | { type: "delete"; commentId: string };

export function useTaskCommentAction(taskId: string) {
  const storeTask = useStoreTask();
  return useMutation<TaskDetailResponse, ApiError, TaskCommentAction>({
    mutationFn: (action) =>
      action.type === "edit"
        ? tasksService.editComment(taskId, action.commentId, action.content)
        : tasksService.deleteComment(taskId, action.commentId),
    onSuccess: storeTask,
  });
}

/** Any task by its number (a chip in chat changes the status of its own). */
export function useUpdateAnyTask() {
  const storeTask = useStoreTask();
  return useMutation<
    TaskDetailResponse,
    ApiError,
    { taskId: string; body: TaskUpdateRequest }
  >({
    mutationKey: [CHANGE],
    mutationFn: ({ taskId, body }) => tasksService.update(taskId, body),
    onSuccess: storeTask,
  });
}

export function useDeleteTask() {
  const queryClient = useQueryClient();
  return useMutation<void, ApiError, string>({
    mutationFn: (taskId) => tasksService.remove(taskId),
    onSuccess: (_result, taskId) => {
      queryClient.removeQueries({ queryKey: taskKeys.detail(taskId) });
      void queryClient.invalidateQueries({ queryKey: taskKeys.lists() });
      void queryClient.invalidateQueries({ queryKey: taskKeys.stats() });
      void queryClient.invalidateQueries({ queryKey: chatKeys.rooms() });
    },
  });
}
