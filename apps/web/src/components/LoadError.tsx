import { ArrowClockwise } from "@phosphor-icons/react/ArrowClockwise";
import { WarningCircle } from "@phosphor-icons/react/WarningCircle";
import { getApiError } from "../lib/api-error";
import { useOnlineStatus } from "../lib/useOnlineStatus";
import { Button } from "./Button";
import { LoadingSpinnerIcon } from "./LoadingSpinner";
import { useSaysNothingKept } from "./nothingKept";

/** What failed for lack of a network is asked for again as it returns. */
export const OFFLINE_MESSAGE =
  "You're offline. This loads by itself once you're back online.";

/**
 * What a page, panel or list shows when it could not be loaded: what
 * happened in plain words, and a button to try again. Only for a failed
 * load with nothing to show; a failed refresh keeps what is on screen.
 */
export function LoadError({
  subject,
  title,
  message = "Something went wrong on our side or with your connection.",
  error,
  compact = false,
  testId,
  onRetry,
  retrying = false,
  offlineTitle,
  named = false,
}: {
  /** What failed to load, as it reads in a sentence: "the discussion". */
  subject: string;
  /** In place of "We couldn't load …", when nothing went wrong. */
  title?: string;
  /** The line under it, when there is something more useful to say. */
  message?: string;
  /** The failed request's error: a refusal (4xx) says why in its own words. */
  error?: unknown;
  /** Inside a form field or at the end of a list: no icon, less room. */
  compact?: boolean;
  testId?: string;
  onRetry?: () => void;
  /**
   * The list is being asked for again. The message stays where it is, with
   * its button busy, rather than giving way to the loading placeholders: a
   * shorter block there pulled the list's scroll up, which the phone's
   * bottom menu took for the learner scrolling up and came back.
   */
  retrying?: boolean;
  /**
   * Set while there is no network: shown in place of the failure, without
   * the alarm or the button, as it loads by itself once back online.
   */
  offlineTitle?: string;
  /**
   * One thing an address names. Gone, or an address that names nothing, it is
   * not there, and trying again would not bring it.
   */
  named?: boolean;
}) {
  const online = useOnlineStatus();
  useSaysNothingKept(!online && !compact);
  const refusal = error ? getApiError(error) : null;
  const refused =
    refusal !== null && refusal.status >= 400 && refusal.status < 500;
  const missing =
    named &&
    (refusal?.status === 404 || refusal?.code === "REQUEST_VALIDATION_FAILED");
  if (offlineTitle) {
    return (
      <div
        className={`flex flex-1 shrink-0 flex-col items-center justify-center px-4 text-center ${compact ? "py-4" : "py-12"}`}
        data-testid={testId}
        role="status"
      >
        <p className="font-semibold text-(--text)">{offlineTitle}</p>
        <p className="mx-auto mt-1 max-w-md text-sm leading-6 text-(--muted)">
          They will show when you are back online.
        </p>
      </div>
    );
  }
  return (
    // It fills the room under the lesson's header when there is room, and is
    // never squeezed below its own height when there is not (a long
    // description opened above it): squeezed, its words spilled up over the
    // filters and the list had nothing left to scroll.
    <div
      className={`flex flex-1 shrink-0 flex-col items-center justify-center px-4 text-center ${compact ? "py-4" : "py-12"}`}
      data-testid={testId}
      role="alert"
    >
      {compact ? null : (
        <span
          className="mb-3 grid size-12 place-items-center rounded-full bg-rose-500/12 text-rose-400 [:root[data-theme=light]_&]:text-rose-600"
          aria-hidden="true"
        >
          <WarningCircle size={26} weight="fill" />
        </span>
      )}
      <p className={`font-semibold text-(--text) ${compact ? "text-sm" : ""}`}>
        {title ?? (
          <>
            We couldn&rsquo;t {missing ? "find" : "load"} {subject}
          </>
        )}
      </p>
      <p className="mx-auto mt-1 max-w-md text-sm leading-6 text-(--muted)">
        {missing
          ? "The link may be wrong, or it was deleted."
          : refused
            ? refusal.message
            : online
              ? message
              : OFFLINE_MESSAGE}
      </p>
      {onRetry && !missing ? (
        <Button
          motion="static"
          // The margin is the phone's bottom menu and some room above it.
          className={`scroll-mb-28 ${compact ? "mt-3" : "mt-4"}`}
          onClick={(event) => {
            // A button pressed while partly under the bottom menu is
            // brought clear of it, so its answer can be seen.
            event.currentTarget.scrollIntoView({
              block: "nearest",
              behavior: window.matchMedia("(prefers-reduced-motion: reduce)")
                .matches
                ? "auto"
                : "smooth",
            });
            onRetry();
          }}
          disabled={retrying}
          aria-busy={retrying}
        >
          {retrying ? (
            <LoadingSpinnerIcon size={17} className="text-current!" />
          ) : (
            <ArrowClockwise size={17} weight="bold" aria-hidden="true" />
          )}
          <span className="font-semibold">
            {retrying ? "Trying again…" : "Try again"}
          </span>
        </Button>
      ) : null}
    </div>
  );
}
