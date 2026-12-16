import { Check } from "@phosphor-icons/react/Check";
import { CircleNotch } from "@phosphor-icons/react/CircleNotch";
import { WarningCircle } from "@phosphor-icons/react/WarningCircle";

/**
 * The open question's save state, in the look of the top bar's "All saved":
 * small, secondary grey, a glyph and words. Red when the save failed.
 */
export function QuestionSaveStatus({
  status,
}: {
  status: "saving" | "saved" | "failed" | null;
}) {
  if (!status) return null;
  const failed = status === "failed";
  const Glyph =
    status === "saving" ? CircleNotch : failed ? WarningCircle : Check;
  return (
    <p
      role="status"
      aria-live="polite"
      data-autosave-state={failed ? "error" : undefined}
      className={`inline-flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap ${
        failed ? "text-(--danger)" : "text-(--text-secondary)"
      }`}
    >
      <Glyph
        size={14}
        weight="bold"
        aria-hidden="true"
        className={
          status === "saving"
            ? "animate-spin motion-reduce:animate-none"
            : undefined
        }
      />
      {status === "saving"
        ? "Saving…"
        : failed
          ? "Not saved"
          : "Question saved"}
    </p>
  );
}
