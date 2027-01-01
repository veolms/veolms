import { getOrderStatusStyle } from "../orders/orderHelpers";
import type { OrderHistoryItem } from "./orderHistoryData";

export function OrderStatusBadge({ order }: { order: OrderHistoryItem }) {
  const statusStyle = getOrderStatusStyle(order.status);
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${statusStyle.pillClass}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${statusStyle.dotColor}`} />
      <span>{order.statusLabel || statusStyle.label}</span>
    </span>
  );
}
