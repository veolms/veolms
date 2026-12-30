import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { CircleIcon as Circle } from "@phosphor-icons/react/Circle";
import { CircleHalfIcon as CircleHalf } from "@phosphor-icons/react/CircleHalf";
import { EyeIcon as Eye } from "@phosphor-icons/react/Eye";
import { WarningIcon as Warning } from "@phosphor-icons/react/Warning";
import type { Icon } from "@phosphor-icons/react";
import type { TaskEvent, TaskPriority, TaskStatus } from "@veolms/contracts";

/** How a status is drawn: on a card, a chip, the picker and the timeline. */
export interface TaskStatusInfo {
  label: string;
  icon: Icon;
  weight: "bold" | "fill";
  tone: string;
  description: string;
}

export const TASK_STATUS_ORDER = ["todo", "doing", "review", "done"] as const;

export const TASK_STATUSES: Record<TaskStatus, TaskStatusInfo> = {
  todo: {
    label: "To do",
    icon: Circle,
    weight: "bold",
    tone: "text-(--text)",
    description: "Not started yet",
  },
  doing: {
    label: "Doing",
    icon: CircleHalf,
    weight: "fill",
    tone: "text-amber-500 [:root[data-theme=dark]_&]:text-amber-300",
    description: "Someone is working on it",
  },
  review: {
    label: "Manual review",
    icon: Eye,
    weight: "fill",
    tone: "text-violet-500 [:root[data-theme=dark]_&]:text-violet-300",
    description: "Finished; waiting to be tested by hand",
  },
  done: {
    label: "Done",
    icon: CheckCircle,
    weight: "fill",
    tone: "text-emerald-500 [:root[data-theme=dark]_&]:text-emerald-300",
    description: "Finished. The people who gave it are told",
  },
};

const UNKNOWN_STATUS: TaskStatusInfo = {
  label: "Open",
  icon: Circle,
  weight: "bold",
  tone: "text-(--muted)",
  description: "",
};

/** A newer server may send a state this build does not know: drawn as open. */
export const taskStatusInfo = (status: TaskStatus): TaskStatusInfo =>
  (TASK_STATUSES as Partial<typeof TASK_STATUSES>)[status] ?? UNKNOWN_STATUS;

export function TaskStatusIcon({
  status,
  size = 16,
}: {
  status: TaskStatus;
  size?: number;
}) {
  const info = taskStatusInfo(status);
  const Glyph = info.icon;
  return (
    <Glyph
      size={size}
      weight={info.weight}
      aria-hidden="true"
      className={`shrink-0 ${info.tone}`}
    />
  );
}

/** `yyyy-mm-dd` for today (or a day from it), as the date field takes it. */
export function dayFromToday(offset = 0): string {
  const day = new Date();
  day.setDate(day.getDate() + offset);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;
}

/** "Today", "Tomorrow", or "15 Jan". */
export function dueLabel(dueOn: string): string {
  if (dueOn === dayFromToday()) return "Today";
  if (dueOn === dayFromToday(1)) return "Tomorrow";
  if (dueOn === dayFromToday(-1)) return "Yesterday";
  return new Date(`${dueOn}T00:00:00`).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
  });
}

export const TASK_OVERDUE_TONE =
  "text-rose-500 [:root[data-theme=dark]_&]:text-rose-300";

/** What the timeline says happened, without the person's name. */
export function describeTaskEvent(event: TaskEvent): string {
  const to = event.to ?? "";
  const from = event.from ?? "";
  switch (event.kind) {
    case "created":
      return "made the task";
    case "assigned":
      return to ? `gave it to ${to}` : `took it off ${from || "everybody"}`;
    case "forwarded":
      return `forwarded it to ${to}`;
    case "status":
      return `moved it to ${to}`;
    case "title":
      return `renamed it to “${to}”`;
    case "due":
      return to ? `set the due day to ${dueLabel(to)}` : "took off the due day";
    case "priority":
      return `set the priority to ${to}`;
    case "description":
      return "edited the details";
    case "comment":
      return to ? `commented: ${to}` : "commented";
    case "attachment":
      return "added files";
  }
}

export const TASK_PRIORITIES: Record<
  TaskPriority,
  { label: string; tone: string; bars: number }
> = {
  urgent: {
    label: "Urgent",
    tone: "text-rose-600 [:root[data-theme=dark]_&]:text-rose-300",
    bars: 0,
  },
  high: {
    label: "High",
    tone: "text-amber-600 [:root[data-theme=dark]_&]:text-amber-300",
    bars: 3,
  },
  medium: {
    label: "Medium",
    tone: "text-blue-600 [:root[data-theme=dark]_&]:text-blue-300",
    bars: 2,
  },
  low: { label: "Low", tone: "text-(--muted)", bars: 1 },
};

/** Three bars, the unused ones faint. */
export function PriorityBars({
  bars = 2,
  size = 17,
  className,
}: {
  bars?: number;
  size?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="currentColor"
      aria-hidden="true"
      className={className}
    >
      {[
        [1.5, 9, 5],
        [6.5, 5.5, 8.5],
        [11.5, 2, 12],
      ].map(([x, y, height], index) => (
        <rect
          key={x}
          x={x}
          y={y}
          width="3"
          height={height}
          rx="1"
          opacity={index < bars ? 1 : 0.32}
        />
      ))}
    </svg>
  );
}

/** The bars for how much it matters; a red triangle for urgent. */
export function TaskPriorityIcon({
  priority,
  size = 17,
  calm = false,
}: {
  priority: TaskPriority;
  size?: number;
  /** In the list, medium is grey as low is. */
  calm?: boolean;
}) {
  const { bars, ...info } = TASK_PRIORITIES[priority];
  const tone = calm && priority === "medium" ? "text-(--muted)" : info.tone;
  if (!bars)
    return (
      <Warning
        size={size}
        weight="fill"
        aria-hidden="true"
        className={`shrink-0 ${tone}`}
      />
    );
  return (
    <PriorityBars bars={bars} size={size} className={`shrink-0 ${tone}`} />
  );
}

const DAY_MS = 24 * 60 * 60 * 1000;
const days = (count: number) => `${count} day${count === 1 ? "" : "s"}`;

export function lateBy(dueOn: string): string {
  const late = Math.round(
    (Date.parse(dayFromToday()) - Date.parse(dueOn)) / DAY_MS,
  );
  // The server's day is India's: late there can still be today here.
  return late > 0 ? `${days(late)} late` : "Late";
}

export function stuckFor(statusChangedAt: string): string {
  return `Stuck for ${days(Math.floor((Date.now() - Date.parse(statusChangedAt)) / DAY_MS))}`;
}

export const TASK_STUCK_TONE =
  "text-orange-800 [:root[data-theme=dark]_&]:text-orange-300";
