import { useEffect, useState, type ReactNode } from "react";
import type { Invoice, StudentCourseDetail } from "@veolms/contracts";

import { formatCurrency } from "../orders/orderHelpers";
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
  studentName,
  anchor,
  onClose,
}: {
  orderId: string;
  course: StudentCourseDetail;
  studentName: string;
  anchor: Element | null;
  onClose: () => void;
}) {
  const [invoice, setInvoice] = useState<Invoice | null>(null);
  const [failed, setFailed] = useState(false);
  // Asking for it also gives the order its number, the first time.
  useEffect(() => {
    let left = false;
    ordersService.getInvoice(orderId, "admin").then(
      (found) => !left && setInvoice(found),
      () => !left && setFailed(true),
    );
    return () => {
      left = true;
    };
  }, [orderId]);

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
        {failed ? (
          <p role="alert" className="m-0 py-2">
            The invoice could not be opened. Please try again.
          </p>
        ) : !invoice ? (
          <p className="m-0 py-2 text-(--muted)">Loading the invoice…</p>
        ) : (
          <dl className="m-0">
            {row("Billed to", studentName)}
            {row("Course", course.courseTitle)}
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
