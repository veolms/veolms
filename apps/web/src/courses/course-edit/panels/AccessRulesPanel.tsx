import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { LockKeyIcon as LockKey } from "@phosphor-icons/react/LockKey";
import type { AccessRulesFormState } from "../../course-editor/accessRulesState";
import {
  accessEndDate,
  dayCount,
  fixedAccessDays,
  formatLongDate,
} from "../accessLength";

/** The Access Rules part's right panel: its name and tile. */
export const ACCESS_RULES_PANEL = {
  title: "In plain words",
  tile: { colour: "amber", icon: LockKey },
} as const;

/** "questions", "comments" and "notes" joined as a sentence says them. */
function joinWords(words: string[]): string {
  if (words.length <= 1) return words.join("");
  return `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}

/** What learners can do inside a lesson, in one or two sentences. */
function takingPartSentence(rules: AccessRulesFormState): string {
  const kinds = [
    { on: rules.enableQA, can: "ask questions", off: "Q&A" },
    { on: rules.enableComments, can: "comment", off: "Comments" },
    { on: rules.enableNotes, can: "keep notes", off: "Notes" },
  ];
  const can = kinds.filter((kind) => kind.on).map((kind) => kind.can);
  const off = kinds.filter((kind) => !kind.on).map((kind) => kind.off);
  if (can.length === 0) {
    return "Learners cannot ask questions, comment or keep notes.";
  }
  const offWords =
    off.length === 0
      ? ""
      : ` ${joinWords(off)} ${off.length === 1 ? "is" : "are"} off.`;
  return `Learners can ${joinWords(can)}.${offWords}`;
}

/** How long access lasts, as a sentence. */
function lengthSentence(rules: AccessRulesFormState): string {
  if (rules.durationMode === "lifetime") {
    return "Learners keep the course forever.";
  }
  const days = fixedAccessDays(rules);
  return days
    ? `Access ends ${dayCount(days)} after a learner joins.`
    : "How long access lasts is not chosen yet.";
}

/**
 * The Access Rules part's right panel (spec §9): the same rules as plain
 * sentences, and an example with real dates for a learner who joins today.
 */
export function AccessRulesPanel({
  accessRules,
  linkedOnly,
}: {
  accessRules: AccessRulesFormState;
  /** "Linked course only": the course is not sold on its own. */
  linkedOnly: boolean;
}) {
  const sentences = [
    linkedOnly
      ? "Not sold on its own. Learners get it through a course that links it."
      : "Anyone on the academy can buy or join.",
    lengthSentence(accessRules),
    takingPartSentence(accessRules),
  ];
  const today = new Date();
  const days = fixedAccessDays(accessRules);
  const ends =
    accessRules.durationMode === "lifetime"
      ? "Never"
      : days
        ? formatLongDate(accessEndDate(days, today))
        : null;
  return (
    <div className="flex flex-col gap-3">
      <ul className="le-card m-0 flex list-none flex-col gap-3 rounded-xl bg-(--surface) px-3.5 py-3">
        {sentences.map((sentence) => (
          <li
            key={sentence}
            className="flex items-start gap-2.5 text-[calc(0.8125rem*var(--le-scale,1))] leading-normal text-(--text)"
          >
            <CheckCircle
              size={16}
              weight="bold"
              aria-hidden="true"
              className="mt-0.5 shrink-0 text-(--status-live)"
            />
            {sentence}
          </li>
        ))}
      </ul>
      {ends ? (
        <>
          <p className="m-0 mt-2 text-[calc(0.8125rem*var(--le-scale,1))] text-(--le-text-3)">
            An example
          </p>
          <dl className="le-card m-0 rounded-xl bg-(--surface) px-3.5 py-1">
            <div className="flex items-center justify-between gap-3 border-b border-[color-mix(in_srgb,var(--text)_9%,transparent)] py-2 text-[calc(0.8125rem*var(--le-scale,1))]">
              <dt className="text-(--le-text-2)">Joins</dt>
              <dd className="m-0 font-semibold text-(--text)">
                {formatLongDate(today)}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3 py-2 text-[calc(0.8125rem*var(--le-scale,1))]">
              <dt className="text-(--le-text-2)">Access ends</dt>
              <dd className="m-0 font-semibold text-(--text)">{ends}</dd>
            </div>
          </dl>
        </>
      ) : null}
    </div>
  );
}
