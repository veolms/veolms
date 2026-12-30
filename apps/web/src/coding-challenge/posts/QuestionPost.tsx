import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { getApiError } from "../../lib/api-error";
import { CommentCard, InlineEditForm } from "../../learning/CommentCard";
import { LESSON_CARD_ACTIVE_SURFACE } from "../../learning/lessonCardSurfaces";
import {
  createDiscussionDraft,
  type DiscussionDraft,
} from "../../learning/discussion-editor/types";
import {
  discussionCommentPath,
  reportPostPath,
} from "../../learning/discussionLinks";
import { editFilesToSend, type EditFiles } from "../../learning/editFiles";
import { watchVisitor } from "../../learning/discussion/keepEntryCentered";
import { adaptLearningThreadToComment } from "../../learning/learning-threads.adapter";
import { questionPostsKeys } from "../../services/coding-challenge";
import {
  desiredStateCoordinator,
  learningInteractionKeys,
  optimisticDeletionCoordinator,
  revokeLocalAttachmentPreview,
  useDeleteThread,
  useUpdateThread,
  type LearningThreadEntity,
} from "../../services/learning-interactions";
import { bringIntoView } from "../shared/bringIntoView";
import { QuestionReplyBox } from "./QuestionReplyBox";

/** A post a link led to. */
export interface LinkedPost {
  replyId: string | null;
  onClear: () => void;
}

