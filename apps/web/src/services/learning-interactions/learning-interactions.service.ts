import { CHAT_ACCOUNT_HEADER } from "@veolms/contracts/chat-account";
import type {
  AcceptReplyRequest,
  AcceptReplyResponse,
  CompleteAttachmentUploadRequest,
  CreateLearningNoteRequest,
  CreateLearningReplyRequest,
  CreateLearningThreadRequest,
  ImportLearnerNoteImageRequest,
  ImportLearnerNoteImageResponse,
  InitiateAttachmentUploadRequest,
  InitiateAttachmentUploadResponse,
  LearningNote,
  LearningNotesListResponse,
  LearningRepliesListResponse,
  LearningReply,
  LearningThread,
  LearningThreadsListResponse,
  PublicPopularDiscussionsResponse,
  LessonDiscussionsListResponse,
  LessonDiscussionCountsResponse,
  ListLessonDiscussionsQuery,
  ListLearningNotesQuery,
  ListLearningRepliesQuery,
  ListLearningThreadsQuery,
  ListReactionsQuery,
  LockThreadRequest,
  LockThreadResponse,
  DiscussionsWorkspaceResponse,
  ReactionsListResponse,
  ToggleBookmarkResponse,
  ToggleFollowResponse,
  ToggleLikeRequest,
  ToggleLikeResponse,
  UpdateLearningNoteRequest,
  UpdateLearningReplyRequest,
  UpdateLearningThreadRequest,
  UploadedAttachment,
  UserAutocompleteQuery,
  UserAutocompleteResponse,
} from "@veolms/contracts";
import {
  api,
  endSessionIfUnauthorized,
  getApiRequestUrl,
} from "../../lib/api-client";
import { runAction } from "../waitingActions";
import { mediaService } from "../media/media.service";
import { requireServerEntityId } from "./interaction-entities";

export interface AttachmentUploadProgress {
  loaded: number;
  total?: number;
}

export interface DiscussionAttachmentUploadContext {
  courseId: string;
  lessonId: string;
  /** Whose files they are, when they waited on this device. */
  account?: string;
  /** Set for a post about this coding question. */
  codingAssignmentId?: string;
}

/** Pressed several times while it waits, the last press is what is sent. */
const lastChoice = (key: string) =>
  ({ method: "POST", lane: key, key }) as const;

