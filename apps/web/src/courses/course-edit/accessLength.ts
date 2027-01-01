import type { DescribedSelectOption } from "../../components/lesson-editor/DescribedSelect";
import {
  accessRulesValidity,
  type AccessRulesFormState,
  type DurationUnit,
} from "../course-editor/accessRulesState";

/**
 * The unit menu beside "How long": a typing aid. What is saved is a number
 * of days, and after a reload the length shows in days.
 */
export const DURATION_UNIT_OPTIONS: readonly DescribedSelectOption<DurationUnit>[] =
  [
    {
      value: "Days",
      label: "Days",
      description: "For short courses and trials",
    },
    { value: "Weeks", label: "Weeks", description: "Counted as 7 days each" },
    {
      value: "Months",
      label: "Months",
      description: "Counted as 30 days each",
    },
    {
      value: "Years",
      label: "Years",
      description: "Counted as 365 days each",
    },
  ];

const LONG_DATE = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "long",
  year: "numeric",
});

/** A date as the page writes it: "8 March 2027". */
export function formatLongDate(date: Date): string {
  return LONG_DATE.format(date);
}

/** The day access ends for a learner who joins on `joined`. */
export function accessEndDate(days: number, joined: Date): Date {
  const end = new Date(joined);
  end.setDate(end.getDate() + days);
  return end;
}

/** The days a fixed length gives, or null when the length is not fixed. */
export function fixedAccessDays(state: AccessRulesFormState): number | null {
  const validity = accessRulesValidity(state);
  return validity?.durationType === "fixed_duration"
    ? validity.durationDays
    : null;
}

/** "1 day" / "90 days". */
export function dayCount(days: number): string {
  return `${days} ${days === 1 ? "day" : "days"}`;
}
