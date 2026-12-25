import { useEffect, useRef, useState } from "react";
import { getApiError } from "../../lib/api-error";
import { CommentComposer } from "../../learning/CommentComposer";
import { CompactComposer } from "../../learning/discussion/CompactComposer";
import {
  createEmptyDiscussionDraft,
  hasDiscussionDraftContent,
  type DiscussionEntryKind,
  type DiscussionVisibility,
} from "../../learning/discussion-editor/types";
import { useCreateQuestionThread } from "../../services/coding-challenge";
import { useCodingPractice } from "../../services/coding-practice";
import {
  revokeLocalAttachmentPreview,
  type LocalComposerAttachment,
} from "../../services/learning-interactions/attachment-model";

/**
 * The "Write something..." box, which opens the site's composer. It stays
 * mounted while the posts are closed, so that what was typed into a refused
 * post is not lost.
 */
export function NewQuestionPost({
  assignmentId,
  avatar,
  closed,
  ask,
}: {
  assignmentId: string;
  avatar?: string | null;
  closed: boolean;
  ask?: string;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(createEmptyDiscussionDraft);
  const [kind, setKind] = useState<DiscussionEntryKind>("comment");
  const [visibility, setVisibility] = useState<DiscussionVisibility>("public");
  const [attachments, setAttachments] = useState<LocalComposerAttachment[]>([]);
  const create = useCreateQuestionThread(assignmentId);
  // The course and lesson, which mentions and uploads need.
  const assignment = useCodingPractice(open ? assignmentId : null).data
    ?.assignment;

  const attachmentsRef = useRef(attachments);
  attachmentsRef.current = attachments;
  useEffect(
    () => () => attachmentsRef.current.forEach(revokeLocalAttachmentPreview),
    [],
  );

  if (closed && !create.error) return null;

  const tooLong = draft.markdown.length > 20_000;
  const canSubmit =
    !tooLong && (hasDiscussionDraftContent(draft) || attachments.length > 0);

  const submit = async (onPosted?: () => void) => {
    try {
      await create.mutateAsync({
        payload: {
          kind: kind === "question" ? "question" : "comment",
          visibility: visibility === "unlisted" ? "unlisted" : "public",
          content: draft.markdown || draft.plainText.trim(),
        },
        attachments,
        context: assignment?.lessonId
          ? {
              courseId: assignment.courseId,
              lessonId: assignment.lessonId,
              codingAssignmentId: assignmentId,
            }
          : undefined,
      });
    } catch {
      return false;
    }
    attachments.forEach(revokeLocalAttachmentPreview);
    onPosted?.();
    setDraft(createEmptyDiscussionDraft());
    setOpen(false);
    return true;
  };

  return (
    <div>
      {open ? (
        <CommentComposer
          draft={draft}
          avatar={avatar}
          documentId={`question-post-${assignmentId}`}
          entryKind={kind}
          visibility={visibility}
          capabilities={{
            allowComments: true,
            allowQa: true,
            allowNotes: false,
          }}
          invalid={tooLong}
          canSubmit={canSubmit}
          isSubmitting={create.isPending}
          attachments={attachments}
          onAttachmentsChange={setAttachments}
          onDraftChange={setDraft}
          onEntryKindChange={setKind}
          onVisibilityChange={setVisibility}
          onSubmit={submit}
          onClose={() => setOpen(false)}
          courseId={assignment?.courseId}
          lessonId={assignment?.lessonId ?? undefined}
          autoFocus
        />
      ) : (
        <CompactComposer
          draft={draft}
          attachmentCount={attachments.length}
          avatar={avatar}
          label={ask ?? "Write something"}
          promptText={ask}
          onOpen={() => setOpen(true)}
        />
      )}
      {create.error && (
        <p role="alert" className="mt-2 mb-0 text-sm text-rose-500">
          {getApiError(create.error).message}
        </p>
      )}
    </div>
  );
}
