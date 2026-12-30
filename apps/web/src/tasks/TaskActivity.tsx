import { ClockCounterClockwiseIcon as ClockCounterClockwise } from "@phosphor-icons/react/ClockCounterClockwise";
import { DotsThreeIcon as DotsThree } from "@phosphor-icons/react/DotsThree";
import { PencilSimpleIcon as PencilSimple } from "@phosphor-icons/react/PencilSimple";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import type {
  TaskAttachment,
  TaskComment,
  TaskDetailResponse,
  TaskEvent,
} from "@veolms/contracts";
import { useEffect, useMemo, useRef, useState } from "react";

import { useSidePanel } from "../components/SidePanel";
import { TimeAgo } from "../components/TimeAgo";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import { useSidePanelVariant } from "../components/useSidePanelVariant";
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
import {
  isKeptText,
  useAccountKey,
  useKeptWriting,
  writeKept,
} from "../learning/keptWriting";
import { accountScopedStorageKey } from "../store/accountScopedStorage";
import { useAuthStore } from "../store/auth.store";
import { useSupportDraft } from "../support/useSupportDraft";
import { describeTaskEvent } from "./taskCatalog";
import { TaskProfile } from "./TaskProfile";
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

/** Where the tab keeps a half-made edit of a comment. */
const editName = (taskId: string, commentId: string) =>
  `veolms-task-comment-edit-${taskId}:${commentId}`;

/**
 * What has happened, oldest first: moves, forwards and changes as one line
 * each, comments as cards, then a box to write a new one (with files).
 */
export function TaskActivity({
  detail,
  say,
}: {
  detail: TaskDetailResponse;
  say: (text: string) => void;
}) {
  const { task } = detail;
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

  // A comment deleted meanwhile leaves no half-made edit behind.
  const viewerId = useAuthStore((state) => state.user?.id);
  useEffect(() => {
    if (!viewerId) return;
    const mine = accountScopedStorageKey(viewerId, editName(task.id, ""));
    const there = new Set(detail.comments.map((comment) => mine + comment.id));
    for (const key of Object.keys(window.sessionStorage))
      if (key.startsWith(mine) && !there.has(key)) writeKept(key, null);
  }, [viewerId, task.id, detail.comments]);

  const section = useRef<HTMLElement>(null);
  const deleted = () => {
    say("Comment deleted");
    section.current?.focus({ preventScroll: true });
  };

  return (
    // Takes the keyboard when a comment it was on is deleted.
    <section
      ref={section}
      tabIndex={-1}
      aria-label="Activity"
      className="flex flex-col gap-3 outline-none"
    >
      <h3 className="m-0 flex items-center gap-2 text-sm font-semibold text-(--text)">
        <ClockCounterClockwise
          size={16}
          aria-hidden="true"
          className="text-(--muted)"
        />
        Activity
      </h3>
      <ol className="m-0 flex list-none flex-col gap-2.5 p-0">
        {entries.map((entry) =>
          entry.kind === "event" ? (
            <EventLine key={`e${entry.event.id}`} event={entry.event} />
          ) : (
            <CommentCard
              key={entry.comment.id}
              taskId={task.id}
              comment={entry.comment}
              onDeleted={deleted}
            />
          ),
        )}
      </ol>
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
        {describeTaskEvent(event)}
      </span>
      <span className="shrink-0 text-xs whitespace-nowrap">
        <TimeAgo value={event.at} />
      </span>
    </li>
  );
}

