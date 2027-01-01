import { orderPaymentMethodSchema } from "@veolms/contracts";
import type {
  AdminOrder,
  LearnerOrder,
  OrderItemSummary,
  OrderPaymentMethod,
  OrderPaymentSummary,
} from "@veolms/contracts";
import type { OrderStatus } from "@veolms/database";

/**
 * The order columns every order response is built from. Structural rather
 * than tied to a Kysely row type, so each caller can select just these.
 *
 * Order rows, and the payments and refunds shown alongside them, are all
 * stored in minor units (49900 paise = ₹499), and an order response exposes
 * that one unit.
 */
interface OrderRowLike {
  id: string;
  order_number: string;
  invoice_number: string | null;
  // OrderStatus is the same literal union on both the DB (@veolms/database)
  // and contract (@veolms/contracts) side, so it is assigned without a cast.
  // If the two ever drift this stops typechecking instead of silently
  // passing a value the contract doesn't allow.
  status: OrderStatus;
  currency: string;
  country?: string | null;
  subtotal_amount: number;
  tax_amount: number;
  total_amount: number;
  created_at: Date;
}

interface AdminOrderRowLike extends OrderRowLike {
  discount_amount: number;
  after_commission_amount: number | null;
  settlement_amount: number | null;
  settlement_currency: string | null;
  settlement_estimated: boolean;
  paid_at: Date | null;
}

interface OrderItemRowLike {
  title_snapshot: string;
  course_id: string | null;
  course_title?: string | null;
  opens_course_id?: string | null;
  opens_course_title?: string | null;
  open_sections?: number | null;
  total_sections?: number | null;
  /** Postgres answers `exists` with a boolean; Kysely types it 0 | 1 too. */
  completes_part?: boolean | 0 | 1 | null;
}

/**
 * How an item is named to people when not by its stored title: part of a
 * course (a partial access) by the course it opens and how much of it, and
 * that course bought whole afterwards by the course, as an upgrade. The
 * stored title stays as the record of the sale.
 */
export function toOrderItemDisplay(
  row: OrderItemRowLike,
): OrderItemSummary["display"] {
  if (row.opens_course_title && row.open_sections != null) {
    return {
      kind: "partial_access",
      courseTitle: row.opens_course_title,
      openSections: row.open_sections,
      totalSections: Math.max(row.open_sections, row.total_sections ?? 0),
    };
  }
  if (!row.opens_course_id && row.completes_part && row.course_title) {
    return { kind: "upgrade", courseTitle: row.course_title };
  }
  return undefined;
}

/**
 * The name an invoice gives an item: the course, with what of it was sold
 * when that was part of it or the rest of it.
 */
export function orderItemInvoiceTitle(row: OrderItemRowLike): string {
  const display = toOrderItemDisplay(row);
  if (display?.kind === "partial_access") {
    return `${display.courseTitle} — Partial access (${display.openSections} of ${display.totalSections} sections)`;
  }
  if (display?.kind === "upgrade") {
    return `${display.courseTitle} — Upgrade to full access`;
  }
  return row.title_snapshot;
}

/** The payment that represents an order — see `listPaymentsForOrders`. */
interface OrderPaymentRowLike {
  gateway_provider: string;
  gateway_payment_id: string | null;
  payment_method: unknown;
  error_description?: string | null;
}

/** Statuses of an order whose payment did not go through. */
const UNPAID_OUTCOMES: ReadonlySet<OrderStatus> = new Set([
  "payment_failed",
  "cancelled",
  "expired",
]);

function toOrderItemSummary(row: OrderItemRowLike): OrderItemSummary {
  const display = toOrderItemDisplay(row);
  return {
    titleSnapshot: row.title_snapshot,
    courseId: row.course_id,
    ...(row.opens_course_id ? { opensCourseId: row.opens_course_id } : {}),
    ...(display ? { display } : {}),
  };
}

