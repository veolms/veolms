import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { ChatsCircleIcon as ChatsCircle } from "@phosphor-icons/react/ChatsCircle";
import { LinkSimpleIcon as LinkSimple } from "@phosphor-icons/react/LinkSimple";
import { PencilSimpleIcon as PencilSimple } from "@phosphor-icons/react/PencilSimple";
import {
  TASK_DESCRIPTION_MAX_LENGTH,
  TASK_TITLE_MAX_CHARS,
  type TaskDetailResponse,
} from "@veolms/contracts";
import { useEffect, useRef, useState } from "react";

import { LoadError } from "../components/LoadError";
import { useSavedPanel } from "../components/useSavedPanel";
import {
  SidePanel,
  SidePanelHeader,
  sidePanelIconButtonClasses,
  UnsavedPanelGuard,
  type SidePanelStep,
} from "../components/SidePanel";
import { DiscussionAttachmentsList } from "../learning/discussion-attachments/DiscussionAttachmentsList";
import { DiscussionMarkdown } from "../learning/discussion-editor/DiscussionMarkdown";
import { createDiscussionDraft } from "../learning/discussion-editor/types";
import { copyTextToClipboard } from "../lib/clipboard";
import { beneathBackEntry } from "../navigation/useBackDismiss";
import { ConfirmDeleteModal } from "../ConfirmDeleteModal";
import { useDeleteTask, useTask, useUpdateTask } from "../services/tasks";
import { useAuthStore } from "../store/auth.store";
import { ForwardDialog } from "./ForwardDialog";
import { NewTaskForm } from "./NewTaskForm";
import { TaskActivity, toTaskAttachmentItems } from "./TaskActivity";
import { TaskProperties } from "./TaskProperties";
import {
  taskFieldClasses,
  taskIconButtonClasses,
  taskQuietClasses,
  taskSendClasses,
} from "./taskStyles";

export interface TaskPanelProps {
  /** The task shown, "new" for one being made; none while nothing is open. */
  taskId: string | null;
  onClose: () => void;
  onCreated: (taskId: string) => void;
  /** Shows this one again (the last one shown). */
  onReopen: (taskId: string) => void;
  step: SidePanelStep;
}

/** In place of a task's number, in the address too. */
export const NEW_TASK = "new";

/** The task opened from the list, or a new one, beside it. */
export function TaskPanel({
  taskId,
  onClose,
  onCreated,
  onReopen,
  step,
}: TaskPanelProps) {
  return (
    <SidePanel
      itemId={taskId}
      noun="task"
      storageKey="veolms-tasks-panel-width"
      onClose={onClose}
      onReopen={onReopen}
      step={taskId === NEW_TASK ? undefined : step}
    >
      {taskId === NEW_TASK ? (
        <NewTaskForm
          onClose={onClose}
          onCreated={(id) => beneathBackEntry(() => onCreated(id))}
        />
      ) : (
        taskId && <PanelContent taskId={taskId} onClose={onClose} />
      )}
    </SidePanel>
  );
}

function PanelContent({
  taskId,
  onClose,
}: {
  taskId: string;
  onClose: () => void;
}) {
  const task = useTask(taskId);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState(false);
  // The next one starts at its top.
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
  }, [taskId]);
  const copyLink = async () => {
    const url = new URL(window.location.href);
    url.search = "";
    url.pathname = `/tasks/${taskId}`;
    if (await copyTextToClipboard(url.toString())) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <SidePanelHeader
        title={
          <>
            Tasks
            <span aria-hidden="true"> / </span>
            <span className="font-mono font-semibold text-(--text-secondary)">
              #{taskId}
            </span>
          </>
        }
        actions={
          <button
            type="button"
            onClick={() => void copyLink()}
            aria-label="Copy link"
            title={copied ? "Link copied" : "Copy link"}
            className={sidePanelIconButtonClasses}
          >
            {copied ? (
              <Check size={16} weight="bold" aria-hidden="true" />
            ) : (
              <LinkSimple size={16} aria-hidden="true" />
            )}
          </button>
        }
      />

      <div
        ref={scrollRef}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-5 pb-6 max-sm:px-4"
      >
        {task.isPending ? (
          <div className="flex flex-col gap-4" aria-hidden="true">
            <span className="block h-6 w-3/4 rounded bg-(--surface-strong)" />
            <span className="block h-32 rounded-2xl bg-(--surface-strong)" />
            <span className="block h-40 rounded-2xl bg-(--surface-strong)" />
          </div>
        ) : !task.data ? (
          <LoadError
            subject="this task"
            error={task.error}
            onRetry={() => void task.refetch()}
          />
        ) : (
          <TaskView detail={task.data} onDeleted={onClose} />
        )}
      </div>
    </div>
  );
}

