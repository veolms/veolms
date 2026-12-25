import type { AdminOrder, OrderCourseOption } from "@veolms/contracts";

import { SidePanel, type SidePanelStep } from "../components/SidePanel";
import type { NavigateTo } from "../routing/navigation";
import { OrderDetailsContent } from "./OrderDetailsContent";

export interface OrderDetailsPanelProps {
  /** The order shown; none while no order is open. */
  order: AdminOrder | null;
  courses: ReadonlyMap<string, OrderCourseOption>;
  /** Where the order sits among every matching one ("3 of 34"). */
  position: { index: number; total: number } | null;
  onClose: () => void;
  /** Shows this order again (the last one shown). */
  onReopen: (orderId: string) => void;
  step: SidePanelStep;
  onRequestRefund: (order: AdminOrder) => void;
  onNavigatePage?: NavigateTo;
  setNotice?: (message: string) => void;
}

/** The order opened from the Orders page, beside the table. */
export function OrderDetailsPanel({
  order,
  courses,
  position,
  onClose,
  onReopen,
  step,
  onRequestRefund,
  onNavigatePage,
  setNotice,
}: OrderDetailsPanelProps) {
  return (
    <SidePanel
      itemId={order?.id ?? null}
      noun="order"
      storageKey="veolms-orders-panel-width"
      onClose={onClose}
      onReopen={onReopen}
      step={step}
      wideList
    >
      {order && (
        <OrderDetailsContent
          order={order}
          courses={courses}
          position={position}
          onRequestRefund={onRequestRefund}
          onOpenPage={(path) => onNavigatePage?.(path)}
          setNotice={setNotice}
        />
      )}
    </SidePanel>
  );
}
