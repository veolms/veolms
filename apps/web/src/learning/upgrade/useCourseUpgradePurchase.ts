import { useEffect, useRef, useState } from "react";
import type { CheckoutEmi } from "@veolms/contracts";
import { productName } from "../../routing/routeDescriptors";
import { useCurrentUser } from "../../services/auth";
import {
  openGatewayCheckout,
  PAYMENT_REFUNDED_ORDER_EXPIRED_MESSAGE,
  paymentWasRefunded,
  readCheckoutStartError,
  useAwaitPaidOrder,
  useCreateCheckoutOrder,
  useClosedPaymentWindow,
  useVerifyPayment,
  type StopGatewayCheckout,
} from "../../services/payments";

/**
 * Buys the whole of a course the learner holds part of, from the upgrade
 * pop-up. The order names only the course: the server prices it, taking off
 * what the learner paid for the part (see `upgradeCredit`). The payment
 * window and its endings are handled as on the course page: a window closed
 * without paying lets the order go, and a payment whose confirmation is late
 * is waited for rather than asked for again.
 */
export function useCourseUpgradePurchase({
  courseId,
  courseTitle,
  onUnlocked,
}: {
  courseId: string;
  courseTitle: string;
  /** The whole course is the learner's: everything it learned is refreshed. */
  onUnlocked: () => void;
}) {
  const currentUser = useCurrentUser();
  const createOrder = useCreateCheckoutOrder();
  const closedWindow = useClosedPaymentWindow();
  const verify = useVerifyPayment();
  const awaitPaidOrder = useAwaitPaidOrder();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [needsPhone, setNeedsPhone] = useState(false);
  // The gateway's own payment window is on screen.
  const [gatewayOpen, setGatewayOpen] = useState(false);
  // One key for this purchase, so a second press reaches the same order.
  const idempotencyKeyRef = useRef<string | null>(null);
  const lastEmiRef = useRef<CheckoutEmi | undefined>(undefined);
  // What the key was made for: the whole course, or which EMIs.
  const keyedForRef = useRef<string>("");
  const stopGatewayRef = useRef<StopGatewayCheckout | null>(null);
  const confirmationRef = useRef<AbortController | null>(null);
  // The pop-up has gone, so a payment window still on its way is not wanted.
  const unmountedRef = useRef(false);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      stopGatewayRef.current?.();
      confirmationRef.current?.abort();
    };
  }, []);

  /** Waits for an order the gateway charged to be marked paid. */
  async function waitUntilPaid(orderId: string) {
    closedWindow.stopWatching();
    confirmationRef.current?.abort();
    const confirmation = new AbortController();
    confirmationRef.current = confirmation;
    setBusy(true);
    setNotice(
      "Payment received. Unlocking the course, this can take a minute. Please do not pay again.",
    );
    const paid = await awaitPaidOrder(orderId, confirmation.signal);
    if (confirmation.signal.aborted) return;
    confirmationRef.current = null;
    setBusy(false);
    setNotice(null);
    if (paid) {
      setError(null);
      onUnlocked();
    } else {
      setError(
        "Your payment was received, but confirming it is taking longer than usual. The course unlocks by itself; check Purchase History in a few minutes. Please do not pay again.",
      );
    }
  }

  /** A window that closed with a payment for it perhaps still on its way. */
  async function followUpUnansweredClose(orderId: string) {
    // One watcher for an order: two would both open what was bought.
    confirmationRef.current?.abort();
    setBusy(false);
    setError(
      "The payment window closed before we heard back from it. If your payment went through, the course unlocks by itself within a few minutes, so please check Purchase History before paying again.",
    );
    if (await closedWindow.watch(orderId)) {
      setError(null);
      onUnlocked();
    }
  }

  /** `emi`: pays the next EMI of the learner's plan, or all that are left. */
  async function pay(emi?: CheckoutEmi) {
    lastEmiRef.current = emi;
    const keyedFor = JSON.stringify(emi ?? null);
    if (keyedForRef.current !== keyedFor) idempotencyKeyRef.current = null;
    keyedForRef.current = keyedFor;
    setBusy(true);
    setError(null);
    setNeedsPhone(false);
    try {
      idempotencyKeyRef.current ??= crypto.randomUUID();
      const order = await createOrder.mutateAsync({
        items: [{ itemType: "course", courseId }],
        idempotencyKey: idempotencyKeyRef.current,
        ...(emi ? { emi } : {}),
      });
      // Nothing left to pay: the order is complete and the course is open.
      if (!order.gateway) {
        setBusy(false);
        onUnlocked();
        return;
      }
      if (order.order.status === "paid") {
        await waitUntilPaid(order.order.id);
        return;
      }

      // Set when the server took the payment but it bought nothing (the
      // order had expired): the window closing afterwards is not a
      // cancellation.
      let paymentRefunded = false;
      const releaseThisOrder = async () => {
        const result = await closedWindow.release(order.order.id);
        if (result.released) idempotencyKeyRef.current = null;
        setBusy(false);
        return result.mayStillArrive;
      };

      const user = currentUser.data;
      stopGatewayRef.current?.();
      // Set once the window has ended in any way.
      let windowEnded = false;
      const endWindow = () => {
        windowEnded = true;
        setGatewayOpen(false);
      };
      const stopGateway = await openGatewayCheckout(
        {
          gateway: order.gateway,
          name: productName,
          description: courseTitle,
          noBankEmi: Boolean(emi),
          prefill: {
            name: user?.displayName || user?.username,
            email: user?.email,
          },
        },
        {
          onPaid: async (proof) => {
            closedWindow.stopWatching();
            endWindow();
            try {
              const result = await verify.mutateAsync({
                orderId: order.order.id,
                ...proof,
              });
              setBusy(false);
              // The next press is a new purchase.
              idempotencyKeyRef.current = null;
              if (paymentWasRefunded(result)) {
                paymentRefunded = true;
                idempotencyKeyRef.current = null;
                setError(PAYMENT_REFUNDED_ORDER_EXPIRED_MESSAGE);
                return;
              }
              onUnlocked();
            } catch {
              // Only our confirmation failed; the server still fulfils the
              // order from the gateway's webhook or its recovery cycle.
              await waitUntilPaid(order.order.id);
            }
          },
          onDismissed: () => {
            endWindow();
            const confirmation = confirmationRef.current;
            if (confirmation && !confirmation.signal.aborted) return;
            if (paymentRefunded) return;
            void releaseThisOrder().then((mayStillArrive) => {
              if (mayStillArrive) {
                void followUpUnansweredClose(order.order.id);
                return;
              }
              setError(
                "The payment window was closed before the payment was completed. You can try again whenever you are ready.",
              );
            });
          },
          onBlocked: (message) => {
            endWindow();
            setError(message);
            void releaseThisOrder();
          },
          onClosedUnanswered: () => {
            endWindow();
            if (!paymentRefunded) void followUpUnansweredClose(order.order.id);
          },
        },
      );
      if (unmountedRef.current) {
        stopGateway();
        return;
      }
      stopGatewayRef.current = stopGateway;
      // The window is on its way: the pop-up steps aside for it. Until now
      // the pop-up stayed, saying the payment is being processed.
      if (!windowEnded) setGatewayOpen(true);
    } catch (failure) {
      setBusy(false);
      setGatewayOpen(false);
      if (
        (failure as { code?: string } | null)?.code ===
        "PHONE_VERIFICATION_REQUIRED"
      ) {
        setNeedsPhone(true);
        return;
      }
      setError(
        readCheckoutStartError(
          failure,
          "Checkout could not be started. Please retry.",
        ),
      );
    }
  }

  return {
    pay,
    busy,
    gatewayOpen,
    error,
    notice,
    needsPhone,
    closePhoneCheck: () => setNeedsPhone(false),
    /** The number is checked: the same purchase goes on. */
    payAfterPhoneCheck: () => {
      setNeedsPhone(false);
      void pay(lastEmiRef.current);
    },
    savedPhoneNo:
      currentUser.data && !currentUser.data.mobileVerified
        ? currentUser.data.phoneNo
        : null,
  };
}
