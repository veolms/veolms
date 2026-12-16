import { ArrowClockwiseIcon as ArrowClockwise } from "@phosphor-icons/react/ArrowClockwise";
import { Check } from "@phosphor-icons/react/Check";

/**
 * The open question's save state, quiet until needed. While it saves there
 * is nothing to see (a screen reader hears "Saving…"); when it has saved, a
 * small grey "Saved"; only a failure speaks up: "Not saved", with a small
 * red icon button that sends it again.
 */
export function QuestionSaveStatus({
  status,
  onRetry,
}: {
  status: "saving" | "saved" | "failed" | null;
  onRetry: () => void;
}) {
  if (status === "failed") {
    return (
      <div className="ml-3 inline-flex items-center gap-2 whitespace-nowrap">
        <button
          type="button"
          onClick={onRetry}
          aria-label="Retry saving"
          title="Retry saving"
          className="relative inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md bg-rose-500/12 text-rose-500 transition-colors duration-150 before:absolute before:-inset-2.5 before:content-[''] hover:bg-rose-500/22 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) motion-reduce:transition-none sm:before:hidden"
        >
          <ArrowClockwise size={14} weight="bold" aria-hidden="true" />
        </button>
        <p
          role="status"
          aria-live="polite"
          data-autosave-state="error"
          className="text-xs font-semibold text-(--text)"
        >
          Not saved
        </p>
      </div>
    );
  }
  return (
    <p
      role="status"
      aria-live="polite"
      className={
        status === "saved"
          ? "ml-3 inline-flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap text-(--text-secondary)"
          : "sr-only"
      }
    >
      {status === "saving" ? (
        "Saving…"
      ) : status === "saved" ? (
        <>
          <Check size={14} weight="bold" aria-hidden="true" />
          Saved
        </>
      ) : null}
    </p>
  );
}
