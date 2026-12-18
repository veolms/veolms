import { memo, useMemo, useRef, useState, useEffect } from "react";
import { createPortal } from "react-dom";
import type { AdminOrder } from "@veolms/contracts";
import { XIcon as X } from "@phosphor-icons/react/X";
import { ArrowCounterClockwiseIcon as ArrowCounterClockwise } from "@phosphor-icons/react/ArrowCounterClockwise";
import { CircleNotchIcon as CircleNotch } from "@phosphor-icons/react/CircleNotch";
import { WarningCircleIcon as WarningCircle } from "@phosphor-icons/react/WarningCircle";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { useRefundOrder } from "../services/orders";
import { getApiError } from "../lib/api-error";
import {
  minorUnitsPerMajor,
  toMajorUnits,
} from "@veolms/contracts/commerce/money";
import { formatCurrency, getCurrencySymbol } from "./orderHelpers";
import { canRefundPartially, refundTargets } from "./refundLines";
import {
  OUTSIDE_REFUND_EXPLANATION,
  OUTSIDE_REFUND_REFERENCE_LABEL,
  OUTSIDE_REFUND_REFERENCE_MAX_LENGTH,
  isPaidByManualTransfer,
  toOutsideRefundInput,
} from "./orderRefundHelpers";

// 3D design system surface tokens: 0 borders, pure tactile depth via theme-adaptive shadows & highlights
const MODAL_FRAME_CLASS =
  "relative flex max-h-[calc(100dvh-16px)] w-full max-w-[480px] min-w-0 flex-col overflow-hidden rounded-[20px] sm:rounded-[24px] border-none bg-(--card-surface,var(--surface)) text-(--text) shadow-[var(--surface-frame-edge-shadow),var(--card-floating-shadow)] sm:max-h-[calc(100dvh-32px)]";

const RAISED_CARD_CLASS =
  "rounded-[14px] sm:rounded-[16px] border-none bg-(--card-surface-raised,color-mix(in_srgb,var(--surface-strong,var(--surface))_85%,var(--surface))) shadow-(--card-shadow,var(--surface-depth-shadow))";

const SECONDARY_ACTION_CLASS =
  "inline-flex h-9.5 items-center justify-center rounded-[10px] border-none bg-[color-mix(in_srgb,var(--text)_8%,var(--surface))] hover:bg-[color-mix(in_srgb,var(--text)_13%,var(--surface))] active:bg-[color-mix(in_srgb,var(--text)_5%,var(--surface))] px-5 text-[0.82rem] font-semibold text-(--text) shadow-[var(--card-compact-shadow,0_2px_6px_color-mix(in_srgb,var(--text)_10%,transparent))] transition-all duration-150 active:scale-[0.98] cursor-pointer whitespace-nowrap";

export interface OrderRefundModalProps {
  order: AdminOrder | null;
  onClose: () => void;
  setNotice?: (message: string) => void;
}

