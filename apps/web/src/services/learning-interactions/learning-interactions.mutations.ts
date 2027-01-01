import { useMutation, useQueryClient } from "@tanstack/react-query";
import type {
  AcceptReplyRequest,
  CreateLearningNoteRequest,
  CreateLearningReplyRequest,
  CreateLearningThreadRequest,
  ImportLearnerNoteImageRequest,
  ImportLearnerNoteImageResponse,
  LockThreadRequest,
  ToggleLikeRequest,
  UpdateLearningNoteRequest,
  UpdateLearningReplyRequest,
  UpdateLearningThreadRequest,
  LearningReply,
  LearningThread,
  LearningNote,
} from "@veolms/contracts";
import type { ApiError } from "../../lib/api-error";
import { learningInteractionKeys } from "./learning-interactions.keys";
import {
  learningInteractionsService,
  type DiscussionAttachmentUploadContext,
} from "./learning-interactions.service";
import { notePlainText } from "@veolms/lesson-notes";
import type { WaitingAction } from "../../lib/waitingActionsDb";
import { runAction } from "../waitingActions";
import { requireServerEntityId } from "./interaction-entities";
import { interactionCreationCoordinator } from "./interaction-creation-coordinator";
import {
  getOptimisticEditFields,
  optimisticEditCoordinator,
  type OptimisticEditFields,
  type OptimisticEditKind,
} from "./optimistic-edit-coordinator";
import { updateOptimisticEditInCaches } from "./edit-cache-updaters";
import {
  revokeLocalAttachmentPreview,
  toInteractionAttachment,
  type LocalComposerAttachment,
} from "./attachment-model";
import { uploadInteractionAttachments } from "./interaction-attachment-upload";
import {
  applyLessonInteractionCountDelta,
  restoreLessonInteractionCounts,
  type LessonInteractionCountChange,
} from "./interaction-counts-cache";

export interface OptimisticEditMutationMeta {
  clientId: string;
  serverId: string;
  baseline: OptimisticEditFields;
  optimistic: OptimisticEditFields;
}

interface OptimisticEditMutationContext extends OptimisticEditMutationMeta {
  kind: OptimisticEditKind;
}

function beginOptimisticEdit(
  queryClient: ReturnType<typeof useQueryClient>,
  kind: OptimisticEditKind,
  meta: OptimisticEditMutationMeta,
): OptimisticEditMutationContext {
  const record = optimisticEditCoordinator.begin({ kind, ...meta });
  if (!record) throw new Error("This entity is already being edited.");
  updateOptimisticEditInCaches(
    queryClient,
    kind,
    meta.clientId,
    meta.serverId,
    meta.optimistic,
  );
  return { ...meta, baseline: record.baseline, kind };
}

function confirmOptimisticEdit(
  queryClient: ReturnType<typeof useQueryClient>,
  response: unknown,
  context: OptimisticEditMutationContext,
): void {
  const authoritative = getOptimisticEditFields(response, context.optimistic);
  if (
    optimisticEditCoordinator.confirm(
      context.kind,
      context.clientId,
      authoritative,
    )
  ) {
    updateOptimisticEditInCaches(
      queryClient,
      context.kind,
      context.clientId,
      context.serverId,
      authoritative,
    );
  }
}

function rollbackOptimisticEdit(
  queryClient: ReturnType<typeof useQueryClient>,
  context: OptimisticEditMutationContext,
): void {
  if (optimisticEditCoordinator.fail(context.kind, context.clientId)) {
    updateOptimisticEditInCaches(
      queryClient,
      context.kind,
      context.clientId,
      context.serverId,
      context.baseline,
    );
  }
}

/** What is written in one lesson is sent in the order it was written. */
const lessonLane = (lessonId: string) => `lesson:${lessonId}`;

type LocalAttachmentCreateMeta = {
  /** Stable optimistic identity, used only by the frontend creation coordinator. */
  __clientId?: string;
  /** Files held locally until the user commits Post. */
  __localAttachments?: readonly LocalComposerAttachment[];
};

/** Files added to an edit, held locally until it is saved. */
type LocalAttachmentEditMeta = {
  __localAttachments?: readonly LocalComposerAttachment[];
  __uploadContext?: DiscussionAttachmentUploadContext;
};

