import { CaretLeftIcon as CaretLeft } from "@phosphor-icons/react/CaretLeft";
import { CaretRightIcon as CaretRight } from "@phosphor-icons/react/CaretRight";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { ChatsCircleIcon as ChatsCircle } from "@phosphor-icons/react/ChatsCircle";
import { LinkSimpleIcon as LinkSimple } from "@phosphor-icons/react/LinkSimple";
import { PencilSimpleIcon as PencilSimple } from "@phosphor-icons/react/PencilSimple";
import { XIcon as X } from "@phosphor-icons/react/X";
import {
  TASK_DESCRIPTION_MAX_LENGTH,
  TASK_TITLE_MAX_CHARS,
  type TaskDetailResponse,
} from "@veolms/contracts";
import { useEffect, useRef, useState } from "react";

import { SlideOverFrame } from "../components/SlideOverPanel";
import {
  SplitFrameGutter,
  SplitFramePane,
  useSplitFrameWidth,
} from "../components/SplitFramePane";
import { Drawer, DrawerContent } from "../components/ui/drawer";
import { useSidePanelVariant } from "../components/useSidePanelVariant";
import { DiscussionAttachmentsList } from "../learning/discussion-attachments/DiscussionAttachmentsList";
import { DiscussionMarkdown } from "../learning/discussion-editor/DiscussionMarkdown";
import { createDiscussionDraft } from "../learning/discussion-editor/types";
import { copyTextToClipboard } from "../lib/clipboard";
import { useBackDismiss } from "../navigation/useBackDismiss";
import { ConfirmDeleteModal } from "../ConfirmDeleteModal";
import { useDeleteTask, useTask, useUpdateTask } from "../services/tasks";
import { useAuthStore } from "../store/auth.store";
import { ForwardDialog } from "./ForwardDialog";
import { TaskActivity, toTaskAttachmentItems } from "./TaskActivity";
import { TaskProperties } from "./TaskProperties";
import {
  taskFieldClasses,
  taskIconButtonClasses,
  taskQuietClasses,
  taskSendClasses,
} from "./taskStyles";

export interface TaskPanelProps {
  /** The task shown; none while nothing is open. */
  taskId: string | null;
  onClose: () => void;
  /** The desktop gutter was dragged or double-clicked open: show the last one again. */
  onReopen: (taskId: string) => void;
  hasPrev: boolean;
  hasNext: boolean;
  onPrev: () => void;
  onNext: () => void;
}

const LINE = "border-[color-mix(in_srgb,var(--text)_8%,transparent)]";

/**
 * The task opened from the list, in the same panel Support's reports use:
 * beside the list on a desktop, over the page from the right on a tablet,
 * a sheet from the bottom on a phone.
 */
export function TaskPanel(props: TaskPanelProps) {
  const variant = useSidePanelVariant();
  usePanelKeys(props);
  if (variant === "desktop") return <DesktopPanel {...props} />;
  if (!props.taskId) return null;
  if (variant === "tablet") return <TabletPanel {...props} />;
  return <PhonePanel {...props} />;
}

/** Esc closes it; ← and → step through the list. Left to a field, a menu or a dialog that has the keyboard. */
function usePanelKeys({
  taskId,
  onClose,
  hasPrev,
  hasNext,
  onPrev,
  onNext,
}: TaskPanelProps) {
  useEffect(() => {
    if (!taskId) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey
      )
        return;
      const target = event.target instanceof Element ? event.target : null;
      if (
        target?.closest(
          "input, textarea, select, [contenteditable=true], .cm-editor, [role=menu], [role=listbox]",
        ) ||
        document.querySelector(
          "dialog[open], [role=alertdialog], [role=dialog]",
        )
      )
        return;
      if (event.key === "Escape") onClose();
      else if (event.key === "ArrowLeft" && hasPrev) onPrev();
      else if (event.key === "ArrowRight" && hasNext) onNext();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [taskId, onClose, hasPrev, hasNext, onPrev, onNext]);
}

