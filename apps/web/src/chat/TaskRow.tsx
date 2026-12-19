import type { ChatMessage, ChatTaskStatus } from "@veolms/contracts";

import { CaretRightIcon as CaretRight } from "@phosphor-icons/react/CaretRight";
import { TimeAgo } from "../components/TimeAgo";
import { cn } from "../lib/utils";
import { ChatAvatar } from "./ChatAvatar";
import { dueLabel, taskOverdue, taskStatusLabel } from "./chatTasks";
import { STATUS_ICON } from "./TaskChip";

/** One tap moves a task on: to do, doing, done, and back to do. */
const NEXT: Record<ChatTaskStatus, ChatTaskStatus> = {
  todo: "doing",
  doing: "done",
  done: "todo",
};

/**
 * A task in a list: the circle on its left moves it on (one tap), the rest
 * jumps to its message. Shows its title, who has it (unless the list is
 * grouped by person), when it is due (red once late), the chat it is in
 * (when asked) and how long it has been in its status.
 */
export function TaskRow({
  message,
  chatName,
  showAssignee,
  busy,
  onMove,
  onJump,
  onDetails,
}: {
  message: ChatMessage;
  chatName?: string | undefined;
  showAssignee: boolean;
  busy: boolean;
  onMove: (status: ChatTaskStatus) => void;
  onJump: () => void;
  /** Opens the task's page (its timeline, forwarding). */
  onDetails?: (() => void) | undefined;
}) {
  const task = message.task;
  if (!task) return null;
  const Icon = STATUS_ICON[task.status];
  const late = taskOverdue(task);
  const next = NEXT[task.status];
  return (
    <li className="flex items-start gap-1">
      <button
        type="button"
        disabled={busy}
        onClick={() => onMove(next)}
        aria-label={`${taskStatusLabel(task.status)}. Move to ${taskStatusLabel(next)}`}
        className="mt-2 inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-(--accent-ink) hover:bg-(--chat-hover)"
      >
        <Icon
          size={22}
          weight={task.status === "todo" ? "regular" : "fill"}
          aria-hidden="true"
        />
      </button>
      <button
        type="button"
        onClick={onJump}
        className="flex min-w-0 flex-1 cursor-pointer flex-col gap-1 rounded-xl border-0 bg-transparent px-3 py-3 text-left text-(--text) hover:bg-(--chat-hover)"
      >
        <span
          className={cn(
            "line-clamp-2 text-[0.9rem] font-medium",
            task.status === "done" && "text-(--muted) line-through",
          )}
        >
          {task.title}
        </span>
        <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[0.76rem] text-(--muted)">
          {chatName ? (
            <span className="max-w-40 truncate">{chatName}</span>
          ) : null}
          {showAssignee && task.assignee ? (
            <span className="flex items-center gap-1">
              <ChatAvatar
                name={task.assignee.name}
                url={task.assignee.avatarUrl}
                size="xs"
              />
              <span className="max-w-32 truncate">{task.assignee.name}</span>
            </span>
          ) : null}
          {task.dueOn ? (
            <span className={cn(late && "font-semibold text-(--danger)")}>
              {late ? "Overdue · " : "Due "}
              {dueLabel(task.dueOn)}
            </span>
          ) : null}
          <span>
            {taskStatusLabel(task.status)}{" "}
            <TimeAgo value={task.statusChangedAt} />
          </span>
        </span>
      </button>
      {onDetails ? (
        <button
          type="button"
          onClick={onDetails}
          aria-label={`Open task: ${task.title}`}
          className="mt-2 inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-(--muted) hover:bg-(--chat-hover)"
        >
          <CaretRight size={18} aria-hidden="true" />
        </button>
      ) : null}
    </li>
  );
}
