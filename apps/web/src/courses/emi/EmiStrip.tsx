import { Button } from "../../components/Button";
import { formatPriceWithCurrency } from "../overview/coursePriceFormat";
import { overviewCardClasses } from "../overview/overviewStyles";
import type { EmiPart } from "./emiTestData";

/** For a learner paying by EMI: how far they are, and the next one. */
export function EmiStrip({
  parts,
  paid,
  onPayNext,
  onPayRest,
}: {
  parts: EmiPart[];
  paid: number;
  onPayNext: () => void;
  onPayRest: () => void;
}) {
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
          Next: {formatPriceWithCurrency(next.amount, "INR")}, {next.due}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button className="flex-1" onClick={onPayNext}>
          Pay EMI {next.number}
        </Button>
        {parts.length - paid > 1 ? (
          <Button variant="helper" className="flex-1" onClick={onPayRest}>
            Pay the rest
          </Button>
        ) : null}
      </div>
    </section>
  );
}