function DesktopPanel(props: TaskPanelProps) {
  const { taskId, onClose, onReopen } = props;
  const open = Boolean(taskId);
  const lastIdRef = useRef<string | null>(null);
  if (taskId) lastIdRef.current = taskId;
  // Following the page must not report back to it as a change of the user's.
  const followingPageRef = useRef(false);
  const {
    paneRef,
    contentRef,
    paneWidth,
    collapsed,
    setCollapsed,
    gutterProps,
  } = useSplitFrameWidth({
    storageKey: "veolms-tasks-panel-width",
    closedLabel: "Task panel closed",
    defaultCollapsed: !open,
    onCollapsedChange: (nowCollapsed) => {
      if (followingPageRef.current) return;
      if (nowCollapsed) onClose();
      else if (lastIdRef.current) onReopen(lastIdRef.current);
      else setCollapsed(true);
    },
  });
  useEffect(() => {
    if (collapsed === !open) return;
    followingPageRef.current = true;
    setCollapsed(!open);
    followingPageRef.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- follows `open` only
  }, [open]);

  return (
    <SplitFramePane
      aria-label="Task details"
      paneRef={paneRef}
      width={paneWidth}
      slide
      className="flex flex-col"
    >
      <SplitFrameGutter
        aria-label="Resize task panel"
        title={
          collapsed
            ? "Open task panel · drag or double-click"
            : "Resize task panel · double-click to close"
        }
        {...gutterProps}
      />
      <div className="flex min-h-0 flex-1 overflow-hidden rounded-[inherit]">
        <div
          ref={contentRef}
          className="flex min-h-0 w-full min-w-75 shrink-0 flex-col"
        >
          {!collapsed && taskId && (
            <PanelContent {...props} taskId={taskId} showClose stepButtons />
          )}
        </div>
      </div>
    </SplitFramePane>
  );
}

function TabletPanel(props: TaskPanelProps) {
  const { onClose } = props;
  // The panel covers the page, so Back closes it rather than leaving Tasks.
  useBackDismiss({ open: true, onDismiss: onClose });
  return (
    <SlideOverFrame
      label="Task details"
      onClose={onClose}
      className="max-w-[560px]"
      backdropClassName="bg-black/35"
    >
      <PanelContent {...props} taskId={props.taskId!} stepButtons />
    </SlideOverFrame>
  );
}

function PhonePanel(props: TaskPanelProps) {
  const { onClose } = props;
  const [open, setOpen] = useState(true);
  return (
    <Drawer
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) setOpen(false);
      }}
      onOpenChangeComplete={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
      showSwipeHandle
    >
      <DrawerContent
        aria-label="Task details"
        finalFocus={false}
        className="bg-(--surface) data-[swipe-axis=y]:[--drawer-content-max-height:calc(100dvh-2.5rem)]"
      >
        <PanelContent {...props} taskId={props.taskId!} />
      </DrawerContent>
    </Drawer>
  );
}

function PanelContent({
  taskId,
  onClose,
  hasPrev,
  hasNext,
  onPrev,
  onNext,
  showClose = false,
  stepButtons = false,
}: TaskPanelProps & {
  taskId: string;
  showClose?: boolean;
  stepButtons?: boolean;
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
      <div
        className={`flex h-14 shrink-0 items-center gap-1 border-b ${LINE} px-2.5`}
      >
        {showClose && (
          <>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close panel"
              title="Close (Esc)"
              className={taskIconButtonClasses}
            >
              <X size={17} weight="bold" aria-hidden="true" />
            </button>
            {stepButtons && (
              <span
                className="mx-1 h-5 w-px bg-[color-mix(in_srgb,var(--text)_10%,transparent)]"
                aria-hidden="true"
              />
            )}
          </>
        )}
        {stepButtons && (
          <>
            <button
              type="button"
              onClick={onPrev}
              disabled={!hasPrev}
              aria-label="Previous"
              title="Previous (←)"
              className={taskIconButtonClasses}
            >
              <CaretLeft size={15} weight="bold" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={onNext}
              disabled={!hasNext}
              aria-label="Next"
              title="Next (→)"
              className={taskIconButtonClasses}
            >
              <CaretRight size={15} weight="bold" aria-hidden="true" />
            </button>
          </>
        )}
        <span className="ml-1.5 min-w-0 truncate text-xs text-(--muted)">
          Tasks
          <span aria-hidden="true"> / </span>
          <span className="font-mono font-semibold text-(--text-secondary)">
            #{taskId}
          </span>
        </span>
        <button
          type="button"
          onClick={() => void copyLink()}
          aria-label="Copy link"
          title={copied ? "Link copied" : "Copy link"}
          className={`${taskIconButtonClasses} ml-auto`}
        >
          {copied ? (
            <Check size={16} weight="bold" aria-hidden="true" />
          ) : (
            <LinkSimple size={16} aria-hidden="true" />
          )}
        </button>
      </div>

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
        ) : task.error ? (
          <p className="m-0 py-8 text-center text-sm text-(--muted)">
            {task.error.message}
          </p>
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

  return (
    <div className="flex flex-col gap-5">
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
        onConfirm={() => remove.mutate(task.id, { onSuccess: onDeleted })}
      />
    </div>
  );
}
