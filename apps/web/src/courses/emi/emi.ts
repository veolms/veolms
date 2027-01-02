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

/** "Today" for EMI 1, then the days it is asked for: "1–5 February". */
export const emiDueLabel = (part: EmiPart) =>
  part.number === 1 ? "Today" : `1–5 ${month.format(new Date(part.dueOn))}`;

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
