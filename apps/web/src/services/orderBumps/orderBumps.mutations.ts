import { useMutation, useQueryClient } from "@tanstack/react-query";
import type {
  OrderBumpDraftInput,
  OrderBumpOfferView,
  OrderBumpParentType,
} from "@veolms/contracts";

import type { ApiError } from "../../lib/api-error";
import { orderBumpKeys } from "./orderBumps.keys";
import { orderBumpService } from "./orderBumps.service";

function useStore(parentType: OrderBumpParentType, parentId: string) {
  const queryClient = useQueryClient();
  return (view: OrderBumpOfferView) =>
    queryClient.setQueryData(
      orderBumpKeys.byParent(parentType, parentId),
      view,
    );
}

export function useSaveOrderBumpDraft(
  parentType: OrderBumpParentType,
  parentId: string,
) {
  const store = useStore(parentType, parentId);
  return useMutation<OrderBumpOfferView, ApiError, OrderBumpDraftInput>({
    mutationFn: (body) =>
      orderBumpService.saveDraft(parentType, parentId, body),
    onSuccess: store,
  });
}

export function useOrderBumpTransition(
  parentType: OrderBumpParentType,
  parentId: string,
) {
  const store = useStore(parentType, parentId);
  return useMutation<
    OrderBumpOfferView,
    ApiError,
    { offerId: string; action: "publish" | "pause" | "resume" }
  >({
    mutationFn: ({ offerId, action }) =>
      orderBumpService.transition(offerId, action),
    onSuccess: store,
  });
}
