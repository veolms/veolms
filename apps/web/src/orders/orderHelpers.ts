import type { OrderEmi } from "@veolms/contracts";
import type { OrderItemSummary, OrderStatus } from "@veolms/contracts";
import { formatMoney } from "@veolms/contracts/commerce/money";

import { elevatedCardClasses } from "../components/ElevatedCard";
export const surfaceClass = `${elevatedCardClasses} text-(--text)`;

/**
 * How a purchased item is named on screen: part of a course (a partial
 * access) and the rest of it bought later are named by the course, with a
 * note saying which; anything else by its stored title.
 */
export function orderItemLabel(item: OrderItemSummary): {
  title: string;
  note: string | null;
} {
  const display = item.display;
  if (display?.kind === "partial_access") {
    return {
      title: display.courseTitle,
      note: `Partial access · ${display.openSections} of ${display.totalSections} sections`,
    };
  }
  if (display?.kind === "upgrade") {
    return { title: display.courseTitle, note: "Upgrade to full access" };
  }
  return { title: item.titleSnapshot, note: null };
}

/** "EMI 2 of 3", or "EMI 2–3 of 3" when the rest was paid at once. */
export const emiLabel = ({ from, to, of }: OrderEmi) =>
  `EMI ${from === to ? from : `${from}–${to}`} of ${of}`;

export const insetClass = elevatedCardClasses;

export const inputClass =
  "h-9 sm:h-10 rounded-[10px] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] bg-[color-mix(in_srgb,var(--canvas)_75%,var(--surface))] px-2.5 sm:px-3.5 text-xs sm:text-sm text-(--text) outline-none transition-all placeholder:text-(--muted) focus:border-(--accent) focus:ring-2 focus:ring-(--accent)/20";

/**
 * Formats an order, payment or refund amount for display. Every amount on an
 * order response is in minor units (paise); the shared formatter does the
 * conversion (e.g. 49900 → ₹499, 9950 → ₹99.50).
 */
export function formatCurrency(
  amountInSmallestUnit: number,
  currency: string = "INR",
): string {
  return formatMoney(amountInSmallestUnit, { currency });
}

/**
 * The symbol formatCurrency shows for a currency (₹ for INR, $ for USD), for
 * labelling a field where an amount in that currency is typed.
 */
export function getCurrencySymbol(currency: string = "INR"): string {
  const code = currency.toUpperCase();
  return (
    new Intl.NumberFormat(code === "INR" ? "en-IN" : "en-US", {
      style: "currency",
      currency: code,
    })
      .formatToParts(0)
      .find((part) => part.type === "currency")?.value ?? code
  );
}

/**
 * Formats raw number with thousand separators (e.g. 512, 1,234).
 */
export function formatNumber(value: number): string {
  return new Intl.NumberFormat("en-IN").format(value);
}

const dateFormatter = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
});

