import { useEffect, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { ArrowClockwiseIcon as ArrowClockwise } from "@phosphor-icons/react/ArrowClockwise";
import { CaretRightIcon as CaretRight } from "@phosphor-icons/react/CaretRight";
import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { CircleNotchIcon as CircleNotch } from "@phosphor-icons/react/CircleNotch";
import { ListChecksIcon as ListChecks } from "@phosphor-icons/react/ListChecks";
import type { CourseValidationResponse } from "@veolms/contracts";
import { buttonClassName } from "../../../components/Button";
import { STATUS_DOTS } from "../../../components/lesson-editor/chips";
import { IconTile } from "../../../components/lesson-editor/IconTile";
import { LESSON_EDITOR_HAIRLINE } from "../../../components/lesson-editor/partIdentity";
import type { CourseEditorStepId } from "../../courseEditorRouting";
import { CourseEditSection } from "../CourseEditSection";
import { partFact, type CoursePartFactData } from "../CoursePartFacts";
import { COURSE_PARTS } from "../courseParts";
import { curriculumIssuesOf, issueTarget } from "../curriculumIssues";

/** Each part the server's check covers, and its key in the answer. */
const CHECKED_PARTS: readonly {
  id: CourseEditorStepId;
  area: keyof CourseValidationResponse["sections"];
}[] = [
  { id: "basics", area: "basics" },
  { id: "curriculum", area: "curriculum" },
  { id: "access-rules", area: "accessRules" },
  { id: "pricing", area: "pricing" },
  { id: "extras", area: "extras" },
];

/** "Checked a moment ago", "Checked 2 min ago", "Checked 3 h ago". */
function checkedWords(checkedAt: number, now: number): string {
  const minutes = Math.floor((now - checkedAt) / 60_000);
  if (minutes < 1) return "Checked a moment ago";
  if (minutes < 60) return `Checked ${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Checked ${hours} h ago`;
  return `Checked ${new Date(checkedAt).toLocaleDateString()}`;
}

/** The time now, read again every 30 seconds while `on`. */
function useNow(on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [on]);
  return now;
}

/**
 * The "Pre-publish checklist" (spec §9): a row per part from the server's
 * check, with a tick and the part's fact, or its first problem and a
 * button that opens the part. "Check again" saves what is pending and
 * checks once more.
 */
