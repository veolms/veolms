import { CalendarBlankIcon as CalendarBlank } from "@phosphor-icons/react/CalendarBlank";
import { CaretDownIcon as CaretDown } from "@phosphor-icons/react/CaretDown";
import { ChatsCircleIcon as ChatsCircle } from "@phosphor-icons/react/ChatsCircle";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { ClockIcon as Clock } from "@phosphor-icons/react/Clock";
import { DotsThreeIcon as DotsThree } from "@phosphor-icons/react/DotsThree";
import { LifebuoyIcon as Lifebuoy } from "@phosphor-icons/react/Lifebuoy";
import { LinkSimpleIcon as LinkSimple } from "@phosphor-icons/react/LinkSimple";
import { PencilSimpleIcon as PencilSimple } from "@phosphor-icons/react/PencilSimple";
import { ShareFatIcon as ShareFat } from "@phosphor-icons/react/ShareFat";
import { TextAlignLeftIcon as TextAlignLeft } from "@phosphor-icons/react/TextAlignLeft";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import {
  TASK_DESCRIPTION_MAX_LENGTH,
  TASK_TITLE_MAX_CHARS,
  type TaskDetailResponse,
} from "@veolms/contracts";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router";

import { LoadError } from "../components/LoadError";
import { TimeAgo } from "../components/TimeAgo";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import { useSavedPanel } from "../components/useSavedPanel";
import {
  SidePanel,
  SidePanelHeader,
  useSidePanel,
  sidePanelIconButtonClasses,
  UnsavedPanelGuard,
  type SidePanelStep,
} from "../components/SidePanel";
import { DiscussionAttachmentsList } from "../learning/discussion-attachments/DiscussionAttachmentsList";
import { DiscussionMarkdown } from "../learning/discussion-editor/DiscussionMarkdown";
import { createDiscussionDraft } from "../learning/discussion-editor/types";
import { copyTextToClipboard } from "../lib/clipboard";
import { beneathBackEntry } from "../navigation/useBackDismiss";
import {
  useDeleteTask,
  useTask,
  useTaskTeam,
  useUpdateTask,
  useTaskSaving,
} from "../services/tasks";
import { useAuthStore } from "../store/auth.store";
import { ForwardWindow } from "./ForwardWindow";
import { NewTaskForm } from "./NewTaskForm";
import { SmallWindow } from "./SmallWindow";
import {
  CommentBox,
  TaskActivity,
  toTaskAttachmentItems,
} from "./TaskActivity";
import {
  dueLabel,
  lateBy,
  stuckFor,
  TASK_OVERDUE_TONE,
  TASK_PRIORITIES,
  TASK_STUCK_TONE,
  TaskPriorityIcon,
  TaskStatusIcon,
  taskStatusInfo,
} from "./taskCatalog";
import {
  called,
  dueMenu,
  NOBODY,
  PersonFace,
  personMenu,
  priorityMenu,
  statusMenu,
} from "./taskFields";
import { TaskMenu } from "./TaskMenu";
import { TaskProfile } from "./TaskProfile";
import { focusOnceLost, focusRowIfLost } from "./useListKeyboard";
import {
  taskFieldClasses,
  taskLabelClasses,
  taskQuietClasses,
  taskRestingClasses,
  taskSendClasses,
  taskFaceClasses,
} from "./taskPageStyles";
import type { TaskChanges } from "./useTaskChanges";

export interface TaskPanelProps {
  /** The task shown, "new" for one being made; none while nothing is open. */
  taskId: string | null;
  onClose: () => void;
  onCreated: (taskId: string) => void;
  /** Shows this one again (the last one shown). */
  onReopen: (taskId: string) => void;
  step: SidePanelStep;
  changes: TaskChanges;
  /** The page's message, while the panel covers the page. */
  notice: ReactNode;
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
  changes,
  notice,
}: TaskPanelProps) {
  return (
    <SidePanel
      itemId={taskId}
      noun="task"
      storageKey="veolms-tasks-panel-width"
      onTablet="narrow"
      onClose={onClose}
      onReopen={onReopen}
      step={taskId === NEW_TASK ? undefined : step}
    >
      {taskId === NEW_TASK ? (
        <NewTaskForm
          onCreated={(id) => beneathBackEntry(() => onCreated(id))}
          onMade={changes.say}
        />
      ) : (
        taskId && <PanelContent taskId={taskId} changes={changes} />
      )}
      {notice}
    </SidePanel>
  );
}