/** The task: its title and text, Properties, then Activity. */
function TaskView({
  detail,
  onDeleted,
}: {
  detail: TaskDetailResponse;
  onDeleted: () => void;
}) {
  const { task, canChange } = detail;
  const viewerId = useAuthStore((state) => state.user?.id);
  const remove = useDeleteTask();
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  // Its maker, or a task manager, may delete it.
  const canDelete =
    detail.canManage || (viewerId != null && task.createdBy?.id === viewerId);
  const update = useUpdateTask(task.id);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(task.title);
  const [description, setDescription] = useState(detail.description);
  const [forwarding, setForwarding] = useState(false);
  // Another task, or a change from elsewhere, replaces what is being typed.
  useEffect(() => {
    setEditing(false);
    setTitle(task.title);
    setDescription(detail.description);
  }, [task.id, task.title, detail.description]);

  const save = () => {
    const nextTitle = title.trim();
    if (!nextTitle || update.isPending) return;
    update.mutate(
      {
        ...(nextTitle !== task.title ? { title: nextTitle } : {}),
        ...(description !== detail.description ? { description } : {}),
      },
      { onSuccess: () => setEditing(false) },
    );
  };
  const unchanged =
    title.trim() === task.title && description === detail.description;
  // Deleting the task closes it without asking about an edit of it.
  const { allows, done } = useSavedPanel(onDeleted);

  return (
    <div className="flex flex-col gap-5">
      <UnsavedPanelGuard unsaved={editing && !unchanged} allows={allows} />
      <header className="flex flex-col gap-1.5">
        {editing ? (
          <form
            className="flex flex-col gap-2.5"
            onSubmit={(event) => {
              event.preventDefault();
              if (unchanged) setEditing(false);
              else save();
            }}
          >
            <input
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              maxLength={TASK_TITLE_MAX_CHARS}
              aria-label="Title"
              autoFocus
              className={taskFieldClasses}
            />
            <textarea
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              maxLength={TASK_DESCRIPTION_MAX_LENGTH}
              rows={5}
              aria-label="Details"
              placeholder="Details"
              className={`${taskFieldClasses} h-auto min-h-28 py-2.5`}
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                className={taskQuietClasses}
                onClick={() => {
                  setTitle(task.title);
                  setDescription(detail.description);
                  setEditing(false);
                }}
              >
                Cancel
              </button>
              <button
                type="submit"
                className={taskSendClasses}
                disabled={!title.trim() || unchanged || update.isPending}
              >
                {update.isPending ? "Saving…" : "Save"}
              </button>
            </div>
            {update.error ? (
              <p role="alert" className="m-0 text-xs text-rose-500">
                {update.error.message}
              </p>
            ) : null}
          </form>
        ) : (
          <div className="flex items-start gap-2">
            <h2 className="m-0 min-w-0 flex-1 text-xl leading-snug font-bold tracking-[-0.02em] text-(--text) [overflow-wrap:anywhere] sm:text-[1.4rem]">
              {task.title}
            </h2>
            {canChange ? (
              <button
                type="button"
                onClick={() => setEditing(true)}
                aria-label="Edit title and details"
                title="Edit"
                className={taskIconButtonClasses}
              >
                <PencilSimple size={16} aria-hidden="true" />
              </button>
            ) : null}
          </div>
        )}
        {!editing && task.source.kind === "chat" ? (
          <p className="m-0 inline-flex items-center gap-1.5 text-xs text-(--muted)">
            <ChatsCircle size={14} aria-hidden="true" />
            {task.source.roomTitle
              ? `From the chat with ${task.source.roomTitle}`
              : "From a chat"}
          </p>
        ) : null}
      </header>

      {!editing && detail.description ? (
        <DiscussionMarkdown
          content={createDiscussionDraft(detail.description)}
          preserveSoftBreaks
          label="Task details"
          className="text-[0.92rem] leading-7 text-(--text-secondary) [overflow-wrap:anywhere]"
        />
      ) : null}
      {detail.attachments.length > 0 ? (
        <DiscussionAttachmentsList
          attachments={toTaskAttachmentItems(detail.attachments)}
        />
      ) : null}

      <TaskProperties detail={detail} onForward={() => setForwarding(true)} />
      <TaskActivity detail={detail} />
      {canDelete ? (
        <div className="flex flex-col items-start gap-1.5">
          <button
            type="button"
            onClick={() => setConfirmingDelete(true)}
            className="text-xs font-semibold text-rose-500 hover:underline"
          >
            Delete this task
          </button>
          {remove.error ? (
            <p role="alert" className="m-0 text-xs text-rose-500">
              {remove.error.message}
            </p>
          ) : null}
        </div>
      ) : null}
      {forwarding ? (
        <ForwardDialog task={task} onClose={() => setForwarding(false)} />
      ) : null}
      <ConfirmDeleteModal
        isOpen={confirmingDelete}
        title="Delete this task?"
        message="Its timeline, comments and files go with it. This cannot be undone."
        confirmLabel="Delete task"
        onClose={() => setConfirmingDelete(false)}
        onConfirm={() => remove.mutate(task.id, { onSuccess: done })}
      />
    </div>
  );
}
