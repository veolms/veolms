import { forwardRef } from "react";
import type { Icon, IconProps } from "@phosphor-icons/react";
import type { RevenueDisplayCurrency } from "@veolms/contracts/commerce/money";
import { CurrencyDollarIcon as CurrencyDollar } from "@phosphor-icons/react/CurrencyDollar";
import { CurrencyEurIcon as CurrencyEur } from "@phosphor-icons/react/CurrencyEur";
import { CurrencyGbpIcon as CurrencyGbp } from "@phosphor-icons/react/CurrencyGbp";
import { CurrencyInrIcon as CurrencyInr } from "@phosphor-icons/react/CurrencyInr";
import { useRevenueCurrency } from "../services/orders/displayCurrency";

const ICONS: Record<RevenueDisplayCurrency, Icon> = {
  INR: CurrencyInr,
  USD: CurrencyDollar,
  EUR: CurrencyEur,
  GBP: CurrencyGbp,
  CAD: CurrencyDollar,
  AUD: CurrencyDollar,
  SGD: CurrencyDollar,
};

/** The sign of the currency revenue is shown in. */
export const RevenueCurrencyIcon: Icon = forwardRef<SVGSVGElement, IconProps>(
  function RevenueCurrencyIcon(props, ref) {
    const CurrencyIcon = ICONS[useRevenueCurrency().currency];
    return <CurrencyIcon ref={ref} {...props} />;
  },
);
