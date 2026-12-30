import { ArrowBendUpRightIcon as ArrowBendUpRight } from "@phosphor-icons/react/ArrowBendUpRight";
import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { CircleIcon as Circle } from "@phosphor-icons/react/Circle";
import { CircleHalfIcon as CircleHalf } from "@phosphor-icons/react/CircleHalf";
import { ArrowSquareOutIcon as ArrowSquareOut } from "@phosphor-icons/react/ArrowSquareOut";
import { EyeIcon as Eye } from "@phosphor-icons/react/Eye";
import { PencilSimpleIcon as PencilSimple } from "@phosphor-icons/react/PencilSimple";
import { UserMinusIcon as UserMinus } from "@phosphor-icons/react/UserMinus";
import type { ChatTask, ChatTaskStatus } from "@veolms/contracts";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import { cn } from "../lib/utils";
import { useCapabilities } from "../services/authorization";
import { ChatAvatar } from "./ChatAvatar";
import {
  TASK_STATUSES,
  dueLabel,
  taskOverdue,
  taskStatusLabel,
} from "./chatTasks";

export const STATUS_ICON = {
  todo: Circle,
  doing: CircleHalf,
  review: Eye,
  done: CheckCircle,
} as const;

/**
 * A task's chip on its message: its status, who has it and when it is due
 * (red once late). A tap opens the menu: move it, edit it, open it, forward
 * it, or take it off whoever has it.
 */
export function TaskChip({
  task,
  onStatus,
  onOpen,
  onForward,
  onEdit,
  onUnassign,
  className,
}: {
  task: ChatTask;
  onStatus: (status: ChatTaskStatus) => void;
  onOpen: () => void;
  onForward: () => void;
  onEdit: () => void;
  onUnassign: () => void;
  className?: string | undefined;
}) {
  // A newer server may send a state this build does not know: drawn as open.
  const known = task.status in STATUS_ICON;
  const Icon = known ? STATUS_ICON[task.status] : Circle;
  const late = taskOverdue(task);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Task: ${taskStatusLabel(task.status)}. Open the task menu`}
        className={cn(
          "mb-1 inline-flex max-w-full cursor-pointer items-center gap-1 rounded-full border-0 px-2 py-px text-[0.7rem] font-semibold",
          task.status === "done"
            ? "bg-[color-mix(in_srgb,var(--accent)_16%,transparent)] text-(--accent-ink)"
            : "bg-[color-mix(in_srgb,var(--text)_10%,transparent)] text-(--text-secondary)",
          late &&
            "bg-[color-mix(in_srgb,var(--danger)_16%,transparent)] text-(--danger)",
          className,
        )}
      >
        <Icon
          size={13}
          weight={known && task.status !== "todo" ? "fill" : "regular"}
          aria-hidden="true"
        />
        {taskStatusLabel(task.status)}
        {task.assignee ? (
          <ChatAvatar
            name={task.assignee.name}
            url={task.assignee.avatarUrl}
            size="xs"
          />
        ) : null}
        {task.dueOn ? (
          <span className="truncate">{dueLabel(task.dueOn)}</span>
        ) : null}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-48 min-w-0">
        {TASK_STATUSES.map((status) => {
          const StatusIcon = STATUS_ICON[status.id];
          return (
            <DropdownMenuItem
              key={status.id}
              onClick={() => onStatus(status.id)}
            >
              <StatusIcon
                size={18}
                weight={status.id === task.status ? "fill" : "regular"}
                aria-hidden="true"
              />
              {status.label}
            </DropdownMenuItem>
          );
        })}
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={onEdit}>
          <PencilSimple size={18} aria-hidden="true" /> Edit task
        </DropdownMenuItem>
        <DropdownMenuItem dismissBeforeClick onClick={onOpen}>
          <ArrowSquareOut size={18} aria-hidden="true" /> Open task
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onForward}>
          <ArrowBendUpRight size={18} aria-hidden="true" /> Forward task
        </DropdownMenuItem>
        {task.assignee ? <UnassignItem onClick={onUnassign} /> : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Only for task managers, as the server allows. Its own component, so that
 * the permission is read when a menu opens and not by every chip in a chat.
 */
function UnassignItem({ onClick }: { onClick: () => void }) {
  const capabilities = useCapabilities();
  if (!capabilities.can("tasks.manage")) return null;
  return (
    <DropdownMenuItem onClick={onClick}>
      <UserMinus size={18} aria-hidden="true" /> Unassign
    </DropdownMenuItem>
  );
}
