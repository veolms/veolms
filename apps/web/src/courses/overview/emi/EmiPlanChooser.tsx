import { useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { XIcon as X } from "@phosphor-icons/react/X";
import type { EmiBank } from "@veolms/contracts";
import { formatMoney } from "@veolms/contracts/commerce/money";
import { Button } from "../../../components/Button";
import { ModalOverlay } from "../../../components/layers/ModalOverlay";
import {
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
  type DrawerDismissThen,
} from "../../../components/ui/drawer";
import { useIsPhone } from "../../../home/learner/useIsPhone";
import type { EmiChoice } from "../../../services/payments";

interface ChooserProps {
  banks: EmiBank[];
  amount: number;
  currency: string;
  onClose: () => void;
  onChoose: (choice: EmiChoice) => void;
}

/** Bank, then tenure, then on to the payment window. */
export default function EmiPlanChooser(props: ChooserProps) {
  const phone = useIsPhone();
  const titleId = useId();
  const dismissThenRef = useRef<DrawerDismissThen>(null);
  // The layer closes before the purchase goes on: it may open another page.
  const choose = (choice: EmiChoice) => {
    const dismissThen = dismissThenRef.current;
    if (dismissThen) dismissThen(() => props.onChoose(choice));
    else props.onChoose(choice);
  };
  const plans = <EmiPlanForm {...props} onChoose={choose} />;

  if (phone) {
    return (
      <Drawer
        open
        onOpenChange={(open) => {
          if (!open) props.onClose();
        }}
        dismissThenRef={dismissThenRef}
        showSwipeHandle
      >
        <DrawerContent>
          <DrawerHeader>
            <DrawerTitle>Pay by EMI</DrawerTitle>
          </DrawerHeader>
          {plans}
        </DrawerContent>
      </Drawer>
    );
  }
  return createPortal(
    <ModalOverlay
      tone="page"
      onClose={props.onClose}
      dismissThenRef={dismissThenRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
    >
      <div className="flex max-h-full w-full max-w-md flex-col rounded-[20px] border border-(--border) bg-(--card-surface,var(--surface)) text-(--text) shadow-[var(--card-floating-shadow,var(--card-shadow))]">
        <div className="flex shrink-0 items-center justify-between gap-4 p-4 pb-0">
          <h2 id={titleId} className="m-0 text-lg font-bold tracking-tight">
            Pay by EMI
          </h2>
          <button
            type="button"
            onClick={props.onClose}
            aria-label="Close"
            className="cursor-pointer rounded-lg p-1.5 text-(--muted) transition-colors hover:bg-(--hover) hover:text-(--text)"
          >
            <X size={18} />
          </button>
        </div>
        {plans}
      </div>
    </ModalOverlay>,
    document.body,
  );
}

function EmiPlanForm({ banks, amount, currency, onChoose }: ChooserProps) {
  const bankId = useId();
  const [code, setCode] = useState(banks[0]!.code);
  const [months, setMonths] = useState<number | null>(null);
  const bank = banks.find((item) => item.code === code) ?? banks[0]!;
  const plan = bank.plans.find((item) => item.months === months);
  const money = (paise: number) => formatMoney(paise, { currency });

  return (
    <form
      className="flex min-h-0 flex-col gap-3 p-4 pb-[max(1rem,var(--app-inset-bottom))]"
      onSubmit={(event) => {
        event.preventDefault();
        if (!plan) return;
        onChoose({
          code: bank.code,
          type: bank.type,
          months: plan.months,
          amount,
        });
      }}
    >
      <label
        htmlFor={bankId}
        className="text-xs font-semibold text-(--text-secondary)"
      >
        Bank and card
      </label>
      <select
        id={bankId}
        value={bank.code}
        onChange={(event) => {
          setCode(event.target.value);
          setMonths(null);
        }}
        className="-mt-1.5 w-full rounded-xl border border-(--border) bg-(--canvas) px-3 py-2.5 text-sm text-(--text) outline-none focus:border-(--accent) focus:ring-2 focus:ring-(--accent)/20"
      >
        {banks.map((item) => (
          <option key={item.code} value={item.code}>
            {item.name}
          </option>
        ))}
      </select>

      <fieldset className="m-0 min-h-0 overflow-y-auto overscroll-contain border-0 p-0">
        <legend className="sr-only">Tenure</legend>
        {bank.plans.map((item) => (
          <label
            key={item.months}
            className="flex cursor-pointer items-start gap-3 border-b border-(--border) px-1 py-2.5 last:border-b-0 hover:bg-(--hover)"
          >
            <input
              type="radio"
              name="emi-months"
              className="mt-1 accent-(--accent)"
              checked={item.months === months}
              onChange={() => setMonths(item.months)}
            />
            <span className="min-w-0 flex-1">
              <span className="flex justify-between gap-3 text-sm font-semibold">
                <span>{item.months} months</span>
                <span className="tabular-nums">
                  {money(item.monthlyInstalment)}/month
                </span>
              </span>
              <Detail>
                {item.annualRate}% a year · interest {money(item.totalInterest)}
              </Detail>
              <Detail>
                Total payable {money(item.totalPayable)}
                {item.processingFee
                  ? ` · bank's processing fee ${money(item.processingFee)}`
                  : ""}
              </Detail>
            </span>
          </label>
        ))}
      </fieldset>

      <p className="m-0 text-xs leading-relaxed text-(--muted)">
        Your bank charges the interest, and may add a processing fee and GST on
        the interest. These figures are an estimate: the final ones are in
        Razorpay’s window and from your bank.
      </p>
      {plan ? (
        <p role="status" className="m-0 text-sm font-semibold">
          Choose {plan.months} months in the next window.
        </p>
      ) : null}
      <Button type="submit" disabled={!plan} className="h-11 rounded-xl">
        Continue
      </Button>
    </form>
  );
}

function Detail({ children }: { children: ReactNode }) {
  return (
    <span className="block text-xs text-(--muted) tabular-nums">
      {children}
    </span>
  );
}
