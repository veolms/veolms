import type { AdminOrder } from "@veolms/contracts";
import { formatMoney } from "@veolms/contracts/commerce/money";
import { useRevenueCurrency } from "../services/orders/displayCurrency";
import { formatCurrency } from "./orderHelpers";

/**
 * What an order is worth in the currency revenue is shown in, and the price
 * it was sold at when that is another figure: a dollar sale counts for the
 * rupees the gateway pays out for it.
 */
export function useOrderAmount(order: AdminOrder): {
  main: string;
  /** The price it was sold at, or null when that is `main`. */
  soldFor: string | null;
} {
  const { convert } = useRevenueCurrency();
  const price = formatCurrency(order.totalAmount, order.currency);
  const settlement = order.settlement;
  const counted = settlement ?? {
    amount: order.totalAmount,
    currency: order.currency,
  };
  // Not paid, or not known yet what it earned: the price alone.
  if (!settlement && order.currency !== "INR") {
    return { main: price, soldFor: null };
  }
  const shown = convert(counted);
  const approximate =
    Boolean(settlement?.estimated) || shown.currency !== counted.currency;
  const main = approximate
    ? `≈ ${formatMoney(shown.amount, {
        currency: shown.currency,
        decimals: shown.currency === "INR" ? "never" : "auto",
      })}`
    : formatCurrency(shown.amount, shown.currency);
  return {
    main,
    soldFor: settlement || shown.currency !== order.currency ? price : null,
  };
}

export function OrderAmount({
  order,
  className = "",
  mainClassName = "text-sm",
}: {
  order: AdminOrder;
  className?: string;
  mainClassName?: string;
}) {
  const { main, soldFor } = useOrderAmount(order);
  return (
    <div className={`tabular-nums ${className}`}>
      <p className={`m-0 font-bold text-(--text) ${mainClassName}`}>{main}</p>
      {soldFor && (
        <p className="m-0 text-xs text-(--muted)">
          <span className="sr-only">Sold for </span>
          {soldFor}
        </p>
      )}
    </div>
  );
}
