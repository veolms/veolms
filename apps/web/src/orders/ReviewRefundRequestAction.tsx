import { memo, useState } from "react";
import { CircleNotchIcon as CircleNotch } from "@phosphor-icons/react/CircleNotch";
import { getApiError } from "../lib/api-error";
import { useReviewRefundRequest } from "../services/orders";
import { ASK_ADMIN_TO_REVIEW_REFUND } from "./needsRefundHelpers";

export interface ReviewRefundRequestActionProps {
  /** Whether the viewer may answer refund requests (`refund.review`). */
  canReview: boolean;
  requestId: string;
  /** The order, as the row shows it: "#ORD-...". */
  orderNumber: string;
  /** What goes back, formatted: "₹600". */
  amount: string;
  /**
   * Paid by bank or UPI transfer: staff send the money back themselves and
   * record it on the order, so there is nothing to refund from here.
   */
  paidByManualTransfer: boolean;
  setNotice?: (message: string) => void;
}

type Answer = "approve" | "reject";

// The same row of buttons as RejectTransferRequestAction, and one height in
// every state for the same reason: the table below is placed from it.
const actionClass =
  "inline-flex h-7 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border px-2.5 transition-colors cursor-pointer disabled:pointer-events-none disabled:opacity-50";
const neutralClass =
  "border-[color-mix(in_srgb,var(--text)_12%,transparent)] bg-[color-mix(in_srgb,var(--surface-strong)_80%,transparent)] text-(--muted) hover:border-(--accent) hover:text-(--accent-ink,var(--accent))";
const dangerClass =
  "border-rose-500/25 bg-rose-500/10 text-rose-400 hover:bg-rose-500/20";
const labelClass = "text-[11px] font-semibold";

/**
 * Answers a refund a learner asked for: refund it (the money goes back and
 * access to the order ends) or decline it (nothing changes). Asks once more
 * first, because neither can be undone.
 */
export const ReviewRefundRequestAction = memo(
  function ReviewRefundRequestAction({
    canReview,
    requestId,
    orderNumber,
    amount,
    paidByManualTransfer,
    setNotice,
  }: ReviewRefundRequestActionProps) {
    const review = useReviewRefundRequest();
    const [confirming, setConfirming] = useState<Answer | null>(null);

    // Awaited: the row is gone by the time this settles (see
    // RejectTransferRequestAction).
    const answer = async (action: Answer) => {
      try {
        await review.mutateAsync({
          requestId,
          payload: { action, preserveAccess: false },
        });
        setNotice?.(
          action === "approve"
            ? `Refund of ${amount} for order ${orderNumber} made.`
            : `Refund request for order ${orderNumber} declined.`,
        );
      } catch (error) {
        setConfirming(null);
        setNotice?.(
          getApiError(error).message ||
            "The request could not be answered. Please try again.",
        );
      }
    };

    if (!canReview) {
      return (
        <p className={`flex h-7 items-center text-(--muted) ${labelClass}`}>
          {ASK_ADMIN_TO_REVIEW_REFUND}
        </p>
      );
    }

    if (!confirming) {
      return (
        <div className="flex items-center gap-2">
          {!paidByManualTransfer && (
            <button
              type="button"
              onClick={() => setConfirming("approve")}
              className={`${actionClass} ${neutralClass}`}
            >
              <span className={labelClass}>Refund {amount}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setConfirming("reject")}
            className={`${actionClass} ${neutralClass}`}
          >
            <span className={labelClass}>Decline</span>
          </button>
        </div>
      );
    }

    return (
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => void answer(confirming)}
          disabled={review.isPending}
          title={
            confirming === "approve"
              ? "The money goes back and access to the order ends"
              : "The learner keeps the course and cannot ask again"
          }
          className={`${actionClass} ${dangerClass}`}
        >
          {review.isPending && (
            <CircleNotch
              size={12}
              className="animate-spin"
              aria-hidden="true"
            />
          )}
          <span className={labelClass}>
            {confirming === "approve"
              ? `Yes, refund ${amount}`
              : "Yes, decline for good"}
          </span>
        </button>
        <button
          type="button"
          onClick={() => setConfirming(null)}
          disabled={review.isPending}
          className={`${actionClass} ${neutralClass}`}
        >
          <span className={labelClass}>Cancel</span>
        </button>
      </div>
    );
  },
);