export const OrderRefundModal = memo(function OrderRefundModal({
  order,
  onClose,
  setNotice,
}: OrderRefundModalProps) {
  const refundMutation = useRefundOrder();

  const [refundType, setRefundType] = useState<"full" | "partial">("full");
  const [partialAmountInr, setPartialAmountInr] = useState<string>("");
  const [reason, setReason] = useState<string>("");
  const [transferReference, setTransferReference] = useState<string>("");
  const [preserveAccess, setPreserveAccess] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [targetKey, setTargetKey] = useState<string>("order");

  // One key per opened dialog. If a submit fails with an unknown outcome
  // (timeout, dropped connection) and the admin clicks again, the retry
  // carries the same key, so the server resumes the first refund instead of
  // issuing a second one. Reopening the dialog starts a new refund.
  const openOrderId = order?.id;
  // A different target is a different refund, so it gets its own key; going
  // back to a target uses the key it had.
  const keysRef = useRef<{ orderId?: string; keys: Map<string, string> }>({
    keys: new Map(),
  });
  const idempotencyKey = useMemo(() => {
    if (!openOrderId) return undefined;
    if (keysRef.current.orderId !== openOrderId) {
      keysRef.current = { orderId: openOrderId, keys: new Map() };
    }
    const { keys } = keysRef.current;
    const known = keys.get(targetKey);
    if (known) return known;
    const created = crypto.randomUUID();
    keys.set(targetKey, created);
    return created;
  }, [openOrderId, targetKey]);

  // A newly opened order starts on the whole order.
  useEffect(() => {
    setTargetKey("order");
  }, [openOrderId]);

  // Lock body scroll and listen for ESC key, only while the dialog is open.
  // This component stays mounted while closed, and locking then left the
  // Orders page unable to scroll wherever the window is the scroller.
  useEffect(() => {
    if (!openOrderId) return;

    // When the refund is started from the details drawer, the drawer already
    // holds the lock and re-applies it on every render. Writing "hidden" back
    // from here after the drawer released it made the drawer save "hidden" as
    // the page's own value, and scrolling stayed locked after both closed.
    const originalOverflow = document.body.style.overflow;
    const lockedHere = originalOverflow !== "hidden";
    if (lockedHere) document.body.style.overflow = "hidden";

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);

    return () => {
      if (lockedHere) document.body.style.overflow = originalOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [onClose, openOrderId]);

  if (!order) return null;

  // What can be refunded: the whole order, or (with an add-on) one line.
  // Minor units; the input is typed in major units.
  const targets = refundTargets(order);
  const target = targets.find((t) => t.key === targetKey) ?? targets[0]!;
  const totalPaid = toMajorUnits(target.refundable, order.currency);
  // A custom amount needs a line to take it from (see canRefundPartially).
  const partialAllowed = canRefundPartially(targets, target);
  const effectiveRefundType = partialAllowed ? refundType : "full";
  // The field was labelled ₹ whatever currency the order was paid in.
  const currencySymbol = getCurrencySymbol(order.currency);
  // An order paid by manual transfer has no gateway payment to refund: staff
  // send the money back themselves and this dialog only records it.
  const paidByManualTransfer = isPaidByManualTransfer(order);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    let amountPaise: number | undefined;
    if (effectiveRefundType === "partial") {
      const parsedInr = parseFloat(partialAmountInr);
      if (isNaN(parsedInr) || parsedInr <= 0) {
        setErrorMessage("Please enter a valid partial refund amount.");
        return;
      }
      if (parsedInr > totalPaid) {
        setErrorMessage(
          `Partial refund cannot exceed the refundable amount (${formatCurrency(target.refundable, order.currency)}).`,
        );
        return;
      }
      amountPaise = Math.round(parsedInr * minorUnitsPerMajor(order.currency));
    } else if (target.orderItemId) {
      // A full refund of one line is that line's remainder.
      amountPaise = target.refundable;
    }

    const outside = toOutsideRefundInput(
      paidByManualTransfer,
      transferReference,
    );
    if (!outside.ok) {
      setErrorMessage(outside.message);
      return;
    }

    try {
      await refundMutation.mutateAsync({
        orderId: order.id,
        payload: {
          orderItemId: target.orderItemId,
          amount: amountPaise,
          reason: reason.trim() || undefined,
          preserveAccess,
          idempotencyKey,
          outsideRefund: outside.outsideRefund,
        },
      });

      setNotice?.(
        paidByManualTransfer
          ? `Refund recorded successfully for order ${order.orderNumber}.`
          : `Refund processed successfully for order ${order.orderNumber}.`,
      );
      onClose();
    } catch (err) {
      setErrorMessage(
        getApiError(err).message ||
          (paidByManualTransfer
            ? "Failed to record refund."
            : "Failed to process refund."),
      );
    }
  };

  const content = (
    <div
      className="fixed inset-0 z-[1200] flex items-center justify-center overflow-y-auto bg-black/60 backdrop-blur-xs p-2 sm:p-4 animate-in fade-in duration-150"
      role="dialog"
      aria-modal="true"
      aria-labelledby="refund-modal-title"
      onClick={onClose}
    >
      <div
        className={`${MODAL_FRAME_CLASS} animate-in zoom-in-95 duration-150`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-4 pt-4 pb-2 sm:px-6 sm:pt-6 sm:pb-3">
          <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
            <div className="flex h-8 w-8 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-[10px] border-none bg-[linear-gradient(145deg,color-mix(in_srgb,#f43f5e_22%,var(--surface))_0%,color-mix(in_srgb,#f43f5e_10%,var(--canvas))_100%)] text-rose-500 shadow-[var(--card-compact-shadow,0_2px_6px_color-mix(in_srgb,var(--text)_12%,transparent))]">
              <ArrowCounterClockwise size={19} weight="bold" />
            </div>
            <div className="min-w-0">
              <h2
                id="refund-modal-title"
                className="m-0 truncate text-[0.98rem] sm:text-[1.05rem] font-semibold tracking-[-0.01em] text-(--text)"
              >
                {paidByManualTransfer ? "Record Refund" : "Issue Refund"}
              </h2>
              <p className="m-0 mt-0.5 truncate text-[0.72rem] sm:text-[0.74rem] text-(--muted) font-mono">
                Order #{order.orderNumber}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[9px] border-none bg-[color-mix(in_srgb,var(--text)_7%,transparent)] text-(--muted) shadow-[inset_0_1px_0_color-mix(in_srgb,var(--surface)_80%,transparent),0_1px_2px_color-mix(in_srgb,var(--text)_8%,transparent)] transition-all hover:bg-[color-mix(in_srgb,var(--text)_13%,transparent)] hover:text-(--text) active:scale-95 cursor-pointer"
            aria-label="Close refund dialog"
          >
            <X size={16} weight="bold" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto px-4 py-3 sm:px-6 sm:py-4 space-y-4">
            {errorMessage && (
              <div
                role="alert"
                className="flex items-center gap-2.5 rounded-[12px] border-none bg-rose-500/12 p-3 sm:p-3.5 text-[0.76rem] font-semibold leading-snug text-rose-400 shadow-[var(--card-compact-shadow,0_2px_6px_color-mix(in_srgb,black_15%,transparent))]"
              >
                <WarningCircle
                  size={18}
                  weight="fill"
                  className="shrink-0 text-rose-500"
                />
                <span>{errorMessage}</span>
              </div>
            )}

            {/* Manual transfer: the app moves no money */}
            {paidByManualTransfer && (
              <div
                className={`${RAISED_CARD_CLASS} p-3 sm:p-3.5 text-[0.76rem] leading-snug text-(--text-secondary)`}
              >
                <span className="block font-semibold text-(--text)">
                  This order was paid by manual transfer.
                </span>
                <span className="block mt-1">{OUTSIDE_REFUND_EXPLANATION}</span>
              </div>
            )}

            {/* Which part of the order (only when it has an add-on) */}
            {targets.length > 1 && (
              <fieldset className="m-0 min-w-0 border-none p-0">
                <legend className="mb-2 block p-0 text-[0.78rem] font-semibold text-(--text-secondary)">
                  Refund
                </legend>
                <div className="space-y-2">
                  {targets.map((t) => (
                    <label
                      key={t.key}
                      className={`flex cursor-pointer items-center justify-between gap-3 rounded-[12px] p-3 text-[0.82rem] transition-all ${
                        t.key === target.key
                          ? "bg-[color-mix(in_srgb,var(--accent)_14%,var(--surface))] shadow-[inset_0_0_0_1.5px_var(--accent)]"
                          : RAISED_CARD_CLASS
                      }`}
                    >
                      <span className="flex items-center gap-2.5 font-semibold text-(--text)">
                        <input
                          type="radio"
                          name="refund-target"
                          value={t.key}
                          checked={t.key === target.key}
                          onChange={() => setTargetKey(t.key)}
                          className="accent-(--accent)"
                        />
                        {t.label}
                      </span>
                      <span className="tabular-nums text-(--muted)">
                        {formatCurrency(t.refundable, order.currency)}
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
            )}

            {/* Refund Type Selection */}
            <div>
              <label className="block text-[0.78rem] font-semibold text-(--text-secondary) mb-2">
                Refund Type
              </label>
              <div
                className={`grid gap-2.5 ${partialAllowed ? "grid-cols-2" : "grid-cols-1"}`}
              >
                <button
                  type="button"
                  onClick={() => setRefundType("full")}
                  className={`rounded-[14px] p-3 sm:p-3.5 text-left transition-all cursor-pointer ${
                    effectiveRefundType === "full"
                      ? "bg-[color-mix(in_srgb,var(--accent)_14%,var(--surface))] shadow-[inset_0_0_0_1.5px_var(--accent),var(--card-shadow,0_4px_12px_rgba(0,0,0,0.2))] text-(--text)"
                      : `${RAISED_CARD_CLASS} hover:bg-[color-mix(in_srgb,var(--text)_6%,var(--surface))] text-(--text)`
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[0.82rem] font-bold text-(--text)">
                      Full Refund
                    </span>
                    {effectiveRefundType === "full" && (
                      <span className="flex h-4 w-4 items-center justify-center rounded-full bg-(--accent) text-(--on-accent,#ffffff)">
                        <Check size={10} weight="bold" />
                      </span>
                    )}
                  </div>
                  <span className="block text-[0.74rem] text-(--muted) mt-1 tabular-nums font-medium">
                    {formatCurrency(target.refundable, order.currency)}
                  </span>
                </button>

                {partialAllowed && (
                  <button
                    type="button"
                    onClick={() => setRefundType("partial")}
                    className={`rounded-[14px] p-3 sm:p-3.5 text-left transition-all cursor-pointer ${
                      effectiveRefundType === "partial"
                        ? "bg-[color-mix(in_srgb,var(--accent)_14%,var(--surface))] shadow-[inset_0_0_0_1.5px_var(--accent),var(--card-shadow,0_4px_12px_rgba(0,0,0,0.2))] text-(--text)"
                        : `${RAISED_CARD_CLASS} hover:bg-[color-mix(in_srgb,var(--text)_6%,var(--surface))] text-(--text)`
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[0.82rem] font-bold text-(--text)">
                        Partial Refund
                      </span>
                      {effectiveRefundType === "partial" && (
                        <span className="flex h-4 w-4 items-center justify-center rounded-full bg-(--accent) text-(--on-accent,#ffffff)">
                          <Check size={10} weight="bold" />
                        </span>
                      )}
                    </div>
                    <span className="block text-[0.74rem] text-(--muted) mt-1 font-medium">
                      Custom amount
                    </span>
                  </button>
                )}
              </div>
            </div>

            {/* Custom Amount Field (if partial) */}
            {effectiveRefundType === "partial" && (
              <div className="animate-in fade-in duration-150">
                <label
                  htmlFor="refund-amount"
                  className="block text-[0.78rem] font-semibold text-(--text-secondary) mb-1.5"
                >
                  Refund Amount ({currencySymbol})
                </label>
                <div className="relative">
                  <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[0.84rem] font-semibold text-(--muted)">
                    {currencySymbol}
                  </span>
                  <input
                    id="refund-amount"
                    type="number"
                    min="1"
                    max={totalPaid}
                    step="1"
                    placeholder={`Max ${formatCurrency(target.refundable, order.currency)}`}
                    value={partialAmountInr}
                    onChange={(e) => setPartialAmountInr(e.target.value)}
                    className={`w-full rounded-[12px] border-none bg-[color-mix(in_srgb,var(--canvas)_75%,var(--surface))] ${
                      // Room for a symbol longer than one character (A$, CHF).
                      currencySymbol.length > 1 ? "pl-14" : "pl-8"
                    } pr-3.5 py-2.5 text-[0.82rem] sm:text-[0.85rem] text-(--text) outline-none placeholder:text-(--muted) shadow-[inset_0_2px_4px_color-mix(in_srgb,black_20%,transparent),inset_0_0_0_1px_color-mix(in_srgb,var(--text)_10%,transparent)] focus:shadow-[inset_0_0_0_1.5px_var(--accent),0_0_0_3px_color-mix(in_srgb,var(--accent)_20%,transparent)] transition-all`}
                    required
                  />
                </div>
              </div>
            )}

            {/* Transfer Reference Field (manual transfer only) */}
            {paidByManualTransfer && (
              <div>
                <label
                  htmlFor="refund-reference"
                  className="block text-[0.78rem] font-semibold text-(--text-secondary) mb-1.5"
                >
                  {OUTSIDE_REFUND_REFERENCE_LABEL}
                </label>
                <input
                  id="refund-reference"
                  type="text"
                  maxLength={OUTSIDE_REFUND_REFERENCE_MAX_LENGTH}
                  placeholder="e.g. UTR of the transfer you sent to the student"
                  value={transferReference}
                  onChange={(e) => setTransferReference(e.target.value)}
                  className="w-full rounded-[12px] border-none bg-[color-mix(in_srgb,var(--canvas)_75%,var(--surface))] px-3.5 py-2.5 text-[0.82rem] sm:text-[0.85rem] text-(--text) outline-none placeholder:text-(--muted) shadow-[inset_0_2px_4px_color-mix(in_srgb,black_20%,transparent),inset_0_0_0_1px_color-mix(in_srgb,var(--text)_10%,transparent)] focus:shadow-[inset_0_0_0_1.5px_var(--accent),0_0_0_3px_color-mix(in_srgb,var(--accent)_20%,transparent)] transition-all"
                  required
                />
              </div>
            )}

            {/* Reason Field */}
            <div>
              <label
                htmlFor="refund-reason"
                className="block text-[0.78rem] font-semibold text-(--text-secondary) mb-1.5"
              >
                Reason (Optional)
              </label>
              <textarea
                id="refund-reason"
                rows={2}
                placeholder="e.g. Student requested cancellation within guarantee window"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className="w-full rounded-[12px] border-none bg-[color-mix(in_srgb,var(--canvas)_75%,var(--surface))] p-3 text-[0.82rem] sm:text-[0.85rem] text-(--text) outline-none placeholder:text-(--muted) shadow-[inset_0_2px_4px_color-mix(in_srgb,black_20%,transparent),inset_0_0_0_1px_color-mix(in_srgb,var(--text)_10%,transparent)] focus:shadow-[inset_0_0_0_1.5px_var(--accent),0_0_0_3px_color-mix(in_srgb,var(--accent)_20%,transparent)] transition-all resize-none"
              />
            </div>

            {/* Preserve Access Checkbox */}
            <label className="flex items-center gap-2.5 cursor-pointer select-none text-[0.78rem] sm:text-[0.82rem] text-(--text-secondary) hover:text-(--text) transition-colors">
              <input
                type="checkbox"
                checked={preserveAccess}
                onChange={(e) => setPreserveAccess(e.target.checked)}
                className="h-4 w-4 rounded-[5px] border-none bg-[color-mix(in_srgb,var(--text)_15%,var(--surface))] text-(--accent) accent-(--accent) focus:ring-0 cursor-pointer"
              />
              <span>Preserve student course access after refund</span>
            </label>
          </div>

          {/* Footer Action Bar */}
          <div className="flex items-center justify-end gap-3 px-4 py-3 sm:px-6 sm:py-4 bg-[color-mix(in_srgb,var(--canvas)_30%,var(--surface))] border-t border-[color-mix(in_srgb,var(--text)_6%,transparent)] shrink-0">
            <button
              type="button"
              onClick={onClose}
              disabled={refundMutation.isPending}
              className={SECONDARY_ACTION_CLASS}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={refundMutation.isPending}
              className="inline-flex h-9.5 items-center justify-center gap-1.5 rounded-[10px] border-none bg-rose-600 px-5 text-[0.82rem] font-bold text-white shadow-[inset_0_1px_0_color-mix(in_srgb,white_25%,transparent),0_2px_6px_rgba(225,29,72,0.35)] transition-all duration-150 hover:bg-rose-500 active:scale-[0.98] cursor-pointer disabled:cursor-not-allowed disabled:opacity-60 whitespace-nowrap"
            >
              {refundMutation.isPending && (
                <CircleNotch size={14} className="animate-spin" />
              )}
              <span>
                {paidByManualTransfer ? "Record Refund" : "Confirm Refund"}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );

  return typeof document !== "undefined"
    ? createPortal(content, document.body)
    : null;
});
