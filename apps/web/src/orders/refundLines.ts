import type { AdminOrder } from "@veolms/contracts";

export interface RefundTarget {
  /** "order" for the whole order, else the order line's id. */
  key: string;
  label: "Whole order" | "Course only" | "Bundle only" | "Add-on only";
  /** Set for a line target; the refund request names this line. */
  orderItemId?: string;
  /** What can still be refunded on this target, in minor units. */
  refundable: number;
}

/**
 * What an admin can refund: the whole order, and for an order with an add-on
 * line also each line on its own. An order without one has only "order".
 */
export function refundTargets(order: AdminOrder): RefundTarget[] {
  const whole: RefundTarget = {
    key: "order",
    label: "Whole order",
    refundable: order.totalAmount,
  };
  const primary = order.items.find((i) => i.lineRole === "primary");
  const bump = order.items.find((i) => i.lineRole === "bump");
  if (!primary || !bump) return [whole];
  // After a line refund the total overstates what is left: the whole order
  // can return what its lines still hold.
  whole.refundable = primary.refundableAmount + bump.refundableAmount;
  return [
    whole,
    {
      key: primary.id,
      // The admin item carries no item type: a primary line with no course
      // is a bundle.
      label: primary.courseId ? "Course only" : "Bundle only",
      orderItemId: primary.id,
      refundable: primary.refundableAmount,
    },
    {
      key: bump.id,
      label: "Add-on only",
      orderItemId: bump.id,
      refundable: bump.refundableAmount,
    },
  ];
}

/**
 * A custom amount can only be taken from one line. On an order with an
 * add-on the whole-order target has no line to take it from (the server
 * answers REFUND_LINE_REQUIRED), so it offers the full remainder only.
 */
export function canRefundPartially(
  targets: readonly RefundTarget[],
  target: RefundTarget,
): boolean {
  return targets.length === 1 || target.orderItemId !== undefined;
}
