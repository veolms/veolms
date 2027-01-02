import { useId } from "react";
import { createPortal } from "react-dom";
import { XIcon as X } from "@phosphor-icons/react/X";
import { Button } from "../../components/Button";
import { ModalOverlay } from "../../components/layers/ModalOverlay";
import { formatPriceWithCurrency } from "../overview/coursePriceFormat";
import type { EmiPart } from "./emiTestData";
import { NoInterestMark } from "./NoInterestMark";

/** Before paying EMI 1: each EMI, when it is due and what it opens. */
export default function EmiDialog({
  parts,
  onPay,
  onClose,
}: {
  parts: EmiPart[];
  onPay: () => void;
  onClose: () => void;
}) {
  const titleId = useId();
  return createPortal(
    <ModalOverlay
      tone="page"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onClose={onClose}
    >
      <div className="flex max-h-[calc(100dvh-2rem-var(--app-inset-top)-var(--app-inset-bottom))] w-full max-w-md flex-col gap-4 overflow-y-auto rounded-[20px] bg-(--card-surface,var(--surface)) p-5 text-(--text) shadow-[var(--surface-frame-edge-shadow),var(--card-floating-shadow)] sm:rounded-3xl sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <div className="flex flex-col items-start gap-2">
            <h2 id={titleId} className="m-0 text-xl font-bold tracking-tight">
              Pay with {parts.length} EMIs
            </h2>
            <NoInterestMark />
          </div>
          <Button
            variant="quiet"
            className="size-9 shrink-0 px-0!"
            aria-label="Close"
            onClick={onClose}
          >
            <X size={16} weight="bold" aria-hidden="true" />
          </Button>
        </div>
        <ol className="m-0 flex list-none flex-col gap-2 p-0">
          {parts.map((part) => (
            <li
              key={part.number}
              className="rounded-xl border border-[color-mix(in_srgb,var(--text)_10%,transparent)] px-4 py-3"
            >
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-[0.95rem] font-semibold">
                  EMI {part.number}
                  <span className="ml-2 text-[0.84rem] font-medium text-(--muted)">
                    {part.due}
                  </span>
                </span>
                <span className="text-[1rem] font-bold tabular-nums">
                  {formatPriceWithCurrency(part.amount, "INR")}
                </span>
              </div>
              <p className="m-0 mt-1.5 line-clamp-2 text-[0.84rem] leading-snug text-(--text-secondary)">
                Opens {part.lessons} lesson{part.lessons === 1 ? "" : "s"}:{" "}
                {part.sections.map((section) => section.title).join(", ")}
              </p>
            </li>
          ))}
        </ol>
        <p className="m-0 text-sm text-(--text-secondary)">
          Your next lessons open when you pay the next EMI.
        </p>
        <Button className="w-full" onClick={onPay}>
          Pay {formatPriceWithCurrency(parts[0]!.amount, "INR")} now
        </Button>
      </div>
    </ModalOverlay>,
    document.body,
  );
}