/** Uploads the files added to an edit and names them in what is sent. */
async function withUploadedAttachments<
  T extends { attachmentIds?: string[] | undefined },
>(
  payload: T,
  { __localAttachments = [], __uploadContext }: LocalAttachmentEditMeta,
): Promise<T> {
  if (__localAttachments.length === 0) return payload;
  const uploaded = await uploadInteractionAttachments(
    __localAttachments,
    // The post shows them as uploading until the edit is confirmed.
    () => undefined,
    __uploadContext,
  );
  return {
    ...payload,
    attachmentIds: [
      ...(payload.attachmentIds ?? []),
      ...uploaded.map((attachment) => attachment.id),
    ],
  };
}

/** A saved edit shows the server's files: the local previews can go. */
function releaseSentPreviews(variables: object): void {
  const { __localAttachments = [] } = variables as LocalAttachmentEditMeta;
  __localAttachments.forEach(revokeLocalAttachmentPreview);
}

type CreateThreadMutationInput = CreateLearningThreadRequest &
  LocalAttachmentCreateMeta;

export function useCreateLessonThread(courseId: string, lessonId: string) {
  const queryClient = useQueryClient();
  return useMutation<
    LearningThread,
    ApiError,
    CreateThreadMutationInput,
    {
      clientId: string;
      countsChange: LessonInteractionCountChange | undefined;
    }
  >({
    // Offline too: it is kept on the device, and sent when that is possible.
    networkMode: "always",
    mutationFn: ({ __clientId = "", __localAttachments, ...payload }) =>
      runAction<LearningThread>(
        {
          id: payload.id,
          lane: lessonLane(lessonId),
          method: "POST",
          path: `/courses/${courseId}/lessons/${lessonId}/threads`,
          body: payload,
          files: __localAttachments,
          written: {
            kind: payload.kind === "comment" ? "comment" : "question",
            text: payload.content,
            clientId: __clientId,
            courseId,
            lessonId,
          },
        },
        (fileId, patch) =>
          interactionCreationCoordinator.updateThreadAttachment(
            queryClient,
            __clientId,
            fileId,
            patch,
          ),
      ),
    onMutate: (payload) => {
      const { __clientId, __localAttachments = [], ...threadPayload } = payload;
      const record = interactionCreationCoordinator.beginThreadCreation({
        queryClient,
        context: { courseId, lessonId },
        payload: threadPayload,
        author: {
          clientId: __clientId,
          attachments: __localAttachments.map(toInteractionAttachment),
        },
        localAttachments: __localAttachments,
      });
      const countsChange = applyLessonInteractionCountDelta(queryClient, {
        courseId,
        lessonId,
        kind: threadPayload.kind === "qna" ? "question" : threadPayload.kind,
        delta: 1,
      });
      return { clientId: record.clientId, countsChange };
    },
    onSuccess: (serverThread, _payload, context) => {
      interactionCreationCoordinator.confirmThread(
        queryClient,
        context.clientId,
        serverThread,
      );
      void queryClient.invalidateQueries({
        queryKey: learningInteractionKeys.lessonInteractionCountsRoot(
          courseId,
          lessonId,
        ),
      });
    },
    onError: (_error, _payload, context) => {
      if (context) {
        restoreLessonInteractionCounts(
          queryClient,
          courseId,
          lessonId,
          context.countsChange,
        );
        interactionCreationCoordinator.failThread(
          queryClient,
          context.clientId,
        );
      }
    },
  });
}

type UpdateThreadMutationInput =
  | ({
      threadId?: string;
      payload: UpdateLearningThreadRequest;
      __optimistic?: OptimisticEditMutationMeta;
    } & LocalAttachmentEditMeta)
  | UpdateLearningThreadRequest;

