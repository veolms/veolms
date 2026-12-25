import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { getApiError } from "../../lib/api-error";
import { ThreadReplyComposer } from "../../learning/ThreadReplyComposer";
import type { DiscussionDraft } from "../../learning/discussion-editor/types";
import {
  isDiscussionClosed,
  questionPostsKeys,
} from "../../services/coding-challenge";
import {
  learningInteractionKeys,
  useCreateReply,
  type LearningThreadEntity,
} from "../../services/learning-interactions";
import {
  revokeLocalAttachmentPreview,
  type LocalComposerAttachment,
} from "../../services/learning-interactions/attachment-model";

/** The reply box under a post. */
export function QuestionReplyBox({
  assignmentId,
  thread,
  authorName,
  currentUser,
  focusRequest,
  onRequestFocus,
  onFocusHandled,
  onRefused,
  onCancel,
}: {
  assignmentId: string;
  thread: LearningThreadEntity;
  authorName: string;
  currentUser: { name: string; avatar: string };
  focusRequest: number;
  onRequestFocus: () => void;
  onFocusHandled: () => void;
  /** The posts have closed: the box must stay, with what was typed. */
  onRefused: () => void;
  onCancel: () => void;
}) {
  const queryClient = useQueryClient();
  const [error, setError] = useState("");
  const createReply = useCreateReply(
    thread.id,
    thread.lessonId
      ? {
          courseId: thread.courseId,
          lessonId: thread.lessonId,
          codingAssignmentId: assignmentId,
        }
      : undefined,
  );
  const refetch = () =>
    Promise.all(
      [
        questionPostsKeys.assignment(assignmentId),
        learningInteractionKeys.threadRepliesRoot(thread.id),
        learningInteractionKeys.threadDetails(thread.id),
      ].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
    );

  const submit = async (
    draft: DiscussionDraft,
    attachments: LocalComposerAttachment[] = [],
  ) => {
    setError("");
    try {
      await createReply.mutateAsync({
        content: draft.markdown || draft.plainText.trim(),
        __localAttachments: attachments,
      });
    } catch (failure) {
      if (isDiscussionClosed(failure)) {
        setError(getApiError(failure).message);
        onRefused();
        void refetch();
      }
      return false;
    }
    attachments.forEach(revokeLocalAttachmentPreview);
    void refetch();
    return true;
  };

  return (
    <div
      className="mt-2 pl-8 sm:pl-14"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        if (document.querySelector('[role="listbox"]')) return;
        event.preventDefault();
        event.stopPropagation();
        onCancel();
      }}
    >
      <ThreadReplyComposer
        entry={{ id: thread.id, name: authorName }}
        currentUser={currentUser}
        focusRequest={focusRequest}
        editorReady
        onRequestFocus={onRequestFocus}
        onFocusHandled={onFocusHandled}
        onSubmit={submit}
        courseId={thread.courseId}
        className="grid overflow-hidden rounded-xl bg-[color-mix(in_srgb,var(--surface)_72%,transparent)]"
      />
      {error && (
        <p role="alert" className="mt-1 mb-0 text-sm text-rose-500">
          {error}
        </p>
      )}
      <div className="flex justify-end">
        <button
          type="button"
          onClick={onCancel}
          className="min-h-11 cursor-pointer rounded-lg border-0 bg-transparent px-3 text-sm font-semibold text-(--text-secondary) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-(--accent)"
        >
          Cancel reply
        </button>
      </div>
    </div>
  );
}
