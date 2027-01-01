import { useCallback, useEffect, useRef } from "react";
import {
  useAwaitPaidOrder,
  useReleaseCheckoutOrder,
} from "./payment.mutations";

/**
 * What follows a payment window that closed without a payment the page heard
 * of: the order is let go, or, where a payment for it may still arrive,
 * watched so that what was bought opens by itself.
 */
export function useClosedPaymentWindow() {
  const releaseOrder = useReleaseCheckoutOrder();
  const awaitPaidOrder = useAwaitPaidOrder();
  const watchRef = useRef<AbortController | null>(null);
  // The page has gone: nothing is watched for it, or it would be navigated.
  const goneRef = useRef(false);

  const stopWatching = useCallback(() => watchRef.current?.abort(), []);
  useEffect(() => {
    goneRef.current = false;
    return () => {
      goneRef.current = true;
      stopWatching();
    };
  }, [stopWatching]);

  /** `mayStillArrive`: the server kept the order, or could not be asked. */
  async function release(orderId: string) {
    try {
      const { released, status } = await releaseOrder.mutateAsync(orderId);
      return {
        released,
        mayStillArrive:
          !released &&
          (status === "pending" ||
            status === "payment_processing" ||
            status === "paid"),
      };
    } catch {
      return { released: false, mayStillArrive: true };
    }
  }

  /** Resolves true once the order is paid and this page still wants to know. */
  async function watch(orderId: string): Promise<boolean> {
    if (goneRef.current) return false;
    stopWatching();
    const watching = new AbortController();
    watchRef.current = watching;
    const paid = await awaitPaidOrder(orderId, watching.signal);
    return paid && !watching.signal.aborted;
  }

  return { release, watch, stopWatching };
}