export function useUpdateThread(threadId?: string) {
  const queryClient = useQueryClient();
  return useMutation<
    any,
    ApiError,
    UpdateThreadMutationInput,
    OptimisticEditMutationContext | undefined
  >({
    mutationFn: async (variables) => {
      if ("payload" in variables) {
        const id = variables.threadId ?? threadId;
        if (!id) throw new Error("threadId is required to update thread");
        return learningInteractionsService.updateThread(
          id,
          await withUploadedAttachments(variables.payload, variables),
        );
      }
      if (!threadId) throw new Error("threadId is required to update thread");
      return learningInteractionsService.updateThread(threadId, variables);
    },
    onMutate: (variables) => {
      if (!("payload" in variables) || !variables.__optimistic)
        return undefined;
      return beginOptimisticEdit(queryClient, "thread", variables.__optimistic);
    },
    onSuccess: (data, variables, context) => {
      if (context) confirmOptimisticEdit(queryClient, data, context);
      releaseSentPreviews(variables);
    },
    onError: (_error, _variables, context) => {
      if (context) rollbackOptimisticEdit(queryClient, context);
    },
  });
}

export function useDeleteThread(courseId?: string, lessonId?: string) {
  const queryClient = useQueryClient();
  return useMutation<any, ApiError, string>({
    mutationFn: (threadId) =>
      learningInteractionsService.deleteThread(threadId),
    onSuccess: () => {
      if (!courseId || !lessonId) return;
      void queryClient.invalidateQueries({
        queryKey: learningInteractionKeys.lessonInteractionCountsRoot(
          courseId,
          lessonId,
        ),
      });
    },
  });
}

type CreateReplyMutationInput = CreateLearningReplyRequest & {
  /** Internal transport override; never included in the API payload. */
  __serverThreadId?: string;
} & LocalAttachmentCreateMeta;

type CreateNoteMutationInput = CreateLearningNoteRequest & {
  /** Legacy metadata accepted while older callers migrate to local Files. */
  __attachments?: LearningNote["attachments"];
} & LocalAttachmentCreateMeta;

export function useCreateReply(
  threadId?: string,
  uploadContext?: DiscussionAttachmentUploadContext,
) {
  const queryClient = useQueryClient();
  return useMutation<LearningReply, ApiError, CreateReplyMutationInput>({
    networkMode: "always",
    mutationFn: async ({
      __serverThreadId,
      __clientId = "",
      __localAttachments,
      ...payload
    }) => {
      const transportThreadId = requireServerEntityId(
        __serverThreadId ?? threadId,
      );
      return runAction<LearningReply>(
        {
          id: payload.id,
          lane: uploadContext
            ? lessonLane(uploadContext.lessonId)
            : `thread:${transportThreadId}`,
          method: "POST",
          path: `/threads/${transportThreadId}/replies`,
          body: payload,
          files: __localAttachments,
          written: {
            kind: "reply",
            text: payload.content,
            clientId: __clientId,
            threadId: transportThreadId,
            ...uploadContext,
          },
        },
        (fileId, patch) =>
          interactionCreationCoordinator.updateReplyAttachment(
            queryClient,
            __clientId,
            fileId,
            patch,
          ),
      );
    },
  });
}

export function useUpdateReply(threadId?: string) {
  const queryClient = useQueryClient();
  return useMutation<
    any,
    ApiError,
    {
      replyId: string;
      payload: UpdateLearningReplyRequest;
      __optimistic?: OptimisticEditMutationMeta;
    } & LocalAttachmentEditMeta,
    OptimisticEditMutationContext | undefined
  >({
    mutationFn: async ({ replyId, payload, ...files }) =>
      learningInteractionsService.updateReply(
        replyId,
        await withUploadedAttachments(payload, files),
      ),
    onMutate: (variables) => {
      if (!variables.__optimistic) return undefined;
      return beginOptimisticEdit(queryClient, "reply", variables.__optimistic);
    },
    onSuccess: (data, variables, context) => {
      if (context) confirmOptimisticEdit(queryClient, data, context);
      releaseSentPreviews(variables);
    },
    onError: (_error, _variables, context) => {
      if (context) rollbackOptimisticEdit(queryClient, context);
    },
  });
}

export function useDeleteReply(threadId?: string) {
  return useMutation<any, ApiError, string>({
    mutationFn: (replyId) => learningInteractionsService.deleteReply(replyId),
  });
}

export function useToggleLike() {
  return useMutation<any, ApiError, ToggleLikeRequest>({
    mutationFn: (payload) => learningInteractionsService.toggleLike(payload),
  });
}

