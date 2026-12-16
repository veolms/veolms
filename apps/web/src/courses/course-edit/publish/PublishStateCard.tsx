import { useId } from "react";
import { CircleNotchIcon as CircleNotch } from "@phosphor-icons/react/CircleNotch";
import { InfoIcon as Info } from "@phosphor-icons/react/Info";
import { LightningIcon as Lightning } from "@phosphor-icons/react/Lightning";
import { XCircleIcon as XCircle } from "@phosphor-icons/react/XCircle";
import type { CourseValidationResponse } from "@veolms/contracts";
import { buttonClassName } from "../../../components/Button";

const SPINNER = (
  <CircleNotch
    size={16}
    weight="bold"
    aria-hidden="true"
    className="animate-spin motion-reduce:animate-none"
  />
);

/** Why "Publish course" is off on a draft, or undefined when it is on. */
function publishOffReason(
  validation: CourseValidationResponse | undefined,
  isValidating: boolean,
): string | undefined {
  if (validation?.canPublish) return undefined;
  if (!validation) {
    return isValidating ? "Checking the course…" : "Check the course first.";
  }
  // One checklist row per failing part: that is what "below" shows.
  const count = Object.values(validation.sections).filter(
    (section) => !section.valid,
  ).length;
  if (count === 0) return "Fix the things below first.";
  return `Fix the ${count} ${count === 1 ? "thing" : "things"} below first.`;
}

/** Why Unpublish waits, named by what is running. */
function busyReason(actionLoading: string | null): string {
  if (actionLoading === "publish") return "Wait for publishing to finish.";
  if (actionLoading === "save" || actionLoading === "draft") {
    return "Wait for saving to finish.";
  }
  return "Wait for the check to finish.";
}

/**
 * The Publish part's state card (spec §9): Draft or Published in big
 * words, one line, and the one button that changes it. While "Publish
 * course" is off, the reason sits beside it. The buttons open today's
 * two questions; neither sends a price or access change that waits for
 * its own Save.
 */
export function PublishStateCard({
  isPublished,
  validation,
  isValidating,
  actionLoading,
  onPublish,
  onUnpublish,
  publishValidationError,
}: {
  isPublished: boolean;
  validation: CourseValidationResponse | undefined;
  isValidating: boolean;
  /** What is in progress ("publish", "unpublish", "validate", …). */
  actionLoading: string | null;
  /** Opens the "notify learners?" question, then publishes. */
  onPublish: () => void;
  /** Opens the "unpublish?" question. */
  onUnpublish: () => void;
  /** Why the last publish was refused, if it was. */
  publishValidationError: string | null;
}) {
  const reasonId = useId();
  const busy = actionLoading !== null;
  // Unpublish is off only while something else runs: it says what.
  const offReason = isPublished
    ? busy && actionLoading !== "unpublish"
      ? busyReason(actionLoading)
      : undefined
    : publishOffReason(validation, isValidating);
  const line = isPublished
    ? "Learners can see, buy and join this course."
    : offReason
      ? "Learners cannot see this course yet."
      : "Everything is ready. Learners cannot see this course yet.";
  return (
    <section className="le-card min-w-0 rounded-xl bg-(--surface) px-4.5 py-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <span
          aria-hidden="true"
          className="grid size-10 shrink-0 place-items-center rounded-full bg-[color-mix(in_srgb,var(--text)_6%,transparent)]"
        >
          <span
            className={`size-3 rounded-full ${
              isPublished ? "bg-(--status-live)" : "bg-(--status-draft)"
            }`}
          />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="m-0 text-[calc(1.375rem*var(--le-scale,1))] leading-tight font-bold text-(--text)">
            {isPublished ? "Published" : "Draft"}
          </h3>
          <p className="m-0 mt-0.5 text-[calc(0.84375rem*var(--le-scale,1))] leading-normal text-(--le-text-2)">
            {line}
          </p>
        </div>
        <div className="flex items-center gap-3 max-sm:w-full max-sm:flex-col max-sm:items-stretch">
          {offReason ? (
            <span
              id={reasonId}
              className="text-[calc(0.8125rem*var(--le-scale,1))] leading-snug font-medium text-(--le-text-2) sm:max-w-50 sm:text-right"
            >
              {offReason}
            </span>
          ) : null}
          {isPublished ? (
            <button
              type="button"
              onClick={onUnpublish}
              disabled={busy}
              aria-describedby={offReason ? reasonId : undefined}
              data-control-radius-action
              className={buttonClassName({
                variant: "dangerOutline",
                elevation: "flat",
                // The words a little toward the text colour: 4.5:1 on the
                // card (the outline keeps the plain red).
                className:
                  "whitespace-nowrap text-[color-mix(in_srgb,var(--danger)_80%,var(--text))]! max-sm:h-11 max-sm:w-full",
              })}
            >
              {actionLoading === "unpublish" ? (
                SPINNER
              ) : (
                <XCircle size={16} weight="bold" aria-hidden="true" />
              )}
              {actionLoading === "unpublish" ? "Unpublishing…" : "Unpublish"}
            </button>
          ) : (
            <button
              type="button"
              onClick={onPublish}
              disabled={busy || Boolean(offReason)}
              aria-describedby={offReason ? reasonId : undefined}
              data-control-radius-action
              className={buttonClassName({
                variant: "primary",
                elevation: "flat",
                className: "whitespace-nowrap max-sm:h-11 max-sm:w-full",
              })}
            >
              {actionLoading === "publish" ? (
                SPINNER
              ) : (
                <Lightning size={16} weight="bold" aria-hidden="true" />
              )}
              {actionLoading === "publish" ? "Publishing…" : "Publish course"}
            </button>
          )}
        </div>
      </div>
      {publishValidationError ? (
        <p
          role="alert"
          className="m-0 mt-3 flex items-center gap-2 text-[calc(0.8125rem*var(--le-scale,1))] font-semibold text-(--danger)"
        >
          <Info size={16} weight="bold" aria-hidden="true" />
          {publishValidationError}
        </p>
      ) : null}
    </section>
  );
}