const timeFormatter = new Intl.DateTimeFormat("en-US", {
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

/**
 * Returns formatted date and time for table display.
 */
export function formatOrderDate(dateValue: string | Date | null | undefined): {
  dateStr: string;
  timeStr: string;
} {
  if (!dateValue) return { dateStr: "—", timeStr: "" };
  const d = typeof dateValue === "string" ? new Date(dateValue) : dateValue;
  if (Number.isNaN(d.getTime())) return { dateStr: "—", timeStr: "" };

  return {
    dateStr: dateFormatter.format(d),
    timeStr: timeFormatter.format(d),
  };
}

/**
 * Formats detailed placement timestamp (e.g. Placed on Jun 4, 2025 at 10:24 AM).
 */
export function formatFullPlacedDate(
  dateValue: string | Date | null | undefined,
): string {
  if (!dateValue) return "—";
  const d = typeof dateValue === "string" ? new Date(dateValue) : dateValue;
  if (Number.isNaN(d.getTime())) return "—";

  return `Placed on ${dateFormatter.format(d)} at ${timeFormatter.format(d)}`;
}

export interface StatusStyle {
  label: string;
  dotColor: string;
  pillClass: string;
}

export function getOrderStatusStyle(status: OrderStatus | string): StatusStyle {
  switch (status) {
    case "paid":
      return {
        label: "Completed",
        dotColor: "bg-emerald-400",
        pillClass:
          "border-emerald-500/30 bg-emerald-500/10 text-emerald-400 shadow-[0_0_12px_rgba(52,211,153,0.15)]",
      };
    case "payment_processing":
      return {
        label: "In Progress",
        dotColor: "bg-sky-400",
        pillClass:
          "border-sky-500/30 bg-sky-500/10 text-sky-400 shadow-[0_0_12px_rgba(56,189,248,0.15)]",
      };
    case "pending":
      return {
        label: "Processing",
        dotColor: "bg-amber-400",
        pillClass:
          "border-amber-500/30 bg-amber-500/10 text-amber-400 shadow-[0_0_12px_rgba(251,191,36,0.15)]",
      };
    case "refunded":
    case "partially_refunded":
      return {
        label: "Refunded",
        dotColor: "bg-rose-400",
        pillClass:
          "border-rose-500/30 bg-rose-500/10 text-rose-400 shadow-[0_0_12px_rgba(244,63,94,0.15)]",
      };
    case "payment_failed":
    case "cancelled":
      return {
        label: "Failed",
        dotColor: "bg-rose-400",
        pillClass: "border-rose-500/30 bg-rose-500/10 text-rose-400",
      };
    case "expired":
      return {
        label: "Expired",
        dotColor: "bg-zinc-400",
        pillClass: "border-zinc-500/30 bg-zinc-500/10 text-zinc-400",
      };
    default:
      return {
        label: String(status),
        dotColor: "bg-zinc-400",
        pillClass: "border-zinc-500/30 bg-zinc-500/10 text-zinc-400",
      };
  }
}

export interface StatusTone {
  label: string;
  /** Background of the status dot. */
  dot: string;
  /** Border, fill and text of the status pill. */
  pill: string;
}

const TONES = {
  success: {
    dot: "bg-emerald-500",
    pill: "border-emerald-500/30 bg-emerald-500/12 text-emerald-600 dark:text-emerald-400",
  },
  warning: {
    dot: "bg-amber-500",
    pill: "border-amber-500/30 bg-amber-500/12 text-amber-700 dark:text-amber-400",
  },
  danger: {
    dot: "bg-rose-500",
    pill: "border-rose-500/30 bg-rose-500/12 text-rose-600 dark:text-rose-400",
  },
  info: {
    dot: "bg-sky-500",
    pill: "border-sky-500/30 bg-sky-500/12 text-sky-700 dark:text-sky-400",
  },
  neutral: {
    dot: "bg-zinc-400",
    pill: "border-zinc-500/30 bg-zinc-500/12 text-(--muted)",
  },
} as const;

/**
 * How the academy Orders screen names and colours an order's status. A
 * partially refunded order says so (it is neither a plain success nor a
 * refund).
 */
export function getStatusTone(status: OrderStatus | string): StatusTone {
  switch (status) {
    case "paid":
      return { label: "Success", ...TONES.success };
    case "partially_refunded":
      return { label: "Partially refunded", ...TONES.warning };
    case "refunded":
      return { label: "Refunded", ...TONES.neutral };
    case "payment_failed":
    case "cancelled":
      return { label: "Failed", ...TONES.danger };
    case "expired":
      return { label: "Expired", ...TONES.neutral };
    case "payment_processing":
      return { label: "Processing", ...TONES.info };
    case "pending":
      return { label: "Pending", ...TONES.info };
    default:
      return { label: String(status), ...TONES.neutral };
  }
}

/** "UPI", "Card", "Netbanking", "Free" for a payment method. */
export function formatMethodName(method: string | null | undefined): string {
  if (!method) return "—";
  const lower = method.toLowerCase();
  if (lower === "upi" || lower === "emi") return lower.toUpperCase();
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

export interface BrandBadge {
  label: string;
  bgColor: string;
  textColor: string;
  borderColor?: string;
}

/**
 * Returns distinct visual technology badge properties based on course title or slug.
 */
export function getCourseBrandBadge(title: string = ""): BrandBadge {
  const lower = title.toLowerCase();

  if (lower.includes("typescript")) {
    return { label: "TS", bgColor: "#2563eb", textColor: "#ffffff" };
  }
  if (lower.includes("javascript")) {
    return { label: "JS", bgColor: "#eab308", textColor: "#000000" };
  }
  if (lower.includes("node") || lower.includes("backend")) {
    return {
      label: "node",
      bgColor: "#0d1b1e",
      textColor: "#4ade80",
      borderColor: "rgba(74, 222, 128, 0.2)",
    };
  }
  if (lower.includes("next")) {
    return {
      label: "N",
      bgColor: "#000000",
      textColor: "#ffffff",
      borderColor: "rgba(255, 255, 255, 0.25)",
    };
  }
  if (lower.includes("react")) {
    return { label: "⚛", bgColor: "#087ea4", textColor: "#ffffff" };
  }
  if (lower.includes("python")) {
    return {
      label: "🐍",
      bgColor: "#1e293b",
      textColor: "#ffd43b",
      borderColor: "rgba(255, 212, 59, 0.3)",
    };
  }
  if (lower.includes("data analysis") || lower.includes("analytics")) {
    return { label: "📊", bgColor: "#d97706", textColor: "#ffffff" };
  }
  if (
    lower.includes("ui") ||
    lower.includes("ux") ||
    lower.includes("design") ||
    lower.includes("figma")
  ) {
    return {
      label: "❖",
      bgColor: "#1e1e1e",
      textColor: "#f24e1e",
      borderColor: "rgba(242, 78, 30, 0.3)",
    };
  }
  if (
    lower.includes("sql") ||
    lower.includes("postgres") ||
    lower.includes("database")
  ) {
    return { label: "PG", bgColor: "#0284c7", textColor: "#ffffff" };
  }

  // Fallback: 2-letter uppercase initials
  const initials = title
    .split(/\s+/)
    .map((w) => w[0])
    .filter(Boolean)
    .slice(0, 2)
    .join("")
    .toUpperCase();

  return {
    label: initials || "CO",
    // Darker, and the dark letters most themes put on it get hard to read.
    bgColor: "color-mix(in srgb, var(--accent) 93%, black)",
    textColor: "var(--on-accent, #ffffff)",
  };
}

export function getStudentInitials(
  name?: string | null,
  username?: string | null,
): string {
  const source = name || username || "S";
  return source
    .split(/\s+/)
    .map((part) => part[0])
    .filter(Boolean)
    .slice(0, 2)
    .join("")
    .toUpperCase();
}

/** The orders whose payment went through: the only ones with money taken. */
const PAID_ORDER_STATUSES: ReadonlySet<string> = new Set([
  "paid",
  "partially_refunded",
  "refunded",
]);
/** What can still be given back: a paid order not refunded in full. */
const REFUNDABLE_ORDER_STATUSES: ReadonlySet<string> = new Set([
  "paid",
  "partially_refunded",
]);

/**
 * Whether an order can be refunded. A failed, processing, cancelled or
 * expired order took no payment, and a free one took nothing. One whose
 * refund is still waiting on the payment provider is not offered again
 * until that refund completes or fails.
 */
export function isOrderRefundable(order: {
  status: OrderStatus | string;
  totalAmount: number;
  admin?: { refundWaiting?: boolean } | null;
}): boolean {
  return (
    REFUNDABLE_ORDER_STATUSES.has(order.status) &&
    order.totalAmount > 0 &&
    !order.admin?.refundWaiting
  );
}

/**
 * Whether an order has an invoice to download: one is available for every
 * paid, non-free order — even when an invoice number has not been pre-assigned
 * yet (the download endpoint assigns the next invoice number on demand).
 */
export function hasOrderInvoice(order: {
  status: OrderStatus | string;
  invoiceNumber?: string | null;
  subtotalAmount?: number;
}): boolean {
  if (!PAID_ORDER_STATUSES.has(order.status)) return false;
  if (order.subtotalAmount !== undefined && order.subtotalAmount <= 0) {
    return Boolean(order.invoiceNumber);
  }
  return true;
}