export function PublishChecklist({
  validation,
  checkedAt,
  isValidating,
  checking,
  busy,
  factData,
  onCheckAgain,
  onOpenPart,
  onGoToIssue,
}: {
  validation: CourseValidationResponse | undefined;
  /** When the check was last read (ms); 0 or absent before the first. */
  checkedAt?: number;
  /** A check is being fetched. */
  isValidating: boolean;
  /** A check is running ("Check again", or the read on entering Publish). */
  checking: boolean;
  /** Another action (publish, unpublish) is running. */
  busy: boolean;
  factData: CoursePartFactData;
  onCheckAgain: () => void;
  onOpenPart: (part: CourseEditorStepId) => void;
  /** Takes the author to the section or lesson a Curriculum problem names. */
  onGoToIssue?: (target: { sectionId?: string; lessonId?: string }) => void;
}) {
  const reduceMotion = useReducedMotion();
  const checked = Boolean(validation && checkedAt);
  const now = useNow(checked);
  return (
    <CourseEditSection
      colour="indigo"
      icon={ListChecks}
      title="Pre-publish checklist"
      // When the last check was read, as on the Publish board; before the
      // first, what the list is for.
      purpose={
        checked && checkedAt
          ? checkedWords(checkedAt, Math.max(now, checkedAt))
          : "Every part is checked before the course goes live"
      }
      bodyClassName="flex flex-col px-4.5 py-1"
      trailing={
        <button
          type="button"
          onClick={onCheckAgain}
          disabled={busy || checking || isValidating}
          data-control-radius-action
          className={buttonClassName({
            variant: "quiet",
            elevation: "flat",
            className: "whitespace-nowrap max-sm:h-11",
          })}
        >
          {checking ? (
            <CircleNotch
              size={16}
              weight="bold"
              aria-hidden="true"
              className="animate-spin motion-reduce:animate-none"
            />
          ) : (
            <ArrowClockwise size={16} weight="bold" aria-hidden="true" />
          )}
          {checking ? "Checking…" : "Check again"}
        </button>
      }
    >
      <ul className="m-0 flex list-none flex-col p-0">
        {CHECKED_PARTS.map(({ id, area }) => {
          const part = COURSE_PARTS.find((each) => each.id === id)!;
          const section = validation?.sections[area];
          const problem = section && !section.valid;
          const lines: { text: string; go?: () => void }[] = !section
            ? [{ text: isValidating ? "Checking…" : "Not checked yet" }]
            : problem
              ? id === "curriculum" && onGoToIssue
                ? curriculumIssuesOf(validation).map((issue) => {
                    const target = issueTarget(issue);
                    return {
                      text: issue.message,
                      go: target ? () => onGoToIssue(target) : undefined,
                    };
                  })
                : (section.errors.length > 0
                    ? section.errors
                    : ["Needs attention"]
                  ).map((text) => ({ text }))
              : [{ text: partFact(id, factData).fact }];
          // A part marked as a problem always says something.
          if (lines.length === 0) lines.push({ text: "Needs attention" });
          // One plain line, unless there is more than one or one can be gone to.
          const asList = lines.length > 1 || Boolean(lines[0]?.go);
          return (
            <li
              key={id}
              className={`flex min-h-14 items-center gap-3 border-t py-2.5 first:border-t-0 max-[480px]:flex-wrap ${LESSON_EDITOR_HAIRLINE}`}
            >
              <IconTile colour={part.colour} icon={part.icon} size="sm" />
              <div
                className={`min-w-0 flex-1 ${problem ? "max-[480px]:basis-[calc(100%-2.25rem)]" : ""}`}
              >
                <p className="m-0 text-[calc(0.875rem*var(--le-scale,1))] leading-snug font-semibold text-(--text)">
                  {part.label}
                </p>
                {asList ? (
                  <ul className="m-0 mt-1 flex max-h-60 list-none flex-col gap-1.5 overflow-y-auto p-0 text-[calc(0.8125rem*var(--le-scale,1))] leading-normal text-(--text)">
                    {lines.map((line, index) => (
                      <li
                        key={`${index}-${line.text}`}
                        className="flex flex-wrap items-start gap-x-2"
                      >
                        <span
                          aria-hidden="true"
                          className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${STATUS_DOTS.changes}`}
                        />
                        <span className="min-w-0 max-sm:flex-1">
                          {line.text}
                        </span>
                        {line.go ? (
                          <button
                            type="button"
                            onClick={line.go}
                            aria-label={`Show: ${line.text}`}
                            className="cursor-pointer rounded-md px-1 text-(--le-text-2) underline underline-offset-2 hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) max-sm:ml-4 max-sm:inline-flex max-sm:min-h-11 max-sm:basis-full max-sm:items-center"
                          >
                            Show
                          </button>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p
                    className={`m-0 mt-0.5 flex items-start gap-2 text-[calc(0.8125rem*var(--le-scale,1))] leading-normal ${
                      problem ? "text-(--text)" : "text-(--le-text-2)"
                    }`}
                  >
                    {problem ? (
                      <span
                        aria-hidden="true"
                        className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${STATUS_DOTS.changes}`}
                      />
                    ) : null}
                    {lines[0]!.text}
                  </p>
                )}
              </div>
              {problem ? (
                <button
                  type="button"
                  onClick={() => onOpenPart(id)}
                  data-control-radius-action
                  className={buttonClassName({
                    variant: "quiet",
                    elevation: "flat",
                    className:
                      "shrink-0 whitespace-nowrap max-sm:h-11 max-[480px]:ml-9",
                  })}
                >
                  Open {part.label}
                  <CaretRight size={14} weight="bold" aria-hidden="true" />
                </button>
              ) : section ? (
                <motion.span
                  key="tick"
                  initial={reduceMotion ? false : { opacity: 0, scale: 0.6 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ duration: 0.2 }}
                  className="inline-grid shrink-0 place-items-center text-(--status-live)"
                >
                  <CheckCircle size={20} weight="fill" aria-hidden="true" />
                  <span className="sr-only">Passed</span>
                </motion.span>
              ) : null}
            </li>
          );
        })}
      </ul>
    </CourseEditSection>
  );
}
