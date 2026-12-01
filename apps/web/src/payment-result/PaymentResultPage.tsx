import type { ComponentType } from "react";
import { ArrowCounterClockwiseIcon as Refunded } from "@phosphor-icons/react/ArrowCounterClockwise";
import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { HourglassMediumIcon as Hourglass } from "@phosphor-icons/react/HourglassMedium";
import { XCircleIcon as XCircle } from "@phosphor-icons/react/XCircle";
import type { ConfirmCheckoutReturnResponse } from "@veolms/contracts";
import { useNavigate } from "react-router";
import { Button } from "../components/Button";
import { ElevatedCard } from "../components/ElevatedCard";
import { LoadingSpinnerIcon } from "../components/LoadingSpinner";
import { useOrder } from "../services/orders";
import { useCheckoutReturn } from "../services/payments";

type Outcome = ConfirmCheckoutReturnResponse["outcome"];

type ResultIcon = ComponentType<{
  size?: number;
  weight?: "fill" | "duotone";
  className?: string;
}>;

interface Result {
  Icon: ResultIcon;
  tone: string;
  title: string;
  text: string;
}

/** Not an order of the person signed in (another account's, or none). */
const UNKNOWN_ORDER: Result = {
  Icon: XCircle,
  tone: "text-(--muted)",
  title: "We couldn’t find this order",
  text: "It may belong to another account. Sign in with the account you paid from.",
};

const RESULTS: Record<Outcome, Result> = {
  paid: {
    Icon: CheckCircle,
    tone: "text-(--success)",
    title: "Payment successful",
    text: "Thank you. Your purchase is unlocked, and the receipt is on its way to your email.",
  },
  pending: {
    Icon: Hourglass,
    tone: "text-(--accent)",
    title: "We are confirming your payment",
    text: "This can take a few minutes. Please do not pay again. You can leave this page: your purchase unlocks by itself once the payment is confirmed.",
  },
  not_paid: {
    Icon: XCircle,
    tone: "text-rose-500",
    title: "The payment was not completed",
    text: "Nothing was bought. You can try again whenever you are ready.",
  },
  not_accepted: {
    Icon: Refunded,
    tone: "text-amber-500",
    title: "Your payment could not be accepted",
    text: "It reached us too late, or for a different amount, so nothing was bought. Your money will be returned to you. You can buy again from the course page.",
  },
  refunded: {
    Icon: Refunded,
    tone: "text-(--muted)",
    title: "This payment was refunded",
    text: "The refund is on your purchase history.",
  },
};

/**
 * `/payment/<order>`: where a buyer lands after paying on a gateway's own
 * page. What is shown is the gateway's answer to the server, asked again
 * while it is not final; nothing in the address decides it.
 */
export function PaymentResultPage({ orderId }: { orderId: string }) {
  const navigate = useNavigate();
  const result = useCheckoutReturn(orderId);
  const order = useOrder(orderId);

  const items = order.data?.items ?? [];
  const item = items[0];
  const courseId = item?.opensCourseId ?? item?.courseId;
  const coursePath = courseId ? `/courses/${courseId}/overview` : null;

  // Not answered yet, or asked without an answer: never shown as a failure.
  const unknown = result.error?.status === 404;
  const outcome: Outcome | null =
    result.data ?? (result.isError && !unknown ? "pending" : null);
  const shown = unknown ? UNKNOWN_ORDER : outcome ? RESULTS[outcome] : null;

  return (
    <main
      className="mx-auto flex w-full max-w-xl min-w-0 flex-col font-sans"
      aria-labelledby="payment-result-title"
    >
      <ElevatedCard
        padded
        className="flex flex-col items-center gap-3 py-10! text-center"
      >
        <div role="status" className="flex flex-col items-center gap-3">
          {shown ? (
            <shown.Icon size={56} weight="fill" className={shown.tone} />
          ) : (
            <LoadingSpinnerIcon size={44} />
          )}
          <h1
            id="payment-result-title"
            className="m-0 text-xl font-bold text-(--text)"
          >
            {shown?.title ?? "Checking your payment…"}
          </h1>
          <p className="m-0 max-w-md text-sm leading-6 text-(--muted)">
            {shown?.text ?? "One moment, please don’t close this page."}
          </p>
        </div>
        {item ? (
          <p className="m-0 text-sm font-semibold text-(--text)">
            {items.map((one) => one.titleSnapshot).join(", ")}
          </p>
        ) : null}
        {shown ? (
          <div className="mt-3 flex flex-wrap items-center justify-center gap-2.5">
            {outcome === "paid" && courseId ? (
              <Button
                onClick={() =>
                  void navigate(`/learn/${encodeURIComponent(courseId)}`)
                }
              >
                Start learning
              </Button>
            ) : null}
            {(outcome === "not_paid" || outcome === "not_accepted") &&
            coursePath ? (
              <Button onClick={() => void navigate(coursePath)}>
                {outcome === "not_paid" ? "Try again" : "Back to the course"}
              </Button>
            ) : null}
            <Button
              variant="quiet"
              onClick={() => void navigate("/purchase-history")}
            >
              Purchase history
            </Button>
          </div>
        ) : null}
      </ElevatedCard>
    </main>
  );
}
