import type { OrderBumpParentType } from "@veolms/contracts";

export const orderBumpKeys = {
  all: ["order-bumps"] as const,
  byParent: (parentType: OrderBumpParentType, parentId: string) =>
    [...orderBumpKeys.all, "by-parent", parentType, parentId] as const,
};
