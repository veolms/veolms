import { useMemo, useState } from "react";
import type { AdminOrder } from "@veolms/contracts";
import {
  minorUnitsPerMajor,
  toMajorUnits,
} from "@veolms/contracts/commerce/money";
import { getApiError } from "../lib/api-error";
import { useRefundOrder } from "../services/orders";
import { formatCurrency, getCurrencySymbol } from "./orderHelpers";
import {
  isPaidByManualTransfer,
  toOutsideRefundInput,
} from "./orderRefundHelpers";

/**
 * A typed amount in major units, or NaN: digits, with no more decimals than
 * the currency has. `parseFloat` read "1,000" as 1.
 */
function typedAmount(text: string, currency: string) {
  const decimals = Math.round(Math.log10(minorUnitsPerMajor(currency)));
  const shape = decimals ? `^\\d+(\\.\\d{1,${decimals}})?$` : "^\\d+$";
  return new RegExp(shape, "u").test(text.trim()) ? Number(text) : Number.NaN;
}

/**
 * Paying money back for one order: what is typed, what it may be, and the one
 * call that does it. The Orders window and the box on a student's course both
 * use it. Mount it afresh per opening, so nothing carries over.
 */
export function useRefundForm(
  order: AdminOrder | null,
  onDone: () => void,
  setNotice?: (message: string) => void,
) {
  const refundMutation = useRefundOrder();

  const [refundType, setRefundType] = useState<"full" | "partial">("full");
  const [partialAmountInr, setPartialAmountInr] = useState<string>("");
  const [reason, setReason] = useState<string>("");
  const [transferReference, setTransferReference] = useState<string>("");
  const [preserveAccess, setPreserveAccess] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // One key per opened dialog. If a submit fails with an unknown outcome
  // (timeout, dropped connection) and the admin clicks again, the retry
  // carries the same key, so the server resumes the first refund instead of
  // issuing a second one. Reopening the dialog starts a new refund.
  const openOrderId = order?.id;
  // So does one after a refusal: the old key would only bring the refusal again.
  const [refusals, setRefusals] = useState(0);
  const idempotencyKey = useMemo(
    () => (openOrderId && refusals >= 0 ? crypto.randomUUID() : undefined),
    [openOrderId, refusals],
  );

  // Nothing is shown without an order, so these are never read without one.
  const totalAmount = order?.totalAmount ?? 0;
  const currency = order?.currency ?? "INR";
  // Amounts are minor units; the input is typed in major units.
  const refundedAmount = order?.refundedAmount ?? 0;
  const remainingAmount = Math.max(totalAmount - refundedAmount, 0);
  const remaining = toMajorUnits(remainingAmount, currency);
  const smallestAmount = 1 / minorUnitsPerMajor(currency);
  // A smaller refund never takes the course away; one that returns all that
  // is left does, like a full refund.
  const partialAmount = typedAmount(partialAmountInr, currency);
  const keepsAccess = refundType === "partial" && !(partialAmount >= remaining);
  // The field was labelled ₹ whatever currency the order was paid in.
  const currencySymbol = getCurrencySymbol(currency);
  // An order paid by manual transfer has no gateway payment to refund: staff
  // send the money back themselves and this dialog only records it.
  const paidByManualTransfer = Boolean(order && isPaidByManualTransfer(order));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!order) return;
    setErrorMessage(null);

    let amountPaise: number | undefined;
    if (refundType === "partial") {
      if (!(partialAmount > 0)) {
        setErrorMessage(
          "Enter the amount in digits only, with no commas, such as 1000.",
        );
        return;
      }
      if (partialAmount > remaining) {
        setErrorMessage(
          `Partial refund cannot exceed what is left to refund (${formatCurrency(remainingAmount, order.currency)}).`,
        );
        return;
      }
      amountPaise = Math.round(
        partialAmount * minorUnitsPerMajor(order.currency),
      );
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
      const refund = await refundMutation.mutateAsync({
        orderId: order.id,
        payload: {
          amount: amountPaise,
          reason: reason.trim() || undefined,
          // What the box shows: another refund meanwhile can make this the last.
          preserveAccess: keepsAccess || preserveAccess,
          idempotencyKey,
          outsideRefund: outside.outsideRefund,
        },
      });

      if (refund.status === "failed") {
        setRefusals((count) => count + 1);
        setErrorMessage("The payment provider refused this refund.");
        return;
      }
      setNotice?.(
        paidByManualTransfer
          ? `Refund recorded successfully for order ${order.orderNumber}.`
          : refund.status === "pending"
            ? `Refund started for order ${order.orderNumber}. The payment provider still has to finish it.`
            : `Refund processed successfully for order ${order.orderNumber}.`,
      );
      onDone();
    } catch (err) {
      setErrorMessage(
        getApiError(err).message ||
          (paidByManualTransfer
            ? "Failed to record refund."
            : "Failed to process refund."),
      );
    }
  };

  return {
    refundType,
    setRefundType,
    partialAmountInr,
    setPartialAmountInr,
    partialAmount,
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
    smallestAmount,
    keepsAccess,
    currencySymbol,
    paidByManualTransfer,
    isPending: refundMutation.isPending,
  };
}
