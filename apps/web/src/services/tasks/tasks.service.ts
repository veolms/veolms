import type {
  TaskAttachment,
  TaskCommentRequest,
  TaskCreateRequest,
  TaskDetailResponse,
  TaskForwardRequest,
  TaskFromMessageRequest,
  TaskListResponse,
  TaskScope,
  TaskStatsResponse,
  TaskTeamResponse,
  TaskUpdateRequest,
} from "@veolms/contracts";

import api, { getApiRequestUrl } from "../../lib/api-client";
import type { ApiError } from "../../lib/api-error";
import type { TaskFilters } from "./tasks.keys";

/** Upload progress, 0 to 1. */
export type TaskUploadProgress = (fraction: number) => void;

export const tasksService = {
  list: (filters: TaskFilters, cursor?: string): Promise<TaskListResponse> =>
    api.get<TaskListResponse>("/tasks", {
      params: { ...filters, ...(cursor ? { cursor } : {}) },
    }),

  stats: (
    scope: TaskScope,
    roomId?: string,
    assignee?: string,
  ): Promise<TaskStatsResponse> =>
    api.get<TaskStatsResponse>("/tasks/stats", {
      params: {
        scope,
        ...(roomId ? { roomId } : {}),
        ...(assignee ? { assignee } : {}),
      },
    }),

  remove: (taskId: string): Promise<void> =>
    api.delete<void>(`/tasks/${taskId}`),

  get: (taskId: string): Promise<TaskDetailResponse> =>
    api.get<TaskDetailResponse>(`/tasks/${taskId}`),

  team: (search?: string): Promise<TaskTeamResponse> =>
    api.get<TaskTeamResponse>("/tasks/team", {
      params: search ? { search } : undefined,
    }),

  create: (body: TaskCreateRequest): Promise<TaskDetailResponse> =>
    api.post<TaskDetailResponse>("/tasks", body),

  createFromMessage: (
    body: TaskFromMessageRequest,
  ): Promise<TaskDetailResponse> =>
    api.post<TaskDetailResponse>("/tasks/from-message", body),

  update: (
    taskId: string,
    body: TaskUpdateRequest,
  ): Promise<TaskDetailResponse> =>
    api.patch<TaskDetailResponse>(`/tasks/${taskId}`, body),

  forward: (
    taskId: string,
    body: { assigneeId: string; note?: string },
  ): Promise<TaskDetailResponse> =>
    api.post<TaskDetailResponse>(
      `/tasks/${taskId}/forward`,
      body satisfies TaskForwardRequest,
    ),

  addComment: (
    taskId: string,
    body: TaskCommentRequest,
  ): Promise<TaskDetailResponse> =>
    api.post<TaskDetailResponse>(`/tasks/${taskId}/comments`, body),

  editComment: (
    taskId: string,
    commentId: string,
    content: string,
  ): Promise<TaskDetailResponse> =>
    api.patch<TaskDetailResponse>(`/tasks/${taskId}/comments/${commentId}`, {
      content,
    }),

  deleteComment: (
    taskId: string,
    commentId: string,
  ): Promise<TaskDetailResponse> =>
    api.delete<TaskDetailResponse>(`/tasks/${taskId}/comments/${commentId}`),

  /**
   * Uploads one file as it is picked, reporting progress (fetch cannot, so
   * this one request uses XMLHttpRequest).
   */
  uploadAttachment(
    file: File,
    dimensions: { width?: number; height?: number },
    onProgress?: TaskUploadProgress,
    signal?: AbortSignal,
  ): Promise<TaskAttachment> {
    return new Promise((resolve, reject) => {
      const form = new FormData();
      if (dimensions.width) form.append("width", String(dimensions.width));
      if (dimensions.height) form.append("height", String(dimensions.height));
      form.append("file", file, file.name);

      const xhr = new XMLHttpRequest();
      xhr.open("POST", getApiRequestUrl("/tasks/attachments"));
      xhr.withCredentials = true;
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable) onProgress?.(event.loaded / event.total);
      };
      const fail = (message: string, status = 0, code = "UPLOAD_FAILED") => {
        const error: ApiError = { status, code, message };
        reject(error);
      };
      xhr.onload = () => {
        let body: unknown = null;
        try {
          body = JSON.parse(xhr.responseText);
        } catch {
          // Not JSON: handled below.
        }
        const envelope = body as {
          data?: TaskAttachment;
          error?: { code?: string; message?: string };
        } | null;
        if (xhr.status >= 200 && xhr.status < 300 && envelope?.data) {
          resolve(envelope.data);
        } else {
          fail(
            envelope?.error?.message ?? "The file could not be uploaded.",
            xhr.status,
            envelope?.error?.code,
          );
        }
      };
      xhr.onerror = () =>
        fail("The file could not be uploaded. Check your connection.");
      xhr.onabort = () => fail("Upload cancelled.", 0, "ERR_CANCELED");
      signal?.addEventListener("abort", () => xhr.abort(), { once: true });
      xhr.send(form);
    });
  },
};

/** A file the API serves, as a URL the browser can open. */
export function taskFileUrl(path: string): string {
  return getApiRequestUrl(path);
}
