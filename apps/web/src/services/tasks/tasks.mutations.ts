import { useMutation, useQueryClient } from "@tanstack/react-query";
import type {
  TaskCommentRequest,
  TaskCreateRequest,
  TaskDetailResponse,
  TaskForwardRequest,
  TaskFromMessageRequest,
  TaskSummary,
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

/**
 * Changes to one task are sent one after another, so the one chosen last is
 * the one kept. Each is told the task as this tab last saved it.
 */
const turns = new Map<string, Promise<TaskDetailResponse | undefined>>();
function inTurn(
  taskId: string,
  send: (saved?: TaskSummary) => Promise<TaskDetailResponse>,
) {
  const earlier = turns.get(taskId) ?? Promise.resolve(undefined);
  const request = earlier.then((saved) => send(saved?.task));
  turns.set(
    taskId,
    request.catch(() => earlier),
  );
  return request;
}

/** Heard just before the change goes out, its turn come. */
type Sending = (saved?: TaskSummary) => void;

export function useCreateTask() {
  const storeTask = useStoreTask();
  return useMutation<TaskDetailResponse, ApiError, TaskCreateRequest>({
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
    mutationFn: (body) =>
      inTurn(taskId, () => tasksService.update(taskId, body)),
    onSuccess: storeTask,
  });
}

/** `taskId` is given here, or with each call (a list's rows). */
export function useForwardTask(taskId?: string) {
  const storeTask = useStoreTask();
  return useMutation<
    TaskDetailResponse,
    ApiError,
    TaskForwardRequest & { taskId?: string; sending?: Sending }
  >({
    mutationFn: ({ taskId: own = taskId!, sending, ...body }) =>
      inTurn(own, (saved) => {
        sending?.(saved);
        return tasksService.forward(own, body);
      }),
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
    { taskId: string; body: TaskUpdateRequest; sending?: Sending }
  >({
    mutationFn: ({ taskId, body, sending }) =>
      inTurn(taskId, (saved) => {
        sending?.(saved);
        return tasksService.update(taskId, body);
      }),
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
