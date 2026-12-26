import { PaperPlaneRightIcon as PaperPlaneRight } from "@phosphor-icons/react/PaperPlaneRight";
import { PencilSimpleIcon as PencilSimple } from "@phosphor-icons/react/PencilSimple";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import type {
  TaskAttachment,
  TaskComment,
  TaskDetailResponse,
  TaskEvent,
} from "@veolms/contracts";
import { useMemo, useState } from "react";

import { TimeAgo } from "../components/TimeAgo";
import { DiscussionAvatar } from "../learning/DiscussionAvatar";
import { DiscussionAttachmentsList } from "../learning/discussion-attachments/DiscussionAttachmentsList";
import type { DiscussionAttachmentItem } from "../learning/discussion-attachments/types";
import { DiscussionMarkdown } from "../learning/discussion-editor/DiscussionMarkdown";
import { createDiscussionDraft } from "../learning/discussion-editor/types";
import {
  taskFileUrl,
  tasksService,
  useAddTaskComment,
  useTaskCommentAction,
} from "../services/tasks";
import { SupportComposer } from "../support/SupportComposer";
import { useAuthStore } from "../store/auth.store";
import { useSupportDraft } from "../support/useSupportDraft";
import { describeTaskEvent } from "./taskCatalog";
import {
  taskFieldClasses,
  taskIconButtonClasses,
  taskQuietClasses,
  taskSendClasses,
} from "./taskStyles";

export function toTaskAttachmentItems(
  attachments: readonly TaskAttachment[],
): DiscussionAttachmentItem[] {
  return attachments.map((attachment) => ({
    id: attachment.id,
    fileName: attachment.name,
    fileUrl: taskFileUrl(attachment.url),
    mimeType: attachment.mimeType,
    fileSize: attachment.size,
    width: attachment.width ?? undefined,
    height: attachment.height ?? undefined,
    mediaType: attachment.mimeType.startsWith("image/")
      ? "image"
      : attachment.mimeType.startsWith("video/")
        ? "video"
        : attachment.mimeType.startsWith("audio/")
          ? "audio"
          : "document",
  }));
}

type Entry =
  | { kind: "event"; at: string; event: TaskEvent }
  | { kind: "comment"; at: string; comment: TaskComment };

/**
 * What has happened, oldest first: moves, forwards and changes as one line
 * each, comments as cards, then a box to write a new one (with files).
 */
export function TaskActivity({ detail }: { detail: TaskDetailResponse }) {
  const { task } = detail;
  const viewerId = useAuthStore((state) => state.user?.id);
  const entries = useMemo<Entry[]>(() => {
    // Comments and files have their own card; their event would repeat them.
    const lines: Entry[] = detail.events
      .filter(
        (event) => event.kind !== "comment" && event.kind !== "attachment",
      )
      .map((event) => ({ kind: "event", at: event.at, event }));
    const cards: Entry[] = detail.comments.map((comment) => ({
      kind: "comment",
      at: comment.createdAt,
      comment,
    }));
    return [...lines, ...cards].sort(
      (a, b) => new Date(a.at).getTime() - new Date(b.at).getTime(),
    );
  }, [detail.events, detail.comments]);

  return (
    <section aria-label="Activity" className="flex flex-col gap-3">
      <h3 className="m-0 text-sm font-semibold text-(--text)">Activity</h3>
      <ol className="m-0 flex list-none flex-col gap-2.5 p-0">
        {entries.map((entry) =>
          entry.kind === "event" ? (
            <EventLine key={`e${entry.event.id}`} event={entry.event} />
          ) : (
            <CommentCard
              key={entry.comment.id}
              taskId={task.id}
              comment={entry.comment}
            />
          ),
        )}
      </ol>
      <CommentBox key={`${viewerId}:${task.id}`} taskId={task.id} />
    </section>
  );
}

function EventLine({ event }: { event: TaskEvent }) {
  return (
    <li className="flex items-start gap-2.5 text-[0.82rem] text-(--muted)">
      <DiscussionAvatar
        src={event.actor?.avatarUrl ?? null}
        className="mt-0.5 size-5"
        width={20}
        height={20}
      />
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        <span className="font-semibold text-(--text-secondary)">
          {event.actor?.name ?? "Someone"}
        </span>{" "}
        {describeTaskEvent(event)} · <TimeAgo value={event.at} />
      </span>
    </li>
  );
}

