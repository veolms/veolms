import { useCallback, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  REVENUE_DISPLAY_CURRENCIES,
  type RevenueDisplayCurrency,
} from "@veolms/contracts/commerce/money";
import { convertRevenue } from "./convertRevenue";
import { orderKeys } from "./orders.keys";
import { ordersService } from "./orders.service";

/**
 * The currency staff see their revenue in, kept on this device. Revenue is
 * kept in rupees; another currency is those rupees at today's rate.
 */
const STORAGE_KEY = "veolms-revenue-currency";
const BASE: RevenueDisplayCurrency = REVENUE_DISPLAY_CURRENCIES[0];

const listeners = new Set<() => void>();
let chosen: RevenueDisplayCurrency | undefined;

function read(): RevenueDisplayCurrency {
  if (chosen) return chosen;
  let stored: string | null = null;
  try {
    stored = window.localStorage.getItem(STORAGE_KEY);
  } catch {
    // Storage is blocked: the choice lasts until the page is closed.
  }
  chosen = REVENUE_DISPLAY_CURRENCIES.find((code) => code === stored) ?? BASE;
  return chosen;
}

export function setRevenueCurrency(currency: RevenueDisplayCurrency): void {
  chosen = currency;
  try {
    window.localStorage.setItem(STORAGE_KEY, currency);
  } catch {
    // As above.
  }
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useRevenueCurrency() {
  const currency = useSyncExternalStore(subscribe, read, () => BASE);
  const rates = useQuery({
    queryKey: orderKeys.exchangeRates(),
    queryFn: () => ordersService.getExchangeRates(),
    enabled: currency !== BASE,
    staleTime: 60 * 60 * 1000,
  });
  const perUsd = rates.data?.perUsd;

  /**
   * An amount in the chosen currency, or as it is when its rate is not
   * known (yet).
   */
  const convert = useCallback(
    (money: { amount: number; currency: string }) => {
      const from = perUsd?.[money.currency];
      const to = perUsd?.[currency];
      if (money.currency === currency || !from || !to) return money;
      return { amount: Math.round((money.amount / from) * to), currency };
    },
    [perUsd, currency],
  );

  /** The same for a whole revenue response, whose figures are in `from`. */
  const convertResponse = useCallback(
    <T>(response: T, from: string | undefined): T => {
      const rateFrom = from ? perUsd?.[from] : undefined;
      const rateTo = perUsd?.[currency];
      if (from === currency || !rateFrom || !rateTo) return response;
      return convertRevenue(response, rateTo / rateFrom, currency);
    },
    [perUsd, currency],
  );

  return { currency, convert, convertResponse };
}
