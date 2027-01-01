import { lazy, Suspense, useState } from "react";
import { formatMoney } from "@veolms/contracts/commerce/money";
import { useEmiPlans, type EmiChoice } from "../../../services/payments";

const EmiPlanChooser = lazy(() => import("./EmiPlanChooser"));

/**
 * "EMI from ₹X/month", and the plan chooser it opens. Nothing at all while
 * there are no plans for the amount.
 */
export function EmiOffer({
  amount,
  currency,
  disabled,
  onChoose,
}: {
  /** What is to be paid now, in paise; null when there is nothing to offer. */
  amount: number | null;
  currency: string;
  disabled: boolean;
  onChoose: (choice: EmiChoice) => void;
}) {
  const banks = useEmiPlans(amount, currency).data?.banks;
  // The amount the chooser was opened for: a new price closes it.
  const [openFor, setOpenFor] = useState<number | null>(null);
  if (amount === null || !banks?.length) return null;
  const lowest = Math.min(
    ...banks.flatMap((bank) =>
      bank.plans.map((plan) => plan.monthlyInstalment),
    ),
  );
  return (
    <span data-emi-offer="" className="whitespace-nowrap">
      <span aria-hidden="true">· </span>
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpenFor(amount)}
        aria-haspopup="dialog"
        className="-my-2 cursor-pointer rounded-md border-0 bg-transparent px-0.5 py-2 font-semibold text-(--accent-ink,var(--accent)) underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-(--accent) disabled:cursor-default disabled:opacity-55"
      >
        EMI from {formatMoney(lowest, { currency })}/month
      </button>
      {openFor === amount ? (
        <Suspense fallback={null}>
          <EmiPlanChooser
            banks={banks}
            amount={amount}
            currency={currency}
            onClose={() => setOpenFor(null)}
            onChoose={(choice) => {
              setOpenFor(null);
              onChoose(choice);
            }}
          />
        </Suspense>
      ) : null}
    </span>
  );
}