function PanelContent({
  taskId,
  changes,
}: {
  taskId: string;
  changes: TaskChanges;
}) {
  const viewerId = useAuthStore((state) => state.user?.id);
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
      window.setTimeout(() => setCopied(false), 2000);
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
              <Check
                size={16}
                weight="bold"
                aria-hidden="true"
                className="text-emerald-500"
              />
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
          <TaskView
            key={task.data.task.id}
            detail={task.data}
            changes={changes}
          />
        )}
      </div>
      {task.data ? (
        <CommentBox
          key={`${viewerId}:${taskId}`}
          taskId={taskId}
          say={changes.say}
        />
      ) : null}
    </div>
  );
}

const bigButtonClasses =
  "inline-flex h-11 min-w-0 flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl border-0 px-2.5 whitespace-nowrap text-sm! font-semibold! focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) disabled:opacity-45";
const quietBigClasses = `${bigButtonClasses} bg-(--surface-strong) text-(--text) hover:bg-[color-mix(in_srgb,var(--text)_12%,var(--surface-strong))]`;

const lineClasses =
  "flex min-h-11 w-full min-w-0 items-center gap-3 rounded-none! border-0 border-t border-solid border-[color-mix(in_srgb,var(--text)_8%,transparent)] bg-transparent px-3.5 text-left text-sm! text-(--text) first:border-t-0";

/** One of the task's four lines: its name, what it is, and a menu if allowed. */
const lineContent = (label: string, value: ReactNode, opens: boolean) => (
  <>
    <span className="w-24 shrink-0 text-[0.8rem] text-(--muted)">{label}</span>
    <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 font-semibold">
      {value}
    </span>
    {opens ? (
      <CaretDown size={13} aria-hidden="true" className="text-(--muted)" />
    ) : null}
  </>
);

const lineButton = (
  label: string,
  value: ReactNode,
  name: string,
  resting: true | undefined,
) => (
  <button
    type="button"
    aria-label={name}
    aria-disabled={resting}
    className={`${lineClasses} ${taskRestingClasses} cursor-pointer hover:bg-(--hover) focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--accent)`}
  >
    {lineContent(label, value, true)}
  </button>
);