function CommentCard({
  taskId,
  comment,
}: {
  taskId: string;
  comment: TaskComment;
}) {
  const action = useTaskCommentAction(taskId);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(comment.content);
  return (
    <li className="flex gap-3 rounded-2xl bg-(--surface-strong) p-4">
      <DiscussionAvatar
        src={comment.author?.avatarUrl ?? null}
        className="size-9"
        width={36}
        height={36}
      />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-sm font-semibold text-(--text)">
            {comment.author?.name ?? "Someone"}
          </span>
          <span className="text-xs text-(--muted)">
            <TimeAgo value={comment.createdAt} />
            {comment.editedAt ? " (edited)" : ""}
          </span>
          {comment.canChange && !editing ? (
            <span className="ml-auto flex gap-0.5">
              <button
                type="button"
                aria-label="Edit comment"
                title="Edit"
                onClick={() => {
                  setText(comment.content);
                  setEditing(true);
                }}
                className={taskIconButtonClasses}
              >
                <PencilSimple size={15} aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label="Delete comment"
                title="Delete"
                disabled={action.isPending}
                onClick={() =>
                  action.mutate({ type: "delete", commentId: comment.id })
                }
                className={taskIconButtonClasses}
              >
                <Trash size={15} aria-hidden="true" />
              </button>
            </span>
          ) : null}
        </div>
        {editing ? (
          <form
            className="mt-2 flex flex-col gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              const content = text.trim();
              if (!content || action.isPending) return;
              action.mutate(
                { type: "edit", commentId: comment.id, content },
                { onSuccess: () => setEditing(false) },
              );
            }}
          >
            <textarea
              value={text}
              onChange={(event) => setText(event.target.value)}
              rows={3}
              aria-label="Edit comment"
              className={`${taskFieldClasses} h-auto min-h-20 py-2.5`}
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                className={taskQuietClasses}
                onClick={() => setEditing(false)}
              >
                Cancel
              </button>
              <button
                type="submit"
                className={taskSendClasses}
                disabled={!text.trim() || action.isPending}
              >
                Save
              </button>
            </div>
          </form>
        ) : (
          <div className="mt-1.5">
            <DiscussionMarkdown
              content={createDiscussionDraft(comment.content)}
              preserveSoftBreaks
              label={`Comment from ${comment.author?.name ?? "someone"}`}
              className="text-[0.92rem] leading-7 text-(--text-secondary) [overflow-wrap:anywhere]"
            />
            {comment.attachments.length > 0 ? (
              <DiscussionAttachmentsList
                attachments={toTaskAttachmentItems(comment.attachments)}
                className="mt-3"
              />
            ) : null}
          </div>
        )}
        {action.error ? (
          <p role="alert" className="m-0 mt-2 text-xs text-rose-500">
            {action.error.message}
          </p>
        ) : null}
      </div>
    </li>
  );
}

function CommentBox({ taskId }: { taskId: string }) {
  const viewerId = useAuthStore((state) => state.user?.id);
  const draft = useSupportDraft(
    "",
    tasksService.uploadAttachment,
    `${viewerId}:task:${taskId}`,
  );
  const add = useAddTaskComment(taskId);
  const canSend =
    draft.hasText && !draft.uploading && !draft.failed && !add.isPending;
  const send = () => {
    if (!canSend) return;
    // A promise: `onSuccess` is not called once the panel moved on.
    draft.clearOnceSent(
      add.mutateAsync({
        content: draft.draft.markdown,
        ...(draft.attachmentIds.length
          ? { attachmentIds: draft.attachmentIds }
          : {}),
      }),
    );
  };
  return (
    <div className="flex flex-col gap-2">
      <SupportComposer
        state={draft}
        documentId={`task-comment-${taskId}`}
        label="Comment"
        placeholder="Write a comment, add a screenshot or a video…"
        minHeightClassName="min-h-20"
        onSend={send}
        actions={
          <button
            type="button"
            className={taskSendClasses}
            disabled={!canSend}
            onClick={send}
          >
            <PaperPlaneRight size={17} weight="fill" aria-hidden="true" />
            {add.isPending ? "Sending…" : "Comment"}
          </button>
        }
      />
      {add.error ? (
        <p role="alert" className="m-0 text-xs font-medium text-rose-500">
          {add.error.message}
        </p>
      ) : null}
    </div>
  );
}