function CommentCard({
  taskId,
  comment,
  onDeleted,
}: {
  taskId: string;
  comment: TaskComment;
  onDeleted: () => void;
}) {
  const action = useTaskCommentAction(taskId);
  // Half made it waits, also through a reload, until saved or cancelled.
  const [text, setText] = useKeptWriting(
    editName(taskId, comment.id),
    isKeptText,
  );
  const editing = comment.canChange && text !== null;
  const [deleting, setDeleting] = useState(false);
  return (
    <li className="flex gap-3 rounded-2xl bg-(--surface-strong) p-4">
      {comment.author ? (
        <TaskProfile person={comment.author} className="shrink-0 self-start">
          <DiscussionAvatar
            src={comment.author.avatarUrl}
            className="size-9"
            width={36}
            height={36}
          />
        </TaskProfile>
      ) : (
        <DiscussionAvatar
          src={null}
          className="size-9"
          width={36}
          height={36}
        />
      )}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {comment.author ? (
            <TaskProfile
              person={comment.author}
              className="text-sm! font-semibold! text-(--text) hover:underline"
            >
              {comment.author.name}
            </TaskProfile>
          ) : (
            <span className="text-sm font-semibold text-(--text)">Someone</span>
          )}
          <span className="text-xs text-(--muted)">
            <TimeAgo value={comment.createdAt} />
            {comment.editedAt ? ", edited" : ""}
          </span>
          {comment.canChange && !editing ? (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <button
                    type="button"
                    aria-label="More for this comment"
                    className={`${taskIconButtonClasses} -my-1.5 ml-auto`}
                  >
                    <DotsThree size={18} weight="bold" aria-hidden="true" />
                  </button>
                }
              />
              <DropdownMenuContent>
                <DropdownMenuItem onClick={() => setText(comment.content)}>
                  <PencilSimple aria-hidden="true" />
                  Edit comment
                </DropdownMenuItem>
                <DropdownMenuItem
                  className="text-rose-500! data-highlighted:text-rose-500!"
                  onClick={() => setDeleting(true)}
                >
                  <Trash aria-hidden="true" />
                  Delete comment
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </div>
        {deleting ? (
          <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-(--text)">
            <span className="mr-auto">
              Delete this comment? This cannot be undone.
            </span>
            <button
              type="button"
              className={taskQuietClasses}
              onClick={() => setDeleting(false)}
            >
              Keep it
            </button>
            <button
              type="button"
              className={`${taskSendClasses} bg-rose-600! text-white!`}
              disabled={action.isPending}
              onClick={() =>
                action.mutate(
                  { type: "delete", commentId: comment.id },
                  { onSuccess: onDeleted },
                )
              }
            >
              Delete comment
            </button>
          </div>
        ) : null}
        {editing ? (
          <form
            className="mt-2 flex flex-col gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              const content = text.trim();
              if (!content || action.isPending) return;
              // Also heard when the task was closed while it saved. Words
              // typed since stay.
              action
                .mutateAsync({ type: "edit", commentId: comment.id, content })
                .then(
                  () =>
                    setText((now) => (now?.trim() === content ? null : now)),
                  () => {},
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
                onClick={() => setText(null)}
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

export function CommentBox({
  taskId,
  say,
}: {
  taskId: string;
  say: (text: string) => void;
}) {
  const draft = useSupportDraft(
    "",
    tasksService.uploadAttachment,
    useAccountKey(`veolms-task-comment-${taskId}`),
  );
  const add = useAddTaskComment(taskId);
  const phone = useSidePanelVariant() === "phone";
  // On a phone the box waits as one line, unless something is written in it.
  // "pressed": the line was pressed, so the cursor goes in. "used": a kept
  // draft was touched.
  const [opened, setOpened] = useState<"pressed" | "used" | null>(null);
  const { raise, lower } = useSidePanel();
  const box = useRef<HTMLDivElement>(null);
  const empty =
    !draft.hasText && !draft.uploading && draft.attachments.length === 0;
  // Opened and left empty, a press on the task puts the one line back. Not on
  // losing focus: the box's smiley, link, file and camera windows take that.
  useEffect(() => {
    if (!opened || !empty) return;
    const fold = ({ target }: MouseEvent) => {
      const own = box.current;
      if (own?.contains(target as Node)) return;
      if (!own?.parentElement?.contains(target as Node)) return;
      setOpened(null);
      lower();
    };
    // Before the press does its own thing, which may raise the sheet again.
    document.addEventListener("click", fold, true);
    return () => document.removeEventListener("click", fold, true);
  }, [opened, empty, lower]);
  const canSend =
    draft.hasText &&
    !draft.uploading &&
    !draft.failed &&
    !add.isPending &&
    !draft.sending;
  const send = () => {
    if (!canSend) return;
    // A promise: `onSuccess` is not called once the panel moved on.
    const sent = add.mutateAsync({
      content: draft.draft.markdown,
      ...(draft.attachmentIds.length
        ? { attachmentIds: draft.attachmentIds }
        : {}),
    });
    void draft.clearOnceSent(sent);
    // A refusal shows under the box.
    sent.then(
      () => say("Comment added"),
      () => {},
    );
  };
  if (phone && !opened && !draft.hasText && draft.attachments.length === 0)
    return (
      <div className="shrink-0 border-t border-(--border) px-4 py-3">
        <button
          type="button"
          onClick={() => {
            setOpened("pressed");
            raise();
          }}
          className="h-11 w-full rounded-xl border-0 bg-(--surface-strong) px-4 text-left text-base text-(--muted)"
        >
          Write a comment…
        </button>
      </div>
    );
  return (
    <div
      ref={box}
      className="flex shrink-0 flex-col gap-2 border-t border-(--border) p-3"
      onFocus={() => setOpened((now) => now ?? "used")}
    >
      <SupportComposer
        autoFocus={opened === "pressed"}
        state={draft}
        documentId={`task-comment-${taskId}`}
        label="Comment"
        placeholder="Write a comment…"
        minHeightClassName="min-h-14"
        onSend={send}
        actions={
          <button
            type="button"
            className={taskSendClasses}
            disabled={!canSend}
            onClick={send}
          >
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
