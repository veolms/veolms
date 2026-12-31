import type { QueryClient } from "@tanstack/react-query";
import { useQueryClient } from "@tanstack/react-query";
import type {
  CreateLearningNoteRequest,
  CreateLearningReplyRequest,
  CreateLearningThreadRequest,
  LearningNote,
  LearningReply,
  LearningThread,
} from "@veolms/contracts";
import { useEffect } from "react";
import { getApiError } from "../../lib/api-error";
import type { WaitingAction } from "../../lib/waitingActionsDb";
import {
  discardAction,
  resumeWaitingActions,
  runAction,
  waitingWritten,
} from "../waitingActions";
import {
  createClientEntityId,
  toInteractionAttachment,
  type LocalComposerAttachment,
} from "./attachment-model";
import { interactionCreationCoordinator } from "./interaction-creation-coordinator";
import {
  resumeNoteEdit,
  type useCreateReply,
} from "./learning-interactions.mutations";

/** The post is gone, or this learner may not open it any more. */
const isPostGone = (error: unknown) =>
  [403, 404, 410].includes(getApiError(error).status);

/**
 * Shows a reply at once and sends it when that is possible, also after the
 * comment it answers, when that one still waits itself.
 */
export function sendReply({
  queryClient,
  send,
  parentClientId,
  parentServerId,
  content,
  attachments,
  onCreateFailure,
  onFailure,
}: {
  queryClient?: QueryClient;
  send: ReturnType<typeof useCreateReply>["mutateAsync"];
  parentClientId: string;
  parentServerId?: string;
  content: string;
  attachments: LocalComposerAttachment[];
  /** Puts the words back into the reply box of this post. */
  onCreateFailure?: (postId: string) => void;
  onFailure?: () => void;
}): void {
  const clientId = createClientEntityId("reply");
  const payload = { id: crypto.randomUUID(), content };
  const dispatch = (postId: string) =>
    send({
      ...payload,
      __serverThreadId: postId,
      __clientId: clientId,
      __localAttachments: attachments,
    });

  // The post has no server id yet, but it is known which it will get: the
  // reply is kept now, behind it, and not only once the post has arrived.
  const comingId = parentServerId
    ? undefined
    : interactionCreationCoordinator.getThreadRecord(parentClientId)?.payload
        .id;

  interactionCreationCoordinator.beginReplyCreation({
    queryClient,
    parentClientId,
    parentServerId,
    payload,
    clientId,
    attachments: attachments.map(toInteractionAttachment),
    localAttachments: attachments,
    dispatch: async (postId) => {
      try {
        return await dispatch(postId);
      } catch (error) {
        // Here, not in `onFailure`: that is not called once the session has
        // ended, which is one of the ways a reply is refused. A post that is
        // gone has no reply box to put the words in: they stay on the device.
        if (!isPostGone(error)) {
          onCreateFailure?.(postId);
          void discardAction(payload.id);
        }
        throw error;
      }
    },
    onFailure,
  });
  if (comingId) void dispatch(comingId).catch(() => undefined);
}

/** With what was kept of its files on this device shown again. */
const filesOf = (action: WaitingAction): LocalComposerAttachment[] =>
  (action.files ?? []).map((file) =>
    file.localPreviewUrl
      ? { ...file, localPreviewUrl: URL.createObjectURL(file.file) }
      : file,
  );

function restoreThread(queryClient: QueryClient, action: WaitingAction) {
  const { clientId, courseId = "", lessonId = "" } = action.written!;
  if (interactionCreationCoordinator.getThreadRecord(clientId)) return;
  const localAttachments = filesOf(action);
  interactionCreationCoordinator.beginThreadCreation({
    queryClient,
    context: { courseId, lessonId },
    payload: action.body as unknown as CreateLearningThreadRequest,
    author: {
      clientId,
      attachments: localAttachments.map(toInteractionAttachment),
    },
    localAttachments,
  });
  runAction<LearningThread>(action).then(
    (thread) =>
      interactionCreationCoordinator.confirmThread(
        queryClient,
        clientId,
        thread,
      ),
    () => interactionCreationCoordinator.failThread(queryClient, clientId),
  );
}

function restoreNote(queryClient: QueryClient, action: WaitingAction) {
  const { clientId, courseId = "", lessonId = "" } = action.written!;
  const isShown = interactionCreationCoordinator
    .getActiveNoteRecords()
    .some((record) => record.clientId === clientId);
  if (isShown) return;
  const localAttachments = filesOf(action);
  interactionCreationCoordinator.beginNoteCreation({
    queryClient,
    context: { courseId, lessonId },
    payload: action.body as unknown as CreateLearningNoteRequest,
    clientId,
    attachments: localAttachments.map(toInteractionAttachment),
    localAttachments,
    dispatch: () => runAction<LearningNote>(action),
  });
  runAction<LearningNote>(action).then(
    (note) =>
      interactionCreationCoordinator.confirmNote(queryClient, clientId, note),
    () => interactionCreationCoordinator.failNote(queryClient, clientId),
  );
}

/**
 * Comments and notes of this lesson that waited on the device from before
 * the page was opened are in the list again, as still to be sent.
 */
export function useWaitingInLesson(courseId?: string, lessonId?: string) {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!courseId || !lessonId) return undefined;
    let left = false;
    void resumeWaitingActions().then(() => {
      if (left) return;
      const here = waitingWritten(
        (written) =>
          written.kind !== "reply" &&
          written.courseId === courseId &&
          written.lessonId === lessonId,
      );
      for (const action of here) {
        if (action.written!.noteId) resumeNoteEdit(queryClient, action);
        else if (action.written!.kind === "note")
          restoreNote(queryClient, action);
        else restoreThread(queryClient, action);
      }
    });
    return () => {
      left = true;
    };
  }, [queryClient, courseId, lessonId]);
}

/** The same for the replies to one post. */
export function useWaitingReplies(
  parentClientId?: string,
  parentServerId?: string,
) {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!parentClientId) return undefined;
    let left = false;
    void resumeWaitingActions().then(() => {
      if (left) return;
      const postId =
        parentServerId ??
        interactionCreationCoordinator.getThreadRecord(parentClientId)?.payload
          .id;
      const here = waitingWritten(
        (written) => written.kind === "reply" && written.threadId === postId,
      );
      for (const action of here) {
        const { clientId } = action.written!;
        if (interactionCreationCoordinator.getReplyRecord(clientId)) continue;
        const localAttachments = filesOf(action);
        interactionCreationCoordinator.beginReplyCreation({
          queryClient,
          parentClientId,
          parentServerId,
          payload: action.body as unknown as CreateLearningReplyRequest,
          clientId,
          attachments: localAttachments.map(toInteractionAttachment),
          localAttachments,
          dispatch: () => runAction<LearningReply>(action),
        });
      }
    });
    return () => {
      left = true;
    };
  }, [queryClient, parentClientId, parentServerId]);
}
