import type { ChatTask, ChatTaskStatus } from "@veolms/contracts";

export const TASK_STATUSES: ReadonlyArray<{
  id: ChatTaskStatus;
  label: string;
}> = [
  { id: "todo", label: "To do" },
  { id: "doing", label: "Doing" },
  { id: "review", label: "Manual review" },
  { id: "done", label: "Done" },
];

export const taskStatusLabel = (status: ChatTaskStatus) =>
  TASK_STATUSES.find((s) => s.id === status)?.label ?? "Open";

/** Today (plus `offset` days) in India, as `yyyy-mm-dd`: the team's due days. */
export function taskDay(offset = 0, now = new Date()): string {
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  if (offset === 0) return today;
  const moved = new Date(`${today}T00:00:00Z`);
  moved.setUTCDate(moved.getUTCDate() + offset);
  return moved.toISOString().slice(0, 10);
}

/** Past its due day and not done. */
export function taskOverdue(task: Pick<ChatTask, "status" | "dueOn">) {
  return (
    task.status !== "done" && task.dueOn !== null && task.dueOn < taskDay()
  );
}

/** "Today", "Tomorrow", "Yesterday", else "12 Jan". */
export function dueLabel(dueOn: string): string {
  if (dueOn === taskDay()) return "Today";
  if (dueOn === taskDay(1)) return "Tomorrow";
  if (dueOn === taskDay(-1)) return "Yesterday";
  return new Date(`${dueOn}T00:00:00Z`).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

/**
 * A message's task as this version reads it. Messages saved on the device
 * before task tracking (17 Dec) carry the old `{ done }` shape, which has no
 * status: reading it as-is crashed the whole chat screen.
 */
export function readTask(
  task: ChatTask | { done?: boolean } | null | undefined,
): ChatTask | null {
  if (!task) return null;
  if ("status" in task && task.status) return task;
  return {
    id: "",
    status: "done" in task && task.done ? "done" : "todo",
    title: "Task",
    assignee: null,
    dueOn: null,
    statusChangedAt: new Date(0).toISOString(),
  };
}