/** The task: title, who it is from, its buttons and four lines, then the rest. */
function TaskView({
  detail,
  changes,
}: {
  detail: TaskDetailResponse;
  changes: TaskChanges;
}) {
  const { task, canChange, canManage, canForward } = detail;
  const viewerId = useAuthStore((state) => state.user?.id);
  const team = useTaskTeam(canManage);
  const remove = useDeleteTask();
  const update = useUpdateTask(task.id);
  const resting = useTaskSaving(task.id) || undefined;
  // Its maker, or a task manager, may delete it.
  const canDelete =
    canManage || (viewerId != null && task.createdBy?.id === viewerId);
  // What is typed stays while the window is shut, until saved or cancelled.
  // `from` is the task as it was when typing began: only what was changed is
  // sent, so a colleague's change in between stays.
  const [edit, setEdit] = useState<{
    title: string;
    description: string;
    from: { title: string; description: string };
  } | null>(null);
  const [open, setOpen] = useState<"edit" | "forward" | "delete" | null>(null);
  // The two with something to type in need a phone's whole height.
  // It comes down again when they close.
  const { raise, lower } = useSidePanel();
  useEffect(() => {
    if (open !== "edit" && open !== "forward") return;
    raise();
    return lower;
  }, [open, raise, lower]);
  const changed = edit
    ? {
        ...(edit.title.trim() !== edit.from.title
          ? { title: edit.title.trim() }
          : {}),
        ...(edit.description !== edit.from.description
          ? { description: edit.description }
          : {}),
      }
    : {};
  const unchanged = Object.keys(changed).length === 0;
  const startEdit = () => {
    setEdit(
      (kept) =>
        kept ?? {
          title: task.title,
          description: detail.description,
          from: { title: task.title, description: detail.description },
        },
    );
    setOpen("edit");
  };
  const stopEdit = () => {
    setEdit(null);
    setOpen(null);
    update.reset();
  };
  // Deleting the task closes it without asking about an edit of it.
  const { allows, done } = useSavedPanel();

  const from = task.forwardedBy ?? task.createdBy;
  const day = task.dueOn ? dueLabel(task.dueOn) : "No due day";
  // The small windows stand inside the task: under its buttons, or over its top.
  const topRef = useRef<HTMLDivElement>(null);
  const buttonsRef = useRef<HTMLDivElement>(null);
  const pencilRef = useRef<HTMLButtonElement>(null);
  const forward = (assigneeId: string, note: string) =>
    changes.forward(task, assigneeId, note);

  const statusValue = (
    <>
      <TaskStatusIcon status={task.status} size={17} />
      {taskStatusInfo(task.status).label}
      {task.stuck ? (
        <span
          className={`text-xs font-normal whitespace-nowrap ${TASK_STUCK_TONE}`}
        >
          {stuckFor(task.statusChangedAt)}
        </span>
      ) : null}
    </>
  );
  const assigneeValue = (
    <>
      <span className={taskFaceClasses}>
        <PersonFace person={task.assignee} size={20} />
      </span>
      <span className="truncate">{called(task.assignee, viewerId)}</span>
    </>
  );
  const dueValue = (
    <>
      {task.overdue ? (
        <Clock
          size={17}
          weight="fill"
          aria-hidden="true"
          className={TASK_OVERDUE_TONE}
        />
      ) : (
        <CalendarBlank
          size={17}
          aria-hidden="true"
          className="text-emerald-500"
        />
      )}
      <span className={task.overdue ? TASK_OVERDUE_TONE : ""}>{day}</span>
      {task.overdue && task.dueOn ? (
        <span className={`truncate text-xs font-normal ${TASK_OVERDUE_TONE}`}>
          {lateBy(task.dueOn)}
        </span>
      ) : null}
    </>
  );
  const priorityValue = (
    <>
      <TaskPriorityIcon priority={task.priority} />
      {TASK_PRIORITIES[task.priority].label}
    </>
  );
  const plain = (label: string, value: ReactNode) => (
    <div className={lineClasses}>{lineContent(label, value, false)}</div>
  );

  return (
    <div className="flex flex-col gap-4">
      <UnsavedPanelGuard unsaved={!unchanged} allows={allows} />
      {/* Has a height, or the window cannot follow it while a sheet rises. */}
      <div
        ref={topRef}
        aria-hidden="true"
        className="relative -top-3 -mb-[17px] h-px"
      />
      <header className="flex flex-col gap-2">
        <div className="flex items-start gap-2">
          <h2 className="m-0 min-w-0 flex-1 text-xl leading-snug font-bold tracking-[-0.02em] text-(--text) [overflow-wrap:anywhere]">
            {task.title}
          </h2>
          {canChange ? (
            <SmallWindow
              anchor={topRef}
              open={open === "edit"}
              onOpenChange={(next) => (next ? startEdit() : setOpen(null))}
              icon={PencilSimple}
              title="Edit this task"
              line="Everybody on the task sees the change."
              trigger={
                <button
                  ref={pencilRef}
                  type="button"
                  aria-label="Edit title and details"
                  title="Edit"
                  aria-disabled={resting}
                  className={`${sidePanelIconButtonClasses} ${taskRestingClasses}`}
                >
                  <PencilSimple size={16} aria-hidden="true" />
                </button>
              }
            >
              {() =>
                edit ? (
                  <form
                    aria-busy={update.isPending}
                    className="flex flex-col gap-3"
                    onSubmit={(event) => {
                      event.preventDefault();
                      if (!edit.title.trim() || update.isPending) return;
                      const saved = () => {
                        stopEdit();
                        changes.say("Saved");
                        // "Saving…" rested the button the keyboard was on.
                        focusOnceLost(() => pencilRef.current);
                      };
                      if (unchanged) saved();
                      else update.mutate(changed, { onSuccess: saved });
                    }}
                  >
                    <label className="flex flex-col gap-1.5">
                      <span className={taskLabelClasses}>Title</span>
                      <input
                        value={edit.title}
                        onChange={(event) =>
                          setEdit({ ...edit, title: event.target.value })
                        }
                        maxLength={TASK_TITLE_MAX_CHARS}
                        className={taskFieldClasses}
                      />
                    </label>
                    <label className="flex flex-col gap-1.5">
                      <span className={taskLabelClasses}>Details</span>
                      <textarea
                        value={edit.description}
                        onChange={(event) =>
                          setEdit({ ...edit, description: event.target.value })
                        }
                        maxLength={TASK_DESCRIPTION_MAX_LENGTH}
                        rows={6}
                        className={`${taskFieldClasses} h-auto min-h-32 py-2.5`}
                      />
                    </label>
                    {update.error ? (
                      <p role="alert" className="m-0 text-xs text-rose-500">
                        {update.error.message}
                      </p>
                    ) : null}
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        className={taskQuietClasses}
                        onClick={stopEdit}
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        className={taskSendClasses}
                        disabled={!edit.title.trim() || update.isPending}
                      >
                        {update.isPending ? "Saving…" : "Save"}
                      </button>
                    </div>
                  </form>
                ) : null
              }
            </SmallWindow>
          ) : null}
        </div>
        {from ? (
          <p className="m-0 flex min-w-0 items-center gap-2 text-[0.82rem] text-(--text-secondary)">
            <TaskProfile
              person={from}
              className="flex min-w-0 items-center gap-2 text-left text-inherit! hover:underline"
            >
              <PersonFace person={from} size={20} />
              <span className="truncate">
                {task.forwardedBy ? "Forwarded by" : "From"}{" "}
                {from.id === viewerId ? "you" : from.name}
              </span>
            </TaskProfile>
            <span className="shrink-0 text-(--muted)">
              <TimeAgo value={task.createdAt} />
            </span>
          </p>
        ) : null}
        {task.source.kind === "chat" ? (
          <p className="m-0 flex items-center gap-2 text-[0.82rem] text-(--muted)">
            <ChatsCircle size={15} aria-hidden="true" />
            {task.source.roomTitle ?? "From a chat"}
          </p>
        ) : null}
        {detail.supportTicket ? (
          <p className="m-0 flex items-center gap-2 text-[0.82rem] text-(--muted)">
            <Lifebuoy size={15} aria-hidden="true" />
            <Link
              to={detail.supportTicket.path}
              className="font-semibold text-(--accent-ink,var(--accent)) hover:underline"
            >
              Support ticket #{detail.supportTicket.number}
            </Link>
          </p>
        ) : null}
      </header>

      {canChange || canForward || canDelete ? (
        <div ref={buttonsRef} className="flex gap-2">
          {canChange ? (
            <button
              type="button"
              aria-disabled={resting}
              onClick={() => {
                if (resting) return;
                changes.change(
                  task,
                  { status: task.status === "done" ? "todo" : "done" },
                  task.status === "done" ? "Open again" : "Done",
                );
              }}
              className={`${bigButtonClasses} ${taskRestingClasses} bg-(--accent) text-(--on-accent) hover:bg-(--accent-hover)`}
            >
              <Check size={16} weight="bold" aria-hidden="true" />
              {task.status === "done" ? "Open again" : "Mark done"}
            </button>
          ) : null}
          {canForward ? (
            <ForwardWindow
              anchor={buttonsRef}
              task={task}
              onForward={forward}
              open={open === "forward"}
              onOpenChange={(next) => setOpen(next ? "forward" : null)}
              trigger={
                <button
                  type="button"
                  aria-disabled={resting}
                  className={`${quietBigClasses} ${taskRestingClasses}`}
                >
                  <ShareFat size={16} aria-hidden="true" />
                  Forward
                </button>
              }
            />
          ) : null}
          {canChange || canDelete ? (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <button
                    type="button"
                    aria-label="More"
                    className={`${quietBigClasses} w-11 flex-none px-0`}
                  >
                    <DotsThree size={20} weight="bold" aria-hidden="true" />
                  </button>
                }
              />
              <DropdownMenuContent>
                {canChange ? (
                  <DropdownMenuItem
                    dismissBeforeClick
                    aria-disabled={resting}
                    className={taskRestingClasses}
                    onClick={resting ? undefined : startEdit}
                  >
                    <PencilSimple aria-hidden="true" />
                    Edit title and details
                  </DropdownMenuItem>
                ) : null}
                {canForward ? (
                  <DropdownMenuItem
                    dismissBeforeClick
                    aria-disabled={resting}
                    className={taskRestingClasses}
                    onClick={resting ? undefined : () => setOpen("forward")}
                  >
                    <ShareFat aria-hidden="true" />
                    Forward
                  </DropdownMenuItem>
                ) : null}
                {canDelete ? (
                  <DropdownMenuItem
                    dismissBeforeClick
                    className="text-rose-500! data-highlighted:text-rose-500!"
                    onClick={() => setOpen("delete")}
                  >
                    <Trash aria-hidden="true" />
                    Delete task
                  </DropdownMenuItem>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
          {canDelete ? (
            <SmallWindow
              anchor={buttonsRef}
              danger
              open={open === "delete"}
              onOpenChange={(next) => setOpen(next ? "delete" : null)}
              icon={Trash}
              title="Delete this task?"
              line="Its activity, comments and files go with it. This cannot be undone."
              // The window opens from the menu; this only marks where.
              trigger={
                <button
                  type="button"
                  tabIndex={-1}
                  aria-hidden="true"
                  className="pointer-events-none -ml-2 w-0 self-end overflow-hidden border-0 p-0"
                />
              }
            >
              {(close) => (
                <>
                  {remove.error ? (
                    <p role="alert" className="m-0 text-xs text-rose-500">
                      {remove.error.message}
                    </p>
                  ) : null}
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      className={taskQuietClasses}
                      onClick={close}
                    >
                      Keep it
                    </button>
                    <button
                      type="button"
                      className={`${taskSendClasses} bg-rose-600! text-white!`}
                      disabled={remove.isPending}
                      onClick={(event) => {
                        // A double press sends once: a second send would
                        // drop what follows the first.
                        if (event.detail > 1) return;
                        remove.mutate(task.id, {
                          onSuccess: () => {
                            done();
                            changes.say("Task deleted");
                            focusRowIfLost();
                          },
                        });
                      }}
                    >
                      Delete task
                    </button>
                  </div>
                </>
              )}
            </SmallWindow>
          ) : null}
        </div>
      ) : null}

      <section
        aria-label="Properties"
        className="overflow-hidden rounded-2xl bg-(--surface-strong)"
      >
        {canChange ? (
          <TaskMenu
            {...statusMenu}
            value={task.status}
            trigger={lineButton(
              "Status",
              statusValue,
              `Status: ${taskStatusInfo(task.status).label}`,
              resting,
            )}
            onPick={(status) => changes.change(task, { status })}
          />
        ) : (
          plain("Status", statusValue)
        )}
        {canManage ? (
          <TaskMenu
            {...personMenu(team.data?.people ?? [], viewerId)}
            searchable
            value={task.assignee?.id ?? NOBODY}
            trigger={lineButton(
              "Assigned to",
              assigneeValue,
              `Assigned to: ${called(task.assignee, viewerId)}`,
              resting,
            )}
            onPick={(id) =>
              changes.change(task, { assigneeId: id === NOBODY ? null : id })
            }
          />
        ) : canForward ? (
          <ForwardWindow
            anchor={buttonsRef}
            onOpenChange={(next) => (next ? raise() : lower())}
            task={task}
            onForward={forward}
            trigger={lineButton(
              "Assigned to",
              assigneeValue,
              `Assigned to: ${called(task.assignee, viewerId)}. Forward`,
              resting,
            )}
          />
        ) : (
          plain("Assigned to", assigneeValue)
        )}
        {canChange ? (
          <TaskMenu
            {...dueMenu(task.dueOn)}
            trigger={lineButton("Due", dueValue, `Due: ${day}`, resting)}
            onPick={(next) =>
              changes.change(task, { dueOn: next === NOBODY ? null : next })
            }
            day={{
              value: task.dueOn ?? "",
              onPick: (next) => changes.change(task, { dueOn: next }),
            }}
          />
        ) : (
          plain("Due", dueValue)
        )}
        {canChange ? (
          <TaskMenu
            {...priorityMenu}
            value={task.priority}
            trigger={lineButton(
              "Priority",
              priorityValue,
              `Priority: ${TASK_PRIORITIES[task.priority].label}`,
              resting,
            )}
            onPick={(priority) => changes.change(task, { priority })}
          />
        ) : (
          plain("Priority", priorityValue)
        )}
      </section>

      {detail.description || detail.attachments.length > 0 ? (
        <section aria-label="Details" className="flex flex-col gap-2.5">
          <h3 className="m-0 flex items-center gap-2 text-sm font-semibold text-(--text)">
            <TextAlignLeft
              size={16}
              aria-hidden="true"
              className="text-(--muted)"
            />
            Details
          </h3>
          {detail.description ? (
            <DiscussionMarkdown
              typedByPeople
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
        </section>
      ) : null}

      <TaskActivity detail={detail} say={changes.say} />
    </div>
  );
}
