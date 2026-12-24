import { CaretRightIcon as CaretRight } from "@phosphor-icons/react/CaretRight";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { LockSimpleIcon as LockSimple } from "@phosphor-icons/react/LockSimple";
import { Link } from "react-router";
import { FOCUS_RING, HAIRLINE } from "../../coding-practice/shared/ui";
import { challengePath } from "../shared/challenge";
import type { LabChallenge } from "./challengeSlots";

const CARET = (
  <CaretRight size={12} weight="bold" aria-hidden="true" className="shrink-0" />
);

/** Where this lab sits, with the way back to the challenge. */
export function Crumbs({ challenge }: { challenge: LabChallenge }) {
  const { slug, title, partName, stage, stagesInPart, dayNumber, days } =
    challenge;
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm font-semibold">
      <nav aria-label="Where you are" className="min-w-0">
        <ol className="m-0 flex list-none flex-wrap items-center gap-x-1.5 gap-y-1 p-0 text-(--muted)">
          <li>
            <Link
              to={challengePath(slug)}
              className={`rounded text-(--text-secondary) underline underline-offset-2 hover:text-(--text) ${FOCUS_RING}`}
            >
              {title}
            </Link>
          </li>
          {partName ? (
            <li className="flex items-center gap-1.5">
              {CARET}
              {partName}
            </li>
          ) : null}
          {stage && stagesInPart ? (
            <li
              aria-current="page"
              className="flex items-center gap-1.5 font-bold text-(--text)"
            >
              {CARET}
              Stage {stage} of {stagesInPart}
            </li>
          ) : null}
        </ol>
      </nav>
      {dayNumber > 0 ? (
        <span className="text-(--text-secondary)">
          Day {dayNumber} of {days}
        </span>
      ) : null}
    </div>
  );
}

const STATE_WORDS = {
  working: "working",
  in_progress: "in progress",
  locked: "locked",
} as const;

/** "What you're building": the project's parts and how far each one is. */
export function Building({ parts }: { parts: LabChallenge["parts"] }) {
  if (parts.length === 0) return null;
  const current = parts.findIndex((part) => part.current);
  return (
    <section
      aria-label="What you're building"
      className={`grid gap-3 rounded-xl border bg-[color-mix(in_srgb,var(--text)_3%,transparent)] px-3 py-2.5 ${HAIRLINE}`}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
        <h3 className="font-bold text-(--text)">What you&apos;re building</h3>
        {current >= 0 ? (
          <span className="text-(--muted)">
            Part {current + 1} of {parts.length}
          </span>
        ) : null}
      </div>
      <ol className="m-0 grid list-none grid-cols-[repeat(auto-fit,minmax(4.5rem,1fr))] gap-y-2 overflow-hidden p-0">
        {parts.map((part, index) => (
          <li
            key={part.name}
            aria-current={part.current ? "step" : undefined}
            className="relative grid content-start justify-items-center gap-1 px-0.5 text-center"
          >
            {index > 0 ? (
              <span
                aria-hidden="true"
                className={`absolute top-2.75 right-1/2 w-full border-t-2 ${
                  parts[index - 1]!.state === "working"
                    ? "border-(--found)"
                    : "border-dashed border-[color-mix(in_srgb,var(--text)_22%,transparent)]"
                }`}
              />
            ) : null}
            <span
              aria-hidden="true"
              className={`relative grid size-6 place-items-center rounded-full ${
                part.state === "working"
                  ? "bg-(--found) text-(--on-found)"
                  : part.state === "in_progress"
                    ? "border-2 border-(--text) bg-(--canvas)"
                    : "border-2 border-[color-mix(in_srgb,var(--text)_28%,transparent)] bg-(--canvas) text-(--muted)"
              }`}
            >
              {part.state === "working" ? (
                <Check size={14} weight="bold" />
              ) : part.state === "in_progress" ? (
                <span className="size-2 rounded-full bg-(--text)" />
              ) : (
                <LockSimple size={12} weight="bold" />
              )}
            </span>
            <span
              className={`text-sm leading-tight break-words ${part.current ? "font-bold text-(--text)" : "text-(--text-secondary)"}`}
            >
              {part.name}
              <span className="sr-only">, {STATE_WORDS[part.state]}</span>
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