/** One post about a question, with its replies and the reply box under it. */
export function QuestionPost({
  assignmentId,
  thread,
  currentUser,
  linked,
  onReplyRefused,
  onNotice,
}: {
  assignmentId: string;
  thread: LearningThreadEntity;
  /** Null for a visitor, who only reads. */
  currentUser: { name: string; avatar: string } | null;
  linked: LinkedPost | null;
  onReplyRefused: (thread: LearningThreadEntity) => void;
  onNotice: (message: string) => void;
}) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  // A practice page has the course's slug; elsewhere its id stands in.
  const { courseSlug = thread.courseId } = useParams();
  const updateThread = useUpdateThread();
  const deleteThread = useDeleteThread();
  const comment = adaptLearningThreadToComment(thread);
  const threadId = thread.id;

  const [replying, setReplying] = useState(false);
  const [focusRequest, setFocusRequest] = useState(0);
  const openReply = () => {
    setReplying(true);
    setFocusRequest((request) => request + 1);
  };

  const [edit, setEdit] = useState<DiscussionDraft | null>(null);
  // Pictures added to the edit.
  const [files, setFiles] = useState<EditFiles>([]);
  const [fileError, setFileError] = useState<string | null>(null);
  const editError =
    fileError ??
    (updateThread.error && getApiError(updateThread.error).message);
  const saveEdit = async () => {
    if (!edit || updateThread.isPending) return;
    setFileError(null);
    try {
      await updateThread.mutateAsync({
        threadId,
        payload: { content: edit.markdown || edit.plainText.trim() },
        ...editFilesToSend(files, thread.attachments, {
          courseId: thread.courseId,
          lessonId: thread.lessonId ?? "",
          codingAssignmentId: assignmentId,
        })?.upload,
      });
    } catch {
      return;
    }
    await Promise.all(
      [
        questionPostsKeys.assignment(assignmentId),
        learningInteractionKeys.threadDetails(threadId),
      ].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
    );
    setEdit(null);
    setFiles([]);
  };

  // A link brings its post into view once; a linked reply is brought into
  // view by the card, once its page of replies is in.
  const [pulsed, setPulsed] = useState(false);
  const itemRef = useRef<HTMLLIElement>(null);
  const isLinked = linked !== null;
  const linkedReplyId = linked?.replyId ?? null;
  // A reply that loads late does not move a page the visitor has moved.
  const visitor = useRef<ReturnType<typeof watchVisitor> | null>(null);
  useEffect(() => {
    if (!isLinked) return undefined;
    visitor.current = watchVisitor();
    return visitor.current.stop;
  }, [isLinked, linkedReplyId]);
  useEffect(() => {
    setPulsed(false);
    if (!isLinked || linkedReplyId) return;
    if (itemRef.current) bringIntoView(itemRef.current, "center");
    itemRef.current?.querySelector("article")?.focus({ preventScroll: true });
  }, [isLinked, linkedReplyId]);

  return (
    <li ref={itemRef}>
      {edit ? (
        <>
          <InlineEditForm
            documentId={`question-post-edit-${threadId}`}
            label="Edit post"
            value={edit}
            courseId={thread.courseId}
            onChange={setEdit}
            files={files}
            onAddFile={(file) => setFiles((now) => [...now, file])}
            onRemoveFile={(id) => {
              files
                .filter((file) => file.id === id)
                .forEach(revokeLocalAttachmentPreview);
              setFiles((now) => now.filter((file) => file.id !== id));
            }}
            onFileError={setFileError}
            unsaved={files.length > 0 || edit.markdown !== thread.content}
            onCancel={() => {
              updateThread.reset();
              files.forEach(revokeLocalAttachmentPreview);
              setFiles([]);
              setFileError(null);
              setEdit(null);
            }}
            onSave={() => void saveEdit()}
          />
          {editError && (
            <p role="alert" className="mt-1 mb-0 text-sm text-rose-500">
              {editError}
            </p>
          )}
        </>
      ) : (
        <CommentCard
          comment={comment}
          isBackendMode
          courseId={thread.courseId}
          canParticipate={currentUser !== null}
          shareUrl={discussionCommentPath({
            courseId: thread.courseId,
            threadId,
            codingAssignmentId: assignmentId,
            courseSlug,
          })}
          showReplies={replying && (comment.replies ?? 0) > 0}
          isDeepLinkTarget={isLinked}
          showHighlightedLabel={isLinked}
          highlightClass={`rounded-xl outline-none! ${LESSON_CARD_ACTIVE_SURFACE}`}
          isHighlighted={isLinked && !pulsed}
          onHighlightShown={() => setPulsed(true)}
          linkedHighlight={
            linked
              ? {
                  replyId: linked.replyId,
                  viaEmail: false,
                  hasVisitorActed: () => visitor.current?.hasActed() ?? false,
                  onClear: linked.onClear,
                }
              : null
          }
          onOpenThread={
            currentUser && !comment.isLocked ? openReply : undefined
          }
          onLike={(_id, liked, reaction) =>
            desiredStateCoordinator.setLiked({
              targetType: "thread",
              targetId: comment.id as string,
              serverId: threadId,
              desiredLiked: liked,
              reaction,
              currentBaseline: Boolean(comment.liked),
              currentBaselineReaction: comment.userReaction ?? null,
              queryClient,
            })
          }
          // No bookmark and no follow: the lists of those cannot ask who solved
          // what, so a post saved there would never be seen again.
          onToggleLockThread={(_id, locked) => {
            desiredStateCoordinator.setLocked({
              threadId,
              desiredLocked: locked,
              currentBaseline: !locked,
              queryClient,
              onFailure: () => onNotice("The post could not be locked."),
            });
          }}
          onToggleAcceptReply={(_id, _replyId, accepted, serverReplyId) => {
            if (!serverReplyId) return;
            desiredStateCoordinator.setAcceptedAnswer({
              threadId,
              desiredAcceptedReplyId: accepted ? serverReplyId : null,
              currentBaselineReplyId: comment.acceptedAnswerId ?? null,
              queryClient,
              onFailure: () =>
                onNotice("The accepted answer could not be changed."),
            });
          }}
          onEdit={() => setEdit(createDiscussionDraft(thread.content))}
          onDelete={() => {
            optimisticDeletionCoordinator.begin({
              kind: "thread",
              clientId: comment.id as string,
              serverId: threadId,
              queryClient,
              commit: async () => {
                await deleteThread.mutateAsync(threadId);
                await queryClient.invalidateQueries({
                  queryKey: questionPostsKeys.assignment(assignmentId),
                });
              },
              onFailure: () =>
                onNotice("Couldn't delete this post. Please try again."),
            });
          }}
          onEditFailure={() => onNotice("Couldn't save this reply.")}
          onDeleteFailure={onNotice}
          onCopyTextNotice={onNotice}
          onReport={(target) => {
            if (typeof target !== "object") return;
            const reply = target.targetType === "reply";
            navigate(
              reportPostPath({
                postPath: discussionCommentPath({
                  courseId: thread.courseId,
                  threadId,
                  replyId: reply ? target.serverId : undefined,
                  codingAssignmentId: assignmentId,
                  courseSlug,
                }),
                kind: reply ? "reply" : "comment",
                authorName: target.authorName,
                courseId: thread.courseId,
              }),
            );
          }}
        />
      )}
      {replying && currentUser && !comment.isLocked && (
        <QuestionReplyBox
          assignmentId={assignmentId}
          thread={thread}
          authorName={comment.name}
          currentUser={currentUser}
          focusRequest={focusRequest}
          onRequestFocus={() => setFocusRequest((request) => request + 1)}
          onFocusHandled={() => setFocusRequest(0)}
          onRefused={() => onReplyRefused(thread)}
          onCancel={() => setReplying(false)}
        />
      )}
    </li>
  );
}
