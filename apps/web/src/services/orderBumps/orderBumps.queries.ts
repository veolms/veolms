import { useQuery } from "@tanstack/react-query";
import type {
  OrderBumpOfferView,
  OrderBumpParentType,
} from "@veolms/contracts";

import type { ApiError } from "../../lib/api-error";
import { orderBumpKeys } from "./orderBumps.keys";
import { orderBumpService } from "./orderBumps.service";

export function useOrderBump(
  parentType: OrderBumpParentType,
  parentId: string | null,
  options?: { enabled?: boolean },
) {
  return useQuery<OrderBumpOfferView | null, ApiError>({
    queryKey: orderBumpKeys.byParent(parentType, parentId ?? ""),
    queryFn: () => orderBumpService.getByParent(parentType, parentId!),
    enabled: Boolean(parentId) && (options?.enabled ?? true),
    retry: false,
  });
}
