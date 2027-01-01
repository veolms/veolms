import { httpError } from "../../lib/errors.ts";

/** Tasks run on India time: a due day ends at midnight there. */
const TIME_ZONE = "Asia/Kolkata";

/** Today's date (`yyyy-mm-dd`) and hour in India, from a moment. */
export function indiaClock(now: Date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    hour: Number(get("hour")),
  };
}

/** Past its due day and not done (a task due today is not late yet). */
export function isTaskOverdue(
  task: { status: string; dueOn: string | null },
  now = new Date(),
): boolean {
  return (
    task.status !== "done" &&
    task.dueOn !== null &&
    task.dueOn < indiaClock(now).date
  );
}

/** `2030-02-31` is well formed but not a day. */
export function assertRealDay(day: string | null | undefined): void {
  if (!day) return;
  const parsed = new Date(`${day}T00:00:00Z`);
  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== day
  ) {
    throw httpError(400, "TASK_DAY_INVALID", "That is not a real day.");
  }
}