/**
 * Projects the untyped `payments.payment_method` jsonb onto the fields the
 * application knows. Anything else stored in the column is dropped, and a
 * value that isn't a recognisable payment method becomes `null` rather than
 * leaking through or failing the response.
 */
export function toOrderPaymentMethod(raw: unknown): OrderPaymentMethod | null {
  const parsed = orderPaymentMethodSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export function toOrderPaymentSummary(
  payment?: Pick<OrderPaymentRowLike, "gateway_provider" | "payment_method">,
): OrderPaymentSummary | null {
  if (!payment) return null;
  const method = toOrderPaymentMethod(payment.payment_method);
  if (!method) return null;

  return {
    provider: payment.gateway_provider,
    method: method.method,
    detail: method.wallet ?? method.bank ?? method.cardNetwork ?? null,
  };
}

/** An order as its buyer sees it (purchase history). */
export function toLearnerOrder(
  row: OrderRowLike,
  items: OrderItemRowLike[],
  payment?: OrderPaymentRowLike,
  refundedAmount = 0,
): LearnerOrder {
  return {
    id: row.id,
    orderNumber: row.order_number,
    invoiceNumber: row.invoice_number,
    status: row.status,
    currency: row.currency,
    subtotalAmount: row.subtotal_amount,
    taxAmount: row.tax_amount,
    totalAmount: row.total_amount,
    paymentSummary: toOrderPaymentSummary(payment),
    items: items.map(toOrderItemSummary),
    createdAt: row.created_at,
    refundedAmount,
  };
}

/**
 * An order as the academy's orders screen sees it. Shared by the single-order
 * and list paths so both present a row identically.
 */
export function toAdminOrder(
  row: AdminOrderRowLike,
  items: OrderItemRowLike[],
  related: {
    user?: { display_name: string; username: string; email: string | null };
    avatarUrl: string | null;
    couponCode?: string;
    payment?: OrderPaymentRowLike;
    /** A refund of the order is waiting on the payment provider. */
    refundWaiting?: boolean;
    refundedAmount?: number;
  },
): AdminOrder {
  const { user, avatarUrl, couponCode, payment } = related;
  const paymentMethod = payment
    ? toOrderPaymentMethod(payment.payment_method)
    : null;

  return {
    id: row.id,
    orderNumber: row.order_number,
    invoiceNumber: row.invoice_number,
    status: row.status,
    currency: row.currency,
    country: row.country ?? null,
    subtotalAmount: row.subtotal_amount,
    discountAmount: row.discount_amount,
    taxAmount: row.tax_amount,
    totalAmount: row.total_amount,
    refundedAmount: related.refundedAmount ?? 0,
    // Already stored in minor units.
    afterCommissionAmount: row.after_commission_amount ?? null,
    settlement:
      row.settlement_amount !== null && row.settlement_currency
        ? {
            amount: row.settlement_amount,
            currency: row.settlement_currency,
            estimated: row.settlement_estimated,
          }
        : null,
    items: items.map(toOrderItemSummary),
    paidAt: row.paid_at,
    createdAt: row.created_at,
    admin: {
      student: {
        name: user?.display_name || user?.username || "Student",
        displayName: user?.display_name ?? "",
        email: user?.email ?? null,
        username: user?.username || "student",
        avatarUrl,
      },
      coupon: couponCode ? { code: couponCode } : null,
      payment: payment
        ? {
            gatewayProvider: payment.gateway_provider,
            gatewayPaymentId: payment.gateway_payment_id,
            paymentMethod: paymentMethod
              ? { method: paymentMethod.method, vpa: paymentMethod.vpa ?? null }
              : null,
            // Only for an order that was not paid: a paid order's payment
            // may carry an old error from a retried attempt.
            failureReason: UNPAID_OUTCOMES.has(row.status)
              ? payment.error_description?.trim() || null
              : null,
          }
        : null,
      refundWaiting: related.refundWaiting ?? false,
    },
  };
}
