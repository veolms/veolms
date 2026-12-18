import { useCallback, useEffect, useRef, useState } from "react";
import type {
  CartItemInput,
  CheckoutPreviewResponse,
} from "@veolms/contracts/commerce/order";
import { toMajorUnits } from "@veolms/contracts/commerce/money";
import { useCheckoutPreview } from "../../services/payments";
import {
  bumpTotals,
  isBumpRefusal,
  withBump,
  type BumpTotalRow,
} from "./orderBump";

export type OfferedBump = NonNullable<
  NonNullable<CheckoutPreviewResponse["bump"]>["offered"]
>;

/** Said when the add-on the buyer saw is no longer the one on offer. */
export const BUMP_CHANGED_NOTICE =
  "The add-on changed — please review your total";

const PREVIEW_DELAY_MS = 250;

export interface OrderBumpState {
  offered: OfferedBump | null;
  selected: boolean;
  toggle: () => void;
  /** A preview for the latest choice is on its way: hold the payment. */
  pending: boolean;
  /** Course (or Bundle), Add-on, Total, in major units; empty unless ticked. */
  lines: BumpTotalRow[];
  notice: string | null;
  /** After a refusal from create: untick, say why, and ask again. */
  refresh: () => Promise<void>;
}

/**
 * The add-on offered with a single course or bundle checkout. It is asked
 * for once when `enabled` (a paid item while the sale is open), then again
 * 250 ms after the last toggle, coupon or item change; only the latest
 * answer counts.
 */
export function useOrderBump({
  item,
  couponCode,
  enabled,
}: {
  item: CartItemInput;
  couponCode: string | null;
  enabled: boolean;
}): OrderBumpState {
  const previewCheckout = useCheckoutPreview().mutateAsync;
  const [offered, setOffered] = useState<OfferedBump | null>(null);
  const [selected, setSelected] = useState(false);
  const [pending, setPending] = useState(false);
  const [lines, setLines] = useState<BumpTotalRow[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  // Forces a fresh preview (a refusal from create) when nothing else changed.
  const [nonce, setNonce] = useState(0);

  const offeredRef = useRef<OfferedBump | null>(null);
  const seqRef = useRef(0);
  const firstRef = useRef(true);
  const waitersRef = useRef<Array<() => void>>([]);

  useEffect(() => {
    const settleWaiters = () => {
      const waiters = waitersRef.current;
      waitersRef.current = [];
      for (const resolve of waiters) resolve();
    };
    if (!enabled) {
      // Nothing is offered; what is returned below says so. The next
      // enabling asks again at once.
      seqRef.current += 1;
      firstRef.current = true;
      offeredRef.current = null;
      settleWaiters();
      return undefined;
    }
    const seq = ++seqRef.current;
    const delay = firstRef.current ? 0 : PREVIEW_DELAY_MS;
    firstRef.current = false;
    const handle = window.setTimeout(async () => {
      try {
        const res = await previewCheckout({
          items: [withBump(item, selected, offeredRef.current)],
          ...(couponCode ? { couponCode } : {}),
        });
        if (seq !== seqRef.current) return;
        const next = res.bump?.offered ?? null;
        offeredRef.current = next;
        setOffered(next);
        const ticked = Boolean(res.bump?.selected && next);
        if (selected && !ticked) setSelected(false);
        const currency = res.pricing.currency;
        const inMinor = res.pricing.amountUnit === "minor";
        setLines(
          ticked
            ? bumpTotals(
                res.lines ?? [],
                item.itemType === "bundle" ? "Bundle" : "Course",
              ).map((row) => ({
                ...row,
                amount: inMinor
                  ? toMajorUnits(row.amount, currency)
                  : row.amount,
              }))
            : [],
        );
      } catch (error) {
        if (seq !== seqRef.current) return;
        setLines([]);
        if (selected && isBumpRefusal(error)) {
          // The add-on changed since it was shown: untick and ask again.
          setSelected(false);
          setNotice(BUMP_CHANGED_NOTICE);
          return;
        }
        // Its price is unknown, so it is not offered; the course still is.
        offeredRef.current = null;
        setOffered(null);
        setSelected(false);
      } finally {
        if (seq === seqRef.current) {
          setPending(false);
          settleWaiters();
        }
      }
    }, delay);
    return () => window.clearTimeout(handle);
  }, [enabled, item, couponCode, selected, nonce, previewCheckout]);

  // A coupon or item change while ticked holds the payment until the new
  // total is in; unticked, the add-on is not charged, so nothing is held.
  const itemKey = JSON.stringify(item);
  const pricedFor = useRef({ itemKey, couponCode });
  if (
    pricedFor.current.itemKey !== itemKey ||
    pricedFor.current.couponCode !== couponCode
  ) {
    pricedFor.current = { itemKey, couponCode };
    if (selected && enabled && !pending) setPending(true);
  }

  const toggle = useCallback(() => {
    setNotice(null);
    setPending(true);
    setSelected((was) => !was);
  }, []);

  const refresh = useCallback(() => {
    setSelected(false);
    setLines([]);
    setNotice(BUMP_CHANGED_NOTICE);
    setPending(true);
    setNonce((n) => n + 1);
    return new Promise<void>((resolve) => {
      waitersRef.current.push(resolve);
    });
  }, []);

  return enabled
    ? { offered, selected, toggle, pending, lines, notice, refresh }
    : {
        offered: null,
        selected: false,
        toggle,
        pending: false,
        lines: [],
        notice: null,
        refresh,
      };
}
