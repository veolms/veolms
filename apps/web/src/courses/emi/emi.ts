/** What the pages show of the server's EMIs. Nothing is decided here. */
import type { EmiPart } from "@veolms/contracts";

export interface EmiSection {
  sectionId?: string;
  title: string;
  lessons: ReadonlyArray<unknown>;
}

const month = new Intl.DateTimeFormat("en-IN", {
  month: "long",
  timeZone: "UTC",
});

const shortMonth = new Intl.DateTimeFormat("en-IN", {
  month: "short",
  timeZone: "UTC",
});

/**
 * The days a later EMI is asked for, five from its due date. `dueOn` is
 * already a day of the Indian calendar, so it is read as written.
 */
export function emiDueParts(part: EmiPart) {
  const due = new Date(part.dueOn);
  const day = due.getUTCDate();
  return {
    days: `${day}–${day + 4}`,
    month: month.format(due),
    shortMonth: shortMonth.format(due),
    year: due.getUTCFullYear(),
  };
}

/** "Today" for EMI 1, then the days it is asked for: "1–5 February". */
export const emiDueLabel = (part: EmiPart) => {
  if (part.number === 1) return "Today";
  const due = emiDueParts(part);
  return `${due.days} ${due.month}`;
};

/** Whether the month it is asked for has begun, by the Indian calendar. */
export const isEmiAsked = (part: EmiPart, now = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(now) >=
  part.dueOn;

/** The sections an EMI opens, of the ones the page holds. */
export function emiPartSections<Section extends EmiSection>(
  part: EmiPart,
  sections: readonly Section[],
): Section[] {
  const own = new Set(part.sectionIds);
  return sections.filter(
    (section) => section.sectionId && own.has(section.sectionId),
  );
}

/**
 * The EMI that opens a locked section. One added after the plan was made
 * opens with the last EMI.
 */
export const emiPartOf = (parts: readonly EmiPart[], sectionId: string) =>
  parts.find((part) => part.sectionIds.includes(sectionId))?.number ??
  parts.length;