export function useAcceptReply(defaultThreadId?: string) {
  const queryClient = useQueryClient();
  return useMutation<
    any,
    ApiError,
    { threadId?: string; replyId: string; payload?: AcceptReplyRequest }
  >({
    mutationFn: ({ replyId, payload }) =>
      learningInteractionsService.acceptReply(replyId, payload),
    onSuccess: (_data, variables) => {
      const targetThreadId = variables.threadId || defaultThreadId;
      if (targetThreadId) {
        queryClient.invalidateQueries({
          queryKey: learningInteractionKeys.threadDetails(targetThreadId),
        });
        queryClient.invalidateQueries({
          queryKey: learningInteractionKeys.threadRepliesRoot(targetThreadId),
        });
      }
    },
  });
}

export function useLockThread(defaultThreadId?: string) {
  const queryClient = useQueryClient();
  return useMutation<
    any,
    ApiError,
    { threadId?: string; payload: LockThreadRequest } | LockThreadRequest
  >({
    mutationFn: (variables) => {
      const threadId =
        "threadId" in variables && variables.threadId
          ? variables.threadId
          : defaultThreadId!;
      const payload =
        "payload" in variables && variables.payload
          ? variables.payload
          : (variables as LockThreadRequest);
      return learningInteractionsService.lockThread(threadId, payload);
    },
    onSuccess: (_data, variables) => {
      const targetThreadId =
        "threadId" in variables && variables.threadId
          ? variables.threadId
          : defaultThreadId;
      if (targetThreadId) {
        queryClient.invalidateQueries({
          queryKey: learningInteractionKeys.threadDetails(targetThreadId),
        });
      }
    },
  });
}

export function useCreateNote() {
  const queryClient = useQueryClient();
  return useMutation<
    LearningNote,
    ApiError,
    CreateNoteMutationInput,
    {
      clientId: string;
      countsChange: LessonInteractionCountChange | undefined;
    }
  >({
    networkMode: "always",
    mutationFn: ({
      __attachments: _attachments,
      __clientId = "",
      __localAttachments,
      ...payload
    }) =>
      runAction<LearningNote>(
        {
          id: payload.id,
          lane: lessonLane(payload.lessonId),
          method: "POST",
          path: "/notes",
          body: payload,
          files: __localAttachments,
          written: {
            kind: "note",
            text:
              payload.content ??
              (payload.doc ? notePlainText(payload.doc) : ""),
            clientId: __clientId,
            courseId: payload.courseId,
            lessonId: payload.lessonId,
          },
        },
        (fileId, patch) =>
          interactionCreationCoordinator.updateNoteAttachment(
            queryClient,
            __clientId,
            fileId,
            patch,
          ),
      ),
    onMutate: (payload) => {
      const {
        __attachments,
        __clientId,
        __localAttachments = [],
        ...notePayload
      } = payload;
      const record = interactionCreationCoordinator.beginNoteCreation({
        queryClient,
        context: {
          courseId: notePayload.courseId,
          lessonId: notePayload.lessonId,
        },
        payload: notePayload,
        clientId: __clientId,
        attachments:
          __localAttachments.length > 0
            ? __localAttachments.map(toInteractionAttachment)
            : __attachments,
        localAttachments: __localAttachments,
        dispatch: (notePayload) =>
          learningInteractionsService.createNote(notePayload),
      });
      const countsChange = applyLessonInteractionCountDelta(queryClient, {
        courseId: notePayload.courseId,
        lessonId: notePayload.lessonId,
        kind: "note",
        delta: 1,
      });
      return { clientId: record.clientId, countsChange };
    },
    onSuccess: (serverNote, payload, context) => {
      interactionCreationCoordinator.confirmNote(
        queryClient,
        context.clientId,
        serverNote,
      );
      void queryClient.invalidateQueries({
        queryKey: learningInteractionKeys.lessonInteractionCountsRoot(
          payload.courseId,
          payload.lessonId,
        ),
      });
    },
    onError: (_error, payload, context) => {
      if (context) {
        restoreLessonInteractionCounts(
          queryClient,
          payload.courseId,
          payload.lessonId,
          context.countsChange,
        );
        interactionCreationCoordinator.failNote(queryClient, context.clientId);
      }
    },
  });
}

