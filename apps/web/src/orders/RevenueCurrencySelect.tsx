import {
  REVENUE_DISPLAY_CURRENCIES,
  type RevenueDisplayCurrency,
} from "@veolms/contracts/commerce/money";
import { ThemedSelect, type ThemedSelectOption } from "../ThemedSelect";
import {
  setRevenueCurrency,
  useRevenueCurrency,
} from "../services/orders/displayCurrency";

const SYMBOLS: Record<RevenueDisplayCurrency, string> = {
  INR: "₹",
  USD: "$",
  EUR: "€",
  GBP: "£",
  CAD: "CA$",
  AUD: "A$",
  SGD: "S$",
};

const OPTIONS: readonly ThemedSelectOption<RevenueDisplayCurrency>[] =
  REVENUE_DISPLAY_CURRENCIES.map((code) => [code, `${SYMBOLS[code]} ${code}`]);

/** Picks the currency revenue is shown in, on every screen that shows it. */
export function RevenueCurrencySelect({
  className,
  triggerClassName,
}: {
  /** Sizes and places the whole control. */
  className?: string;
  triggerClassName?: string;
}) {
  const { currency } = useRevenueCurrency();
  return (
    <div className={className}>
      <ThemedSelect
        value={currency}
        onValueChange={setRevenueCurrency}
        options={OPTIONS}
        ariaLabel="Currency"
        triggerClassName={triggerClassName}
      />
    </div>
  );
}
