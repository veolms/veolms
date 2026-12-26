import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { DownloadSimpleIcon as DownloadSimple } from "@phosphor-icons/react/DownloadSimple";
import { ReceiptIcon as Receipt } from "@phosphor-icons/react/Receipt";
import { XIcon as X } from "@phosphor-icons/react/X";
import { formatMoney } from "@veolms/contracts/commerce/money";
import type { OrderItem } from "./ordersData";
import { ModalOverlay } from "../components/layers/ModalOverlay";

export interface OrderReceiptModalProps {
  order: OrderItem | null;
  isOpen: boolean;
  onClose: () => void;
  onDownloadReceipt?: (order: OrderItem) => void;
}

export function OrderReceiptModal({
  order,
  isOpen,
  onClose,
  onDownloadReceipt,
}: OrderReceiptModalProps) {
  if (!isOpen || !order) return null;

  return (
    <ModalOverlay
      className="bg-black/70 backdrop-blur-xs animate-in fade-in duration-150"
      onClose={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="receipt-modal-title"
    >
      <div
        className="flex max-h-full w-full max-w-lg flex-col rounded-[20px] border border-(--border) bg-(--card-surface) p-6 shadow-2xl animate-in zoom-in-95 duration-150"
        style={{ boxShadow: "var(--card-floating-shadow,var(--card-shadow))" }}
      >
        {/* Header */}
        <div className="flex shrink-0 items-start justify-between gap-4 pb-4 border-b border-[color-mix(in_srgb,var(--text)_9%,transparent)]">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-(--accent-soft) text-(--accent-ink,var(--accent))">
              <Receipt size={22} weight="duotone" />
            </div>
            <div>
              <h2
                id="receipt-modal-title"
                className="text-lg font-bold text-(--text) tracking-tight"
              >
                Payment Receipt
              </h2>
              <p className="text-xs text-(--muted)">
                Invoice {order.invoiceNumber}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg p-1.5 text-(--muted) hover:bg-(--hover) hover:text-(--text) transition-colors cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        <div className="min-h-0 overflow-y-auto overscroll-contain">
          {/* Course Card Preview */}
          <div className="mt-4 flex items-center gap-3.5 rounded-[14px] bg-[color-mix(in_srgb,var(--surface-strong)_72%,var(--canvas))] p-3.5 shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--text)_8%,transparent)]">
            <div
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl font-bold text-sm shadow-sm"
              style={{
                backgroundColor: order.badgeColor,
                color: order.badgeTextColor || "#ffffff",
              }}
              aria-hidden="true"
            >
              {order.badgeText}
            </div>
            <div className="min-w-0 flex-1">
              <h3 className="truncate font-bold text-sm text-(--text)">
                {order.courseTitle}
              </h3>
              <p className="text-xs text-(--muted) mt-0.5">
                Order ID: {order.orderNumber}
              </p>
            </div>
          </div>

          {/* Transaction Details Grid */}
          <div className="mt-4 grid grid-cols-2 gap-3 text-xs">
            <div className="rounded-xl bg-(--card-surface-raised,var(--hover)) p-3">
              <span className="text-(--muted) block">Transaction Date</span>
              <strong className="text-(--text) font-semibold mt-1 block">
                {order.date}
              </strong>
            </div>
            <div className="rounded-xl bg-(--card-surface-raised,var(--hover)) p-3">
              <span className="text-(--muted) block">Payment Method</span>
              <strong className="text-(--text) font-semibold mt-1 block">
                {order.paymentMethod}
              </strong>
            </div>
            <div className="rounded-xl bg-(--card-surface-raised,var(--hover)) p-3 col-span-2 sm:col-span-1">
              <span className="text-(--muted) block">Transaction ID</span>
              <strong className="text-(--text) font-mono text-[11px] mt-1 block truncate">
                {order.transactionId}
              </strong>
            </div>
            <div className="rounded-xl bg-(--card-surface-raised,var(--hover)) p-3 col-span-2 sm:col-span-1">
              <span className="text-(--muted) block">Payment Status</span>
              <div className="flex items-center gap-1.5 mt-1">
                <CheckCircle
                  size={15}
                  weight="fill"
                  className="text-emerald-400"
                />
                <strong className="text-(--text) font-semibold">
                  {order.statusLabel}
                </strong>
              </div>
            </div>
          </div>

          {/* Price Breakdown */}
          <div className="mt-4 rounded-xl border border-(--border) p-4 text-xs">
            <div className="flex justify-between py-1 text-(--text-secondary)">
              <span>Course Subtotal</span>
              <span>
                {formatMoney(order.subtotal, {
                  currency: order.currency,
                  unit: "major",
                })}
              </span>
            </div>
            <div className="flex justify-between py-1 text-(--muted)">
              <span>Taxes</span>
              <span>
                {formatMoney(order.tax, {
                  currency: order.currency,
                  unit: "major",
                })}
              </span>
            </div>
            <div className="mt-2 pt-2 border-t border-[color-mix(in_srgb,var(--text)_9%,transparent)] flex justify-between text-sm font-bold text-(--text)">
              <span>Total Amount Paid</span>
              <span className="text-(--accent-ink,var(--accent))">
                {order.formattedPrice}
              </span>
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="mt-6 flex shrink-0 items-center justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl px-4 py-2.5 text-xs md:text-sm font-semibold text-(--muted) hover:bg-(--hover) hover:text-(--text) transition-colors cursor-pointer"
          >
            Close
          </button>
          <button
            type="button"
            onClick={() => onDownloadReceipt?.(order)}
            className="flex items-center gap-2 rounded-xl bg-(--accent) px-4 py-2.5 text-xs md:text-sm font-semibold text-(--on-accent,#ffffff) shadow-sm hover:opacity-90 transition-opacity cursor-pointer"
          >
            <DownloadSimple size={16} weight="bold" />
            <span>Download receipt</span>
          </button>
        </div>
      </div>
    </ModalOverlay>
  );
}
