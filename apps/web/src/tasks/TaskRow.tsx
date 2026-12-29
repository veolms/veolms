import { CaretDownIcon as CaretDown } from "@phosphor-icons/react/CaretDown";
import { PauseCircleIcon as PauseCircle } from "@phosphor-icons/react/PauseCircle";
import type { TaskListItem, TaskPerson } from "@veolms/contracts";
import { useEffect, useRef, type ReactElement, type ReactNode } from "react";

import {
  openRowLineClasses,
  PanelRowArrow,
  PanelRowButton,
} from "../components/PanelRowButton";
import { StudentProfilePopup } from "../students/StudentProfilePopup";
import { StudentAvatar } from "../students/StudentAvatar";
import { useTaskSaving } from "../services/tasks";
import { taskRestingClasses } from "./taskStyles";
import { ForwardWindow } from "./ForwardWindow";
import {
  dueLabel,
  lateBy,
  stuckFor,
  TASK_OVERDUE_TONE,
  TASK_PRIORITIES,
  TASK_STATUSES,
  TASK_STUCK_TONE,
  TaskPriorityIcon,
  TaskStatusIcon,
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
import type { TaskChanges } from "./useTaskChanges";

/** The wide list's columns, also the header's. */
export const taskColumns =
  "grid grid-cols-[2.75rem_minmax(0,1fr)_7.5rem_6.25rem_7.75rem_6.5rem_0.9375rem] items-center gap-x-3 px-5";
/** With a task open beside the list: the assignee is a face alone. */
export const taskOpenColumns =
  "grid grid-cols-[2.75rem_minmax(0,1fr)_7.5rem_6.25rem_2.25rem_5.75rem_0.9375rem] items-center gap-x-3 px-4";

export interface TaskRowProps {
  task: TaskListItem;
  viewerId: string | undefined;
  /** The viewer may give any task to anyone. */
  manages: boolean;
  team: readonly TaskPerson[];
  /** What the team's numbers say about a person, for who may see them. */
  noteOf: (userId: string) => string | undefined;
  onTeamWanted: () => void;
  open: boolean;
  /** A task is open beside the list. */
  beside: boolean;
  compact: boolean;
  changes: TaskChanges;
  onOpen: () => void;
  onMessage: (userId: string) => void;
  onReveal: (item: HTMLElement | null) => void;
}

/** A field of a row: a button with its menu, or plain words. */
const fieldClasses =
  "relative z-1 -mx-2 flex min-h-10 max-w-[calc(100%+1rem)] min-w-0 cursor-pointer items-center gap-2 rounded-lg border-0 bg-transparent px-2 text-left font-medium! text-(--text) hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-(--accent) data-popup-open:bg-(--hover)";
/** Room for the small arrow beside a value, in a list 1000 wide or more. */
const caretRoomClasses =
  "@min-[1000px]:-mr-4 @min-[1000px]:max-w-[calc(100%+1.5rem)]! @min-[1000px]:pr-6!";
const caretClasses =
  "pointer-events-none absolute top-1/2 right-1.5 hidden -translate-y-1/2 text-(--muted) opacity-0 @min-[1000px]:block in-[button:hover]:opacity-100 in-[button:focus-visible]:opacity-100 in-[button[data-popup-open]]:opacity-100";
const plainClasses =
  "-mx-2 flex min-h-10 min-w-0 items-center gap-2 px-2 font-medium text-(--text)";

export function TaskRow({
  task,
  viewerId,
  manages,
  team,
  noteOf,
  onTeamWanted,
  open,
  beside,
  compact,
  changes,
  onOpen,
  onMessage,
  onReveal,
}: TaskRowProps) {
  const itemRef = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (open) onReveal(itemRef.current);
  }, [open, onReveal]);

  const from: TaskPerson | null = task.forwardedBy ?? task.createdBy;
  const editable = task.canChange;
  const resting = useTaskSaving(task.id) || undefined;

  const size = compact ? "text-[0.84375rem]!" : "text-sm!";
  const field = (
    name: string,
    content: ReactNode,
    menu: ((trigger: ReactElement) => ReactNode) | null,
    className = "",
    caret = true,
  ) =>
    menu ? (
      menu(
        <button
          type="button"
          aria-label={name}
          aria-disabled={resting}
          className={`${fieldClasses} ${taskRestingClasses} ${size} ${caret ? caretRoomClasses : ""} ${className}`}
        >
          {content}
          {caret ? (
            <CaretDown
              size={11}
              weight="bold"
              aria-hidden="true"
              className={caretClasses}
            />
          ) : null}
        </button>,
      )
    ) : (
      <span className={`${plainClasses} ${size} ${className}`}>{content}</span>
    );

  const status = TASK_STATUSES[task.status].label;
  const stuck = task.stuck ? stuckFor(task.statusChangedAt) : null;
  // A narrow row has one line for it: being stuck takes the status's place.
  const short = compact && stuck;
  const statusField = field(
    `Status: ${status}${stuck ? `, ${stuck.toLowerCase()}` : ""}`,
    short ? (
      <>
        <PauseCircle
          size={17}
          weight="fill"
          aria-hidden="true"
          className={`shrink-0 ${TASK_STUCK_TONE}`}
        />
        <span className={`truncate ${TASK_STUCK_TONE}`}>
          <span className="sr-only">{status}, </span>
          {stuck.replace("for ", "")}
        </span>
      </>
    ) : (
      <>
        <TaskStatusIcon status={task.status} size={17} />
        <span className="min-w-0">
          <span className="block truncate">{status}</span>
          {stuck ? (
            <span
              className={`block text-xs whitespace-nowrap ${TASK_STUCK_TONE}`}
            >
              {stuck}
            </span>
          ) : null}
        </span>
      </>
    ),
    editable
      ? (trigger) => (
          <TaskMenu
            {...statusMenu}
            value={task.status}
            trigger={trigger}
            onPick={(status) => changes.change(task, { status })}
          />
        )
      : null,
  );

  const priority = TASK_PRIORITIES[task.priority];
  const priorityField = field(
    `Priority: ${priority.label}`,
    <>
      <TaskPriorityIcon priority={task.priority} calm />
      <span
        className={
          task.priority === "urgent" || task.priority === "high"
            ? priority.tone
            : "text-(--muted)"
        }
      >
        {priority.label}
      </span>
    </>,
    editable
      ? (trigger) => (
          <TaskMenu
            {...priorityMenu}
            value={task.priority}
            trigger={trigger}
            onPick={(next) => changes.change(task, { priority: next })}
          />
        )
      : null,
  );

  const faceOnly = compact || beside;
  const who = called(task.assignee, viewerId);
  const assigneeContent = (
    <>
      <PersonFace person={task.assignee} size={24} />
      {faceOnly ? (
        <span className="sr-only">{who}</span>
      ) : (
        <span className="truncate">{who}</span>
      )}
    </>
  );
  // A face alone has no room for the small arrow.
  // A task manager chooses the person; others forward the task.
  const assigneeField =
    manages && editable ? (
      field(
        `Assigned to: ${who}`,
        assigneeContent,
        (trigger) => (
          <TaskMenu
            {...personMenu(team, viewerId)}
            searchable
            value={task.assignee?.id ?? NOBODY}
            trigger={trigger}
            onPick={(id) =>
              changes.change(task, { assigneeId: id === NOBODY ? null : id })
            }
          />
        ),
        "",
        !faceOnly,
      )
    ) : editable ? (
      <ForwardWindow
        task={task}
        onForward={(id, note) => changes.forward(task, id, note)}
        trigger={
          <button
            type="button"
            aria-label={`Assigned to: ${who}. Forward`}
            aria-disabled={resting}
            className={`${fieldClasses} ${taskRestingClasses} ${size}`}
          >
            {assigneeContent}
          </button>
        }
      />
    ) : (
      <span className={`${plainClasses} ${size}`} title={who}>
        {assigneeContent}
      </span>
    );

  const day = task.dueOn ? dueLabel(task.dueOn) : null;
  const due = dueMenu(task.dueOn);
  const dueContent = (
    <span
      className={`min-w-0 font-normal ${task.overdue ? TASK_OVERDUE_TONE : "text-(--muted)"}`}
    >
      <span className="block whitespace-nowrap">
        {day ?? (compact ? (editable ? "Set day" : "") : "No due day")}
      </span>
      {task.overdue && task.dueOn && !compact ? (
        <span className="block text-xs whitespace-nowrap">
          {lateBy(task.dueOn)}
        </span>
      ) : null}
    </span>
  );
  const dueField = field(
    `Due: ${day ?? "No due day"}`,
    dueContent,
    editable
      ? (trigger) => (
          <TaskMenu
            {...due}
            trigger={trigger}
            onPick={(next) =>
              changes.change(task, { dueOn: next === NOBODY ? null : next })
            }
            day={{
              value: task.dueOn ?? "",
              onPick: (next) => changes.change(task, { dueOn: next }),
            }}
          />
        )
      : null,
    compact ? "-my-2.5 justify-end" : "",
  );

  const picture = from?.username ? (
    <StudentProfilePopup
      note={noteOf(from.id)}
      student={{
        id: from.id,
        username: from.username,
        displayName: from.name,
        avatarUrl: from.avatarUrl,
      }}
      onMessage={onMessage}
      trigger={
        <button
          type="button"
          aria-label={`Profile of ${from.name}`}
          className="relative z-1 size-11 cursor-pointer rounded-full border-0 bg-transparent p-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)"
        >
          <StudentAvatar name={from.name} src={from.avatarUrl} size={44} />
        </button>
      }
    />
  ) : (
    <PersonFace person={from} size={44} />
  );

  const title = (
    <span className="flex min-w-0 text-[0.9375rem]/6 font-semibold text-(--text)">
      <PanelRowButton open={open} onOpen={onOpen}>
        <span className="line-clamp-2 text-left whitespace-normal [overflow-wrap:anywhere]">
          {task.title}
        </span>
      </PanelRowButton>
    </span>
  );
  const origin = (
    <span className="flex min-w-0 gap-2.5 text-[0.8125rem] text-(--muted)">
      <span className="truncate">
        {task.forwardedBy ? "Forwarded by" : "From"}{" "}
        {from ? (from.id === viewerId ? "you" : from.name) : "someone"}
      </span>
      <span className="shrink-0">#{task.id}</span>
    </span>
  );

  return (
    <li
      ref={itemRef}
      onPointerEnter={onTeamWanted}
      onFocus={onTeamWanted}
      data-open={open ? "" : undefined}
      data-task={task.id}
      className={`item-look relative border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)] last:border-b-0 hover:bg-[color-mix(in_srgb,var(--text)_4%,transparent)] data-open:bg-[color-mix(in_srgb,var(--text)_8%,transparent)] ${openRowLineClasses}`}
    >
      {compact ? (
        <div className="grid grid-cols-[2.75rem_minmax(0,1fr)] gap-x-3 px-3.5 pt-3 pb-1">
          {picture}
          <div className="min-w-0">
            {title}
            <div className="flex min-w-0 items-center justify-between gap-2">
              {origin}
              <span className="shrink-0 [&_button]:text-[0.8125rem]! [&>span]:text-[0.8125rem]!">
                {dueField}
              </span>
            </div>
            <div className="flex min-w-0 items-center gap-2">
              <span className="w-29 min-w-0 max-[350px]:w-26">
                {statusField}
              </span>
              <span className="w-26 min-w-0 max-[350px]:w-20">
                {priorityField}
              </span>
              <span className="ml-auto shrink-0">{assigneeField}</span>
            </div>
          </div>
        </div>
      ) : (
        <div
          className={`min-h-19 py-2.5 ${beside ? taskOpenColumns : taskColumns}`}
        >
          {picture}
          <div className="min-w-0">
            {title}
            {origin}
          </div>
          <div className="min-w-0">{statusField}</div>
          <div className="min-w-0">{priorityField}</div>
          <div className="flex min-w-0 items-center gap-1">{assigneeField}</div>
          <div className="min-w-0">{dueField}</div>
          <PanelRowArrow />
        </div>
      )}
    </li>
  );
}