export const learningInteractionsService = {
  listPopularDiscussions(): Promise<PublicPopularDiscussionsResponse> {
    return api.get<PublicPopularDiscussionsResponse>("/discussions/popular");
  },

  getLessonInteractionCounts(
    courseId: string,
    lessonId: string,
  ): Promise<LessonDiscussionCountsResponse> {
    return api.get<LessonDiscussionCountsResponse>(
      `/courses/${courseId}/lessons/${lessonId}/discussions/counts`,
    );
  },

  listLessonDiscussions(
    courseId: string,
    lessonId: string,
    query?: ListLessonDiscussionsQuery,
  ): Promise<LessonDiscussionsListResponse> {
    return api.get<LessonDiscussionsListResponse>(
      `/courses/${courseId}/lessons/${lessonId}/discussions`,
      { params: query },
    );
  },

  // Threads (Lessons & Assignments)
  listLessonThreads(
    courseId: string,
    lessonId: string,
    query?: ListLearningThreadsQuery,
  ): Promise<LearningThreadsListResponse> {
    return api.get<LearningThreadsListResponse>(
      `/courses/${courseId}/lessons/${lessonId}/threads`,
      { params: query },
    );
  },

  createThread(
    courseId: string,
    lessonId: string,
    payload: CreateLearningThreadRequest,
  ): Promise<LearningThread> {
    return api.post<LearningThread>(
      `/courses/${courseId}/lessons/${lessonId}/threads`,
      payload,
    );
  },

  listHubThreads(
    query?: ListLearningThreadsQuery,
  ): Promise<LearningThreadsListResponse> {
    return api.get<LearningThreadsListResponse>("/threads", {
      params: query,
    });
  },

  listDiscussionsWorkspace(
    query?: ListLearningThreadsQuery,
  ): Promise<DiscussionsWorkspaceResponse> {
    // Several courses go as one comma-separated value (?courseIds=a,b),
    // not the client's array form (courseIds[]=a&courseIds[]=b).
    const params = query?.courseIds
      ? { ...query, courseIds: query.courseIds.join(",") }
      : query;
    return api.get<DiscussionsWorkspaceResponse>("/discussions/workspace", {
      params,
    });
  },

  getThread(threadId: string): Promise<LearningThread> {
    const serverId = requireServerEntityId(threadId);
    return api.get<LearningThread>(`/threads/${serverId}`);
  },

  updateThread(
    threadId: string,
    payload: UpdateLearningThreadRequest,
  ): Promise<LearningThread> {
    const serverId = requireServerEntityId(threadId);
    return api.patch<LearningThread>(`/threads/${serverId}`, payload);
  },

  deleteThread(threadId: string): Promise<{ message: string }> {
    const serverId = requireServerEntityId(threadId);
    return api.delete<{ message: string }>(`/threads/${serverId}`);
  },

  // Admin moderation: takes a thread or reply out of view for everyone.
  hideThread(threadId: string): Promise<unknown> {
    const serverId = requireServerEntityId(threadId);
    return api.post(`/moderation/threads/${serverId}`, { action: "hide" });
  },

  hideReply(replyId: string): Promise<unknown> {
    const serverId = requireServerEntityId(replyId);
    return api.post(`/moderation/replies/${serverId}`, { action: "hide" });
  },

  unhideThread(threadId: string): Promise<unknown> {
    const serverId = requireServerEntityId(threadId);
    return api.post(`/moderation/threads/${serverId}`, { action: "unhide" });
  },

  /**
   * Pins a thread to the top of its lesson or gives it the creator's heart
   * (or takes either back). Course owners and moderators.
   */
  markThread(
    courseId: string,
    threadId: string,
    action: "pin" | "unpin" | "heart" | "unheart",
  ): Promise<unknown> {
    const serverId = requireServerEntityId(threadId);
    return api.post(
      `/courses/${encodeURIComponent(courseId)}/moderation/threads/${serverId}`,
      { action },
    );
  },

  /** Gives a reply the creator's heart, or takes it back. Course staff. */
  heartReply(
    courseId: string,
    replyId: string,
    action: "heart" | "unheart",
  ): Promise<unknown> {
    const serverId = requireServerEntityId(replyId);
    return api.post(
      `/courses/${encodeURIComponent(courseId)}/moderation/replies/${serverId}`,
      { action },
    );
  },

  unhideReply(replyId: string): Promise<unknown> {
    const serverId = requireServerEntityId(replyId);
    return api.post(`/moderation/replies/${serverId}`, { action: "unhide" });
  },

  // Replies
  listReplies(
    threadId: string,
    query?: ListLearningRepliesQuery,
  ): Promise<LearningRepliesListResponse> {
    const serverId = requireServerEntityId(threadId);
    return api.get<LearningRepliesListResponse>(
      `/threads/${serverId}/replies`,
      { params: query },
    );
  },

  createReply(
    threadId: string,
    payload: CreateLearningReplyRequest,
  ): Promise<LearningReply> {
    const serverId = requireServerEntityId(threadId);
    return api.post<LearningReply>(`/threads/${serverId}/replies`, payload);
  },

  updateReply(
    replyId: string,
    payload: UpdateLearningReplyRequest,
  ): Promise<LearningReply> {
    const serverId = requireServerEntityId(replyId);
    return api.patch<LearningReply>(`/replies/${serverId}`, payload);
  },

  deleteReply(replyId: string): Promise<{ message: string }> {
    const serverId = requireServerEntityId(replyId);
    return api.delete<{ message: string }>(`/replies/${serverId}`);
  },

  acceptReply(
    replyId: string,
    payload?: AcceptReplyRequest,
  ): Promise<AcceptReplyResponse> {
    const serverId = requireServerEntityId(replyId);
    return api.post<AcceptReplyResponse>(
      `/replies/${serverId}/accept`,
      payload,
    );
  },

  // Engagements
  toggleLike(payload: ToggleLikeRequest): Promise<ToggleLikeResponse> {
    const serverId = requireServerEntityId(payload.targetId);
    return runAction<ToggleLikeResponse>({
      ...lastChoice(`like:${serverId}`),
      path: "/interactions/likes",
      body: { ...payload, targetId: serverId },
    });
  },

  listReactions(
    query: Omit<ListReactionsQuery, "limit"> & { limit?: number },
  ): Promise<ReactionsListResponse> {
    const serverId = requireServerEntityId(query.targetId);
    return api.get<ReactionsListResponse>("/interactions/reactions", {
      params: {
        ...query,
        targetId: serverId,
      },
    });
  },

  toggleBookmark(
    threadId: string,
    wanted: boolean,
  ): Promise<ToggleBookmarkResponse> {
    const serverId = requireServerEntityId(threadId);
    return runAction<ToggleBookmarkResponse>({
      ...lastChoice(`bookmark:${serverId}`),
      path: `/threads/${serverId}/bookmark`,
      body: { wanted },
    });
  },

  toggleNoteBookmark(
    noteId: string,
    wanted: boolean,
  ): Promise<ToggleBookmarkResponse> {
    const serverId = requireServerEntityId(noteId);
    return runAction<ToggleBookmarkResponse>({
      ...lastChoice(`bookmark:${serverId}`),
      path: `/notes/${serverId}/bookmark`,
      body: { wanted },
    });
  },

  toggleFollow(
    threadId: string,
    wanted: boolean,
  ): Promise<ToggleFollowResponse> {
    const serverId = requireServerEntityId(threadId);
    return runAction<ToggleFollowResponse>({
      ...lastChoice(`follow:${serverId}`),
      path: `/threads/${serverId}/follow`,
      body: { wanted },
    });
  },

  lockThread(
    threadId: string,
    payload: LockThreadRequest,
  ): Promise<LockThreadResponse> {
    const serverId = requireServerEntityId(threadId);
    return api.post<LockThreadResponse>(`/threads/${serverId}/lock`, payload);
  },

  autocompleteUsers(
    query: UserAutocompleteQuery,
  ): Promise<UserAutocompleteResponse> {
    return api.get<UserAutocompleteResponse>(
      "/interactions/users/autocomplete",
      {
        params: query,
      },
    );
  },

  // Notes
  listNotes(
    query?: ListLearningNotesQuery,
  ): Promise<LearningNotesListResponse> {
    return api.get<LearningNotesListResponse>("/notes", {
      params: query,
    });
  },

  createNote(payload: CreateLearningNoteRequest): Promise<LearningNote> {
    return api.post<LearningNote>("/notes", payload);
  },

  getNote(noteId: string): Promise<LearningNote> {
    const serverId = requireServerEntityId(noteId);
    return api.get<LearningNote>(`/notes/${serverId}`);
  },

  updateNote(
    noteId: string,
    payload: UpdateLearningNoteRequest,
  ): Promise<LearningNote> {
    const serverId = requireServerEntityId(noteId);
    return api.patch<LearningNote>(`/notes/${serverId}`, payload);
  },

  deleteNote(noteId: string): Promise<{ message: string }> {
    const serverId = requireServerEntityId(noteId);
    return api.delete<{ message: string }>(`/notes/${serverId}`);
  },

  /**
   * One picture of a Notion page pasted into a learner's note: SVG comes
   * back as text, any other picture as the learner's upload.
   */
  importNoteImage(
    body: ImportLearnerNoteImageRequest,
    signal?: AbortSignal,
  ): Promise<ImportLearnerNoteImageResponse> {
    return api.post<ImportLearnerNoteImageResponse>(
      "/notes/import-image",
      body,
      signal ? { signal } : undefined,
    );
  },

  /**
   * The same delete as above, sent so the browser finishes it after the page
   * is gone. An ordinary request is cancelled when the tab closes or reloads.
   */
  async deleteKeepalive(
    kind: "thread" | "reply" | "note",
    entityId: string,
  ): Promise<void> {
    const serverId = requireServerEntityId(entityId);
    const path =
      kind === "thread"
        ? `/threads/${serverId}`
        : kind === "reply"
          ? `/replies/${serverId}`
          : `/notes/${serverId}`;
    const response = await fetch(getApiRequestUrl(path), {
      method: "DELETE",
      credentials: "include",
      keepalive: true,
    });
    if (!response.ok) {
      // This request does not go through the API client, so nothing told
      // the rest of the app when it came back "not signed in". A page that
      // outlives it (restored from the back/forward cache) stayed signed in
      // with every request failing. Same rule as the playback requests.
      if (response.status === 401) {
        let code = "UNKNOWN_ERROR";
        try {
          const payload: unknown = await response.json();
          const error =
            payload && typeof payload === "object" && "error" in payload
              ? (payload as { error?: { code?: unknown } }).error
              : undefined;
          if (typeof error?.code === "string") code = error.code;
        } catch {
          // No readable body: it is then not an explicit session failure.
        }
        endSessionIfUnauthorized(
          response.url,
          { status: response.status, code },
          { onlyIfSignedIn: true },
        );
      }
      throw new Error(`Request failed with status code ${response.status}`);
    }
  },

  // Attachments
  initiateUpload(
    payload: InitiateAttachmentUploadRequest,
    account?: string,
  ): Promise<InitiateAttachmentUploadResponse> {
    return api.post<InitiateAttachmentUploadResponse>(
      "/attachments/initiate",
      payload,
      account ? { headers: { [CHAT_ACCOUNT_HEADER]: account } } : undefined,
    );
  },

  completeUpload(
    payload: CompleteAttachmentUploadRequest,
  ): Promise<UploadedAttachment> {
    return api.post<UploadedAttachment>("/attachments/complete", payload);
  },

  uploadAttachmentDirect(
    file: File,
    onProgress?: (progress: AttachmentUploadProgress) => void,
    dimensions?: { width?: number; height?: number },
    context?: DiscussionAttachmentUploadContext,
  ): Promise<UploadedAttachment> {
    if (!context) {
      return Promise.reject(
        new Error("Course and lesson context are required for attachments."),
      );
    }
    const { account, ...place } = context;
    return this.initiateUpload(
      {
        ...place,
        fileName: file.name,
        mimeType: file.type || "application/octet-stream",
        fileSize: file.size,
        ...(dimensions?.width !== undefined ? { width: dimensions.width } : {}),
        ...(dimensions?.height !== undefined
          ? { height: dimensions.height }
          : {}),
      },
      account,
    ).then(async (initiated) => {
      await mediaService.uploadFileToPresignedUrl(
        initiated.uploadUrl,
        file,
        (progress) =>
          onProgress?.({
            loaded: progress.loadedBytes,
            total: progress.totalBytes,
          }),
      );

      return this.completeUpload({ attachmentId: initiated.attachmentId });
    });
  },
};
