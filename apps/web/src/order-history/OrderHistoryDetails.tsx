import { DownloadSimpleIcon as DownloadSimple } from "@phosphor-icons/react/DownloadSimple";
import { formatMoney } from "@veolms/contracts/commerce/money";
import { Button } from "../components/Button";
import { SidePanelHeader } from "../components/SidePanel";
import {
  formatOrderHistoryPayment,
  hasInvoice,
  type OrderHistoryItem,
} from "./orderHistoryData";
import { OrderStatusBadge } from "./OrderStatusBadge";

/** A purchase, in the side panel of the Purchase history page. */
export function OrderHistoryDetails({
  order,
  onDownloadReceipt,
}: {
  order: OrderHistoryItem;
  onDownloadReceipt: (order: OrderHistoryItem) => void;
}) {
  const money = (amount: number) =>
    formatMoney(amount, { currency: order.currency, unit: "major" });
  const facts: [string, string][] = [
    ["Date", `${order.date}, ${order.time}`],
    ["Paid with", formatOrderHistoryPayment(order.payment)],
    ["Order", order.orderNumber],
    ...(order.invoiceNumber
      ? [["Invoice", order.invoiceNumber] as [string, string]]
      : []),
    ...(order.transactionId
      ? [["Transaction", order.transactionId] as [string, string]]
      : []),
  ];
  const sums: [string, string][] = [
    ["Course price", money(order.subtotal)],
    ...(order.discount
      ? [["Discount", `−${money(order.discount)}`] as [string, string]]
      : []),
    ["Taxes", money(order.tax)],
  ];

  return (
    <>
      <SidePanelHeader title="Purchase" />
      <div className="min-h-0 flex-1 overflow-y-auto p-5">
        <OrderStatusBadge order={order} />
        <p className="m-0 mt-2 text-2xl font-bold text-(--text) tabular-nums">
          {order.formattedAmount}
        </p>
        {order.returnedNote ? (
          <p className="m-0 mt-1 text-sm text-(--text-secondary)">
            {order.returnedNote}
          </p>
        ) : null}
        <h3 className="m-0 mt-1 text-base font-semibold text-(--text)">
          {order.courseTitle}
        </h3>
        {order.purchaseNote ? (
          <p className="m-0 mt-1 text-sm text-(--text-secondary)">
            {order.purchaseNote}
          </p>
        ) : null}
        <Facts rows={facts} />
        <Facts rows={sums} />
      </div>
      {hasInvoice(order) ? (
        <footer className="flex shrink-0 justify-end border-t border-(--border) p-4">
          <Button onClick={() => onDownloadReceipt(order)}>
            <DownloadSimple size={16} weight="bold" />
            Download receipt
          </Button>
        </footer>
      ) : null}
    </>
  );
}

function Facts({ rows }: { rows: [string, string][] }) {
  return (
    <dl className="m-0 mt-6 flex flex-col gap-2.5 text-sm">
      {rows.map(([label, value]) => (
        <div key={label} className="flex justify-between gap-4">
          <dt className="shrink-0 text-(--muted)">{label}</dt>
          <dd className="m-0 min-w-0 text-right font-semibold wrap-anywhere text-(--text) tabular-nums">
            {value}
          </dd>
        </div>
      ))}
    </dl>
  );
}
