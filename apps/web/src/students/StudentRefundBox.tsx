import { useId } from "react";
import type { AdminOrder } from "@veolms/contracts";

import { formatCurrency } from "../orders/orderHelpers";
import {
  OUTSIDE_REFUND_EXPLANATION,
  OUTSIDE_REFUND_REFERENCE_LABEL,
  OUTSIDE_REFUND_REFERENCE_MAX_LENGTH,
} from "../orders/orderRefundHelpers";
import { useRefundForm } from "../orders/useRefundForm";
import { boxFooterClasses, boxQuietClasses, StudentBox } from "./StudentBox";

const FIELD =
  "min-h-11 w-full rounded-xl border-0 bg-[color-mix(in_srgb,var(--surface-strong)_72%,var(--canvas))] px-3 text-sm text-(--text) placeholder-(--muted) shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--text)_14%,transparent)] outline-none focus:shadow-[inset_0_0_0_1px_var(--accent),0_0_0_3px_color-mix(in_srgb,var(--accent)_16%,transparent)]";

/** Money back for the order that bought a course, at that course's card. */
export function StudentRefundBox({
  order,
  courseTitle,
  orderCourses,
  linkedCourses,
  anchor,
  onClose,
  setNotice,
}: {
  order: AdminOrder;
  courseTitle: string;
  /** Every course the student has from this order, this one among them. */
  orderCourses: readonly string[];
  /** Courses open to the student only because another course brings them. */
  linkedCourses: readonly string[];
  anchor: Element | null;
  onClose: () => void;
  setNotice?: (message: string) => void;
}) {
  const id = useId();
  const {
    refundType,
    setRefundType,
    partialAmountInr,
    setPartialAmountInr,
    partialAmount: typed,
    reason,
    setReason,
    transferReference,
    setTransferReference,
    preserveAccess,
    setPreserveAccess,
    errorMessage,
    handleSubmit,
    refundedAmount,
    remainingAmount,
    remaining,
    keepsAccess,
    currencySymbol,
    paidByManualTransfer,
    isPending,
  } = useRefundForm(order, onClose, setNotice);

  const amount =
    refundType === "full"
      ? formatCurrency(remainingAmount, order.currency)
      : typed > 0 && typed <= remaining
        ? `${currencySymbol}${typed.toLocaleString()}`
        : "";
  const keeps = keepsAccess || preserveAccess;
  // A line without a course of its own is a bundle.
  const coversMore =
    order.items.length > 1 ||
    orderCourses.length > 1 ||
    order.items[0]?.courseId === null;

  return (
    <StudentBox
      title={`Refund ${courseTitle}`}
      anchor={anchor}
      onClose={onClose}
      unsaved={Boolean(partialAmountInr || reason || transferReference)}
      sending={isPending}
    >
      <form noValidate onSubmit={handleSubmit}>
        <div className="grid gap-3 px-4 py-3 text-sm">
          {coversMore ? (
            <p className="m-0 text-xs text-(--muted)">
              Order {order.orderNumber} paid for{" "}
              {order.items.map((item) => item.titleSnapshot).join(", ")}. A
              refund is of this whole order, not of one course.
              {!keeps && orderCourses.length > 1
                ? ` These courses may lose access: ${orderCourses.join(", ")}.`
                : ""}
            </p>
          ) : null}
          {!keeps && linkedCourses.length > 0 ? (
            <p className="m-0 text-xs text-(--muted)">
              Courses that came with another course may end too:{" "}
              {linkedCourses.join(", ")}.
            </p>
          ) : null}
          {paidByManualTransfer ? (
            <p className="m-0 text-xs text-(--muted)">
              {OUTSIDE_REFUND_EXPLANATION}
            </p>
          ) : null}
          <div role="radiogroup" aria-label="How much">
            {(
              [
                [
                  "full",
                  "Full refund",
                  formatCurrency(remainingAmount, order.currency),
                ],
                ["partial", "Part of it", ""],
              ] as const
            ).map(([value, label, money]) => (
              <label
                key={value}
                className="flex min-h-11 cursor-pointer items-center gap-3"
              >
                <input
                  type="radio"
                  name={`${id}-how`}
                  checked={refundType === value}
                  onChange={() => setRefundType(value)}
                  className="size-4 accent-(--accent)"
                />
                <span className="min-w-0 flex-1 font-medium">{label}</span>
                <span className="font-semibold tabular-nums">{money}</span>
              </label>
            ))}
          </div>
          {refundedAmount > 0 ? (
            <p className="m-0 text-xs text-(--muted)">
              {formatCurrency(refundedAmount, order.currency)} of{" "}
              {formatCurrency(order.totalAmount, order.currency)} already
              refunded.
            </p>
          ) : null}
          {refundType === "partial" ? (
            <label className="grid gap-1.5">
              <span className="text-xs font-semibold">
                Amount in {currencySymbol}
              </span>
              <input
                inputMode="decimal"
                value={partialAmountInr}
                onChange={(event) => setPartialAmountInr(event.target.value)}
                placeholder={`Up to ${formatCurrency(remainingAmount, order.currency)}`}
                className={FIELD}
              />
            </label>
          ) : null}
          {paidByManualTransfer ? (
            <label className="grid gap-1.5">
              <span className="text-xs font-semibold">
                {OUTSIDE_REFUND_REFERENCE_LABEL}
              </span>
              <input
                maxLength={OUTSIDE_REFUND_REFERENCE_MAX_LENGTH}
                value={transferReference}
                onChange={(event) => setTransferReference(event.target.value)}
                className={FIELD}
              />
            </label>
          ) : null}
          <label className="grid gap-1.5">
            <span className="text-xs font-semibold">Reason (optional)</span>
            <input
              maxLength={500}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              className={FIELD}
            />
          </label>
          <div className="flex min-h-11 items-center justify-between gap-3">
            <span id={`${id}-keep`} className="font-medium">
              Keep course access
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={keeps}
              aria-labelledby={`${id}-keep`}
              disabled={keepsAccess}
              onClick={() => setPreserveAccess(!preserveAccess)}
              className={`relative h-5 w-9 shrink-0 cursor-pointer rounded-full after:absolute after:-inset-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) disabled:cursor-default disabled:opacity-60 ${keeps ? "bg-(--accent)" : "bg-[color-mix(in_srgb,var(--text)_22%,transparent)]"}`}
            >
              <span
                className={`absolute top-0.5 left-0.5 size-4 rounded-full shadow transition-transform ${keeps ? "translate-x-4 bg-(--on-accent)" : "bg-white"}`}
              />
            </button>
          </div>
          {errorMessage ? (
            <p role="alert" className="m-0 text-xs text-(--danger)">
              {errorMessage}
            </p>
          ) : null}
        </div>
        <div className={boxFooterClasses}>
          <button
            type="button"
            className={boxQuietClasses}
            onClick={onClose}
            disabled={isPending}
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={isPending}
            className="inline-flex min-h-10 cursor-pointer items-center rounded-lg border-0 bg-rose-600 px-4 text-sm font-bold text-white hover:bg-rose-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) disabled:opacity-60"
          >
            {isPending ? "Refunding…" : `Refund ${amount}`.trim()}
          </button>
        </div>
      </form>
    </StudentBox>
  );
}
