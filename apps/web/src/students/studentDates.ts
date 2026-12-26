const day = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
});
const month = new Intl.DateTimeFormat("en-GB", {
  month: "short",
  year: "numeric",
});
const full = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

/** "Today", "Yesterday", "23 Dec" while it is recent; the month after that. */
export function listDate(value: string | Date | null | undefined): string {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return "—";
  const midnight = (of: Date) => new Date(of).setHours(0, 0, 0, 0);
  const daysAgo = Math.round(
    (midnight(new Date()) - midnight(date)) / 86_400_000,
  );
  if (daysAgo <= 0) return "Today";
  if (daysAgo === 1) return "Yesterday";
  return daysAgo < 31 ? day.format(date) : month.format(date);
}

/** "22 Dec 2026". A day without a time is the viewer's day, not UTC's. */
export const fullDate = (value: string | Date) =>
  full.format(
    new Date(
      typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/u.test(value)
        ? `${value}T00:00:00`
        : value,
    ),
  );
