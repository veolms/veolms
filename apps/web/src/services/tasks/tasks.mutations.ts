import { useMutation, useQueryClient } from "@tanstack/react-query";
import type {
  TaskCommentRequest,
  TaskCreateRequest,
  TaskDetailResponse,
  TaskFromMessageRequest,
  TaskUpdateRequest,
} from "@veolms/contracts";

import type { ApiError } from "../../lib/api-error";
import { useAuthStore } from "../../store/auth.store";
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
  };
}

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
    mutationFn: (body) => tasksService.update(taskId, body),
    onSuccess: storeTask,
  });
}

export function useForwardTask(taskId: string) {
  const storeTask = useStoreTask();
  return useMutation<
    TaskDetailResponse,
    ApiError,
    { assigneeId: string; note?: string }
  >({
    mutationFn: (body) => tasksService.forward(taskId, body),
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
