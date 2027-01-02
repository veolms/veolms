import type { EmiPlanState } from "@veolms/contracts";
import { Button } from "../../components/Button";
import { formatPriceWithCurrency } from "../overview/coursePriceFormat";
import { overviewCardClasses } from "../overview/overviewStyles";
import { emiDueLabel, isEmiAsked } from "./emi";

/** For a learner paying by EMI: how far they are, and the next one. */
export function EmiStrip({
  plan,
  busy,
  error,
  notice,
  onPayNext,
  onPayRest,
}: {
  plan: EmiPlanState;
  busy: boolean;
  error: string | null;
  notice: string | null;
  onPayNext: () => void;
  onPayRest: () => void;
}) {
  const { parts, paid } = plan;
  const next = parts[paid];
  if (!next) return null;
  return (
    <section
      aria-label="EMI"
      data-fixed-radius
      className={`${overviewCardClasses} flex flex-col gap-3 px-4 py-4`}
    >
      <div>
        <p className="m-0 text-[1rem] font-bold text-(--text)">
          EMI {paid} of {parts.length} paid
        </p>
        <div className="mt-2 flex gap-1.5" aria-hidden="true">
          {parts.map((part) => (
            <span
              key={part.number}
              className={`h-1.5 flex-1 rounded-full ${
                part.number <= paid
                  ? "bg-(--accent)"
                  : "bg-[color-mix(in_srgb,var(--text)_10%,transparent)]"
              }`}
            />
          ))}
        </div>
        <p className="m-0 mt-2 text-[0.86rem] text-(--text-secondary)">
          Next: {formatPriceWithCurrency(next.amount / 100, "INR")},{" "}
          {emiDueLabel(next)}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {/* Quieter than "Start Learning" until its month has begun. */}
        <Button
          variant={isEmiAsked(next) ? "primary" : "helper"}
          className="flex-1"
          disabled={busy}
          onClick={onPayNext}
        >
          {busy ? "Processing…" : `Pay EMI ${next.number}`}
        </Button>
        {parts.length - paid > 1 ? (
          <Button
            variant="helper"
            className="flex-1"
            disabled={busy}
            onClick={onPayRest}
          >
            Pay the rest
          </Button>
        ) : null}
      </div>
      {notice ? (
        <p className="m-0 text-sm text-(--text-secondary)" role="status">
          {notice}
        </p>
      ) : null}
      {error ? (
        <p className="m-0 text-sm text-(--danger)" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}
