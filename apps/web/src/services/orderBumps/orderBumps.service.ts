import type {
  OrderBumpDraftInput,
  OrderBumpOfferView,
  OrderBumpParentType,
} from "@veolms/contracts";
import { api } from "../../lib/api-client";

const parentPath = (parentType: OrderBumpParentType, parentId: string) =>
  `/order-bumps/by-parent/${parentType}/${encodeURIComponent(parentId)}`;

const offerPath = (offerId: string) =>
  `/order-bumps/${encodeURIComponent(offerId)}`;

/** The add-on a course or bundle offers at checkout (owner side). */
export const orderBumpService = {
  getByParent(
    parentType: OrderBumpParentType,
    parentId: string,
  ): Promise<OrderBumpOfferView | null> {
    return api.get<OrderBumpOfferView | null>(parentPath(parentType, parentId));
  },
  saveDraft(
    parentType: OrderBumpParentType,
    parentId: string,
    body: OrderBumpDraftInput,
  ): Promise<OrderBumpOfferView> {
    return api.put<OrderBumpOfferView>(
      `${parentPath(parentType, parentId)}/draft`,
      body,
    );
  },
  transition(
    offerId: string,
    action: "publish" | "pause" | "resume",
  ): Promise<OrderBumpOfferView> {
    return api.post<OrderBumpOfferView>(`${offerPath(offerId)}/${action}`, {});
  },
};
