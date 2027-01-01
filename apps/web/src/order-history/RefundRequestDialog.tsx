import { useId, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowCounterClockwiseIcon as ArrowCounterClockwise } from "@phosphor-icons/react/ArrowCounterClockwise";
import { CircleNotchIcon as CircleNotch } from "@phosphor-icons/react/CircleNotch";
import { XIcon as X } from "@phosphor-icons/react/X";

import type { OrderHistoryItem } from "./orderHistoryData";
import { ModalOverlay } from "../components/layers/ModalOverlay";

export interface RefundRequestDialogProps {
  order: OrderHistoryItem | null;
  submitting: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: (reason: string) => void;
}

/**
 * Confirms a refund before it is asked for: an eligible purchase is
 * refunded at once and its course taken away, so the learner is told so
 * first. A purchase paid by bank transfer goes to staff instead.
 */
export function RefundRequestDialog({
  order,
  submitting,
  error,
  onCancel,
  onConfirm,
}: RefundRequestDialogProps) {
  const titleId = useId();
  const reasonId = useId();
  const [reason, setReason] = useState("");
  if (!order) return null;
  const manualTransfer = order.refund?.manualTransfer ?? false;
  // Asked for before, or played more than reported: staff decide, and
  // nothing ends yet.
  const staffReview = order.refund?.staffReview ?? false;

  return createPortal(
    <ModalOverlay
      onClose={onCancel}
      className="bg-black/70 backdrop-blur-xs animate-in fade-in duration-150"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
    >
      <form
        className="flex max-h-full w-full max-w-md flex-col rounded-[20px] border border-(--border) bg-(--card-surface) p-6 shadow-2xl animate-in zoom-in-95 duration-150"
        style={{ boxShadow: "var(--card-floating-shadow,var(--card-shadow))" }}
        onSubmit={(event) => {
          event.preventDefault();
          if (!submitting) onConfirm(reason.trim());
        }}
      >
        <div className="flex shrink-0 items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <span
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-(--accent-soft) text-(--accent-ink,var(--accent))"
              aria-hidden="true"
            >
              <ArrowCounterClockwise size={21} weight="bold" />
            </span>
            <h2
              id={titleId}
              className="text-lg font-bold tracking-tight text-(--text)"
            >
              Request a refund?
            </h2>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close"
            className="cursor-pointer rounded-lg p-1.5 text-(--muted) transition-colors hover:bg-(--hover) hover:text-(--text)"
          >
            <X size={18} />
          </button>
        </div>

        <div className="-mx-1 min-h-0 overflow-y-auto overscroll-contain px-1">
          <p className="mt-4 text-sm font-semibold text-(--text)">
            {order.courseTitle}
            <span className="font-mono text-(--muted)">
              {" "}
              · {order.formattedAmount}
            </span>
          </p>
          <p className="mt-2 text-sm leading-relaxed text-(--text-secondary)">
            This refunds the whole order: everything bought in it, not only the
            course shown.{" "}
            {staffReview
              ? "Our team reviews this request before it is refunded, because you've asked for a refund of this course before or have opened a lot of it. You keep your access until they decide. If they approve it, the money goes back and your access to every course in the order ends."
              : manualTransfer
                ? `We'll send ${order.formattedAmount} back by bank transfer and let you know when it's done. Your access to every course in the order ends when the refund is made.`
                : `${order.formattedAmount} goes back to your original payment method, usually within 5 to 10 business days. You'll lose access to every course in the order straight away.`}
            {/^emi\b/iu.test(order.payment.label)
              ? " You paid by EMI: your bank may not give back the interest and fees it charged."
              : ""}
          </p>

          <label
            htmlFor={reasonId}
            className="mt-4 block text-xs font-semibold text-(--text-secondary)"
          >
            Tell us why (optional)
          </label>
          <textarea
            id={reasonId}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            maxLength={1000}
            rows={3}
            className="mt-1.5 w-full resize-none rounded-xl border border-(--border) bg-(--canvas) px-3 py-2 text-sm text-(--text) outline-none placeholder:text-(--muted) focus:border-(--accent) focus:ring-2 focus:ring-(--accent)/20"
            placeholder="What could have been better?"
          />

          {error && (
            <p role="alert" className="mt-3 text-sm text-rose-400">
              {error}
            </p>
          )}
        </div>

        <div className="mt-5 flex shrink-0 flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={onCancel}
            autoFocus
            className="cursor-pointer rounded-xl border border-[color-mix(in_srgb,var(--text)_16%,transparent)] px-4 py-2.5 text-sm font-semibold text-(--text) transition-colors hover:bg-(--hover)"
          >
            Keep my course
          </button>
          <button
            type="submit"
            disabled={submitting}
            aria-busy={submitting}
            className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl bg-rose-500 px-4 py-2.5 text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-wait disabled:opacity-60"
          >
            {submitting && (
              <CircleNotch size={15} className="animate-spin" aria-hidden />
            )}
            {manualTransfer || staffReview
              ? "Request refund"
              : `Refund ${order.formattedAmount}`}
          </button>
        </div>
      </form>
    </ModalOverlay>,
    document.body,
  );
}
