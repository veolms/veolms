import { Check } from "@phosphor-icons/react/Check";
import { WarningCircle } from "@phosphor-icons/react/WarningCircle";
import { Button } from "../../components/Button";

/**
 * The open question's save state, quiet until needed. While it saves there
 * is nothing to see (a screen reader hears "Saving…"); when it has saved, a
 * small grey "Saved"; only a failure speaks up, in red, with a way to send
 * it again.
 */
export function QuestionSaveStatus({
  status,
  onRetry,
}: {
  status: "saving" | "saved" | "failed" | null;
  onRetry: () => void;
}) {
  const failed = status === "failed";
  return (
    <>
      <p
        role="status"
        aria-live="polite"
        data-autosave-state={failed ? "error" : undefined}
        className={
          status === "saving" || status === null
            ? "sr-only"
            : `inline-flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap ${
                failed ? "text-(--danger)" : "text-(--text-secondary)"
              }`
        }
      >
        {status === "saving" ? (
          "Saving…"
        ) : status === "saved" ? (
          <>
            <Check size={14} weight="bold" aria-hidden="true" />
            Saved
          </>
        ) : failed ? (
          <>
            <WarningCircle size={14} weight="bold" aria-hidden="true" />
            Not saved
          </>
        ) : null}
      </p>
      {failed ? (
        <Button
          variant="quiet"
          elevation="flat"
          onClick={onRetry}
          className="h-8.5! bg-transparent! px-3! text-xs! hover:bg-(--hover)!"
        >
          Try again
        </Button>
      ) : null}
    </>
  );
}
