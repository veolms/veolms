import type { ReactNode } from "react";
import type { StudentCourseDetail } from "@veolms/contracts";

import { formatCurrency } from "../orders/orderHelpers";
import { useOrderInvoice } from "../services/orders";
import { ordersService } from "../services/orders/orders.service";
import { fullDate } from "./studentDates";
import {
  boxFooterClasses,
  boxMainClasses,
  boxQuietClasses,
  StudentBox,
} from "./StudentBox";

/** Opens the invoice PDF of an order in a new tab, as Orders does. */
export function downloadInvoice(orderId: string) {
  window.open(
    ordersService.getInvoiceDownloadUrl(orderId, "admin"),
    "_blank",
    "noopener",
  );
}

export function StudentInvoiceBox({
  orderId,
  course,
  anchor,
  onClose,
}: {
  orderId: string;
  /** The course whose card asked: its refund date. */
  course: StudentCourseDetail;
  anchor: Element | null;
  onClose: () => void;
}) {
  // Asking for it also gives the order its number, the first time.
  const { data: invoice, isError } = useOrderInvoice(orderId, "admin");

  const row = (label: string, value: ReactNode, total = false) => (
    <div
      className={`flex justify-between gap-4 py-1.5 ${total ? "mt-1 border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] pt-3" : ""}`}
    >
      <dt className="shrink-0 text-(--muted)">{label}</dt>
      <dd className="m-0 min-w-0 text-right font-semibold break-words">
        {value}
      </dd>
    </div>
  );

  return (
    <StudentBox
      title={invoice ? `Invoice ${invoice.invoiceNumber}` : "Invoice"}
      anchor={anchor}
      onClose={onClose}
    >
      <div className="px-4 py-2 text-sm">
        {isError && !invoice ? (
          <p role="alert" className="m-0 py-2">
            The invoice could not be opened. Please try again.
          </p>
        ) : !invoice ? (
          <p className="m-0 py-2 text-(--muted)">Loading the invoice…</p>
        ) : (
          <dl className="m-0">
            {row("Billed to", invoice.buyer.name)}
            <div className="py-1.5">
              <dt className="sr-only">Lines</dt>
              <dd className="m-0 grid gap-1.5">
                {invoice.items.map((item, index) => (
                  <span key={index} className="flex justify-between gap-4">
                    <span className="min-w-0 break-words">
                      {item.title}
                      {item.quantity > 1 ? ` × ${item.quantity}` : ""}
                    </span>
                    <span className="shrink-0 font-semibold tabular-nums">
                      {formatCurrency(item.finalAmount, invoice.currency)}
                    </span>
                  </span>
                ))}
              </dd>
            </div>
            {row("Paid on", fullDate(invoice.paidAt ?? invoice.createdAt))}
            {course.refundedAt
              ? row("Refunded", fullDate(course.refundedAt))
              : null}
            {row(
              "Total",
              formatCurrency(invoice.totalAmount, invoice.currency),
              true,
            )}
          </dl>
        )}
      </div>
      <div className={boxFooterClasses}>
        <button type="button" className={boxQuietClasses} onClick={onClose}>
          Close
        </button>
        <button
          type="button"
          className={boxMainClasses}
          disabled={!invoice}
          onClick={() => {
            downloadInvoice(orderId);
            onClose();
          }}
        >
          Download
        </button>
      </div>
    </StudentBox>
  );
}