/** Changed on another device too: the version not shown is a note of its own. */
function showOtherVersion(
  queryClient: ReturnType<typeof useQueryClient>,
  { otherVersionId }: LearningNote,
) {
  if (!otherVersionId) return;
  void queryClient.invalidateQueries({ queryKey: learningInteractionKeys.all });
}

/** A change to a note that waited on the device is shown on the note again. */
export function resumeNoteEdit(
  queryClient: ReturnType<typeof useQueryClient>,
  action: WaitingAction,
): void {
  const { noteId = "", text } = action.written!;
  if (optimisticEditCoordinator.get("note", noteId)) return;
  const { content, doc, basedOn } = action.body as UpdateLearningNoteRequest;
  const context = beginOptimisticEdit(queryClient, "note", {
    clientId: noteId,
    serverId: noteId,
    baseline: { content: basedOn },
    optimistic: { content: content ?? text, ...(doc ? { doc } : null) },
  });
  runAction<LearningNote>(action).then(
    (note) => {
      confirmOptimisticEdit(queryClient, note, context);
      showOtherVersion(queryClient, note);
    },
    () => {
      optimisticEditCoordinator.fail("note", noteId);
      void queryClient.invalidateQueries({
        queryKey: learningInteractionKeys.all,
      });
    },
  );
}

type UpdateNoteMutationInput = {
  noteId: string;
  /** `otherVersionId` is also the id this change is kept under. */
  payload: UpdateLearningNoteRequest & { otherVersionId: string };
  __optimistic: OptimisticEditMutationMeta;
} & LocalAttachmentEditMeta;

export function useUpdateNote() {
  const queryClient = useQueryClient();
  return useMutation<
    LearningNote,
    ApiError,
    UpdateNoteMutationInput,
    OptimisticEditMutationContext
  >({
    // Offline too: it is kept on the device, and sent when that is possible.
    networkMode: "always",
    mutationFn: ({
      noteId,
      payload,
      __optimistic: { clientId, baseline },
      __localAttachments,
      __uploadContext,
    }) => {
      const id = requireServerEntityId(noteId);
      return runAction<LearningNote>({
        id: payload.otherVersionId,
        lane: `note:${id}`,
        key: `note:${id}`,
        method: "PATCH",
        path: `/notes/${id}`,
        body: {
          ...payload,
          basedOn:
            optimisticEditCoordinator.get("note", clientId)?.baseline.content ??
            baseline.content,
        },
        tellsAge: true,
        files: __localAttachments,
        written: {
          kind: "note",
          text:
            payload.content ?? (payload.doc ? notePlainText(payload.doc) : ""),
          clientId,
          noteId: id,
          ...__uploadContext,
        },
      });
    },
    onMutate: ({ __optimistic }) =>
      beginOptimisticEdit(queryClient, "note", __optimistic),
    onSuccess: (data, variables, context) => {
      confirmOptimisticEdit(queryClient, data, context);
      showOtherVersion(queryClient, data);
      releaseSentPreviews(variables);
    },
    onError: (_error, _variables, context) => {
      if (context) rollbackOptimisticEdit(queryClient, context);
    },
  });
}

/** Brings one picture of a Notion paste into a learner's note. */
export function useImportNoteImage() {
  return useMutation<
    ImportLearnerNoteImageResponse,
    ApiError,
    { body: ImportLearnerNoteImageRequest; signal?: AbortSignal }
  >({
    mutationFn: ({ body, signal }) =>
      learningInteractionsService.importNoteImage(body, signal),
  });
}

export function useDeleteNote(courseId?: string, lessonId?: string) {
  const queryClient = useQueryClient();
  return useMutation<any, ApiError, string>({
    mutationFn: (noteId) => learningInteractionsService.deleteNote(noteId),
    onSuccess: () => {
      if (!courseId || !lessonId) return;
      void queryClient.invalidateQueries({
        queryKey: learningInteractionKeys.lessonInteractionCountsRoot(
          courseId,
          lessonId,
        ),
      });
    },
  });
}
