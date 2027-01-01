import { useId } from "react";
import { ArrowRightIcon as ArrowRight } from "@phosphor-icons/react/ArrowRight";
import { CircleNotchIcon as CircleNotch } from "@phosphor-icons/react/CircleNotch";
import { buttonClassName } from "../../components/Button";

/**
 * "Next: <part>" at the end of a draft course's part: it opens the next
 * part, as the old bottom bar's Next did. When it is off, the reason sits
 * beside it.
 */
export function NextPartButton({
  nextLabel,
  onNext,
  offReason,
  busy = false,
}: {
  nextLabel: string;
  onNext: () => void;
  /** Why it cannot be used now; it is on when this is not given. */
  offReason?: string;
  /** The part being left is still saving. */
  busy?: boolean;
}) {
  const reasonId = useId();
  const off = Boolean(offReason) || busy;
  return (
    <div className="mt-2 flex flex-wrap items-center justify-end gap-x-3 gap-y-2 max-sm:flex-col-reverse max-sm:items-stretch">
      {offReason ? (
        <span
          id={reasonId}
          className="text-[calc(0.8125rem*var(--le-scale,1))] font-medium text-(--muted) max-sm:text-center"
        >
          {offReason}
        </span>
      ) : null}
      <button
        type="button"
        onClick={off ? undefined : onNext}
        disabled={off}
        aria-describedby={offReason ? reasonId : undefined}
        data-control-radius-action
        className={buttonClassName({
          variant: "primary",
          elevation: "flat",
          className: "max-sm:h-11 max-sm:w-full",
        })}
      >
        {busy ? (
          <CircleNotch
            size={16}
            weight="bold"
            aria-hidden="true"
            className="animate-spin motion-reduce:animate-none"
          />
        ) : null}
        {`Next: ${nextLabel}`}
        {busy ? null : (
          <ArrowRight size={16} weight="bold" aria-hidden="true" />
        )}
      </button>
    </div>
  );
}
