import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { CircleIcon as Circle } from "@phosphor-icons/react/Circle";
import { CircleHalfIcon as CircleHalf } from "@phosphor-icons/react/CircleHalf";
import { EyeIcon as Eye } from "@phosphor-icons/react/Eye";
import type { Icon } from "@phosphor-icons/react";
import type { TaskEvent, TaskStatus, TaskSummary } from "@veolms/contracts";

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
    tone: "text-(--accent)",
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
    description: "Finished; the people who gave it are told",
  },
};

const UNKNOWN_STATUS: TaskStatusInfo = {
  label: "Open",
  icon: Circle,
  weight: "bold",
  tone: "text-(--accent)",
  description: "",
};

/** A newer server may send a state this build does not know: drawn as open. */
export const taskStatusInfo = (status: TaskStatus): TaskStatusInfo =>
  TASK_STATUSES[status] ?? UNKNOWN_STATUS;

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
      return "created the task";
    case "assigned":
      return from
        ? `changed the assignee from ${from} to ${to || "nobody"}`
        : to
          ? `gave the task to ${to}`
          : "left the task with nobody";
    case "forwarded":
      return from
        ? `forwarded the task from ${from} to ${to}`
        : `forwarded the task to ${to}`;
    case "status":
      return `moved it from ${from} to ${to}`;
    case "title":
      return `renamed it from "${from}" to "${to}"`;
    case "due":
      return to ? `set the due day to ${dueLabel(to)}` : "took off the due day";
    case "priority":
      return `changed the priority from ${from} to ${to}`;
    case "description":
      return "edited the description";
    case "comment":
      return to ? `commented: ${to}` : "commented";
    case "attachment":
      return "added files";
  }
}

/** Open and stuck for days, or late: what a card flags. */
export function taskFlags(task: TaskSummary): string[] {
  return [task.overdue ? "Overdue" : "", task.stuck ? "Stuck" : ""].filter(
    Boolean,
  );
}
