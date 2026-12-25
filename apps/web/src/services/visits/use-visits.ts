import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  LinkOffer,
  LinkOfferResponse,
  RecordVisitRequest,
  RecordVisitResponse,
} from "@veolms/contracts";

import { isClientError, type ApiError } from "../../lib/api-error";
import { useAuthStore } from "../../store/auth.store";
import { visitsService } from "./visits.service";

/** Per person: a coupon someone has used up works for the next one. */
const linkOfferKey = (linkId: string | undefined, userId: string | undefined) =>
  ["visits", "link-offer", linkId, userId ?? null] as const;

export function useCurrentLinkOffer(linkId: string | undefined) {
  const userId = useAuthStore((state) => state.user?.id);
  return useQuery<LinkOfferResponse, ApiError>({
    queryKey: linkOfferKey(linkId, userId),
    queryFn: () => visitsService.offer(linkId!),
    enabled: linkId !== undefined,
    staleTime: 5 * 60_000,
    // Prices and the coupon can change while the course list stays open.
    refetchInterval: 5 * 60_000,
  });
}

/**
 * Keeps an offer the visit's answer brought, so it is not asked again. A
 * course's own link answers with that course's rate only: then the list asks
 * for itself, and does not go by an older answer.
 */
export function useKnowLinkOffer() {
  const queryClient = useQueryClient();
  const userId = useAuthStore((state) => state.user?.id);
  return (offer: LinkOffer, { everyCourse }: { everyCourse: boolean }) => {
    const queryKey = linkOfferKey(offer.linkId, userId);
    if (everyCourse) {
      queryClient.setQueryData<LinkOfferResponse>(queryKey, { offer });
    } else {
      queryClient.removeQueries({ queryKey });
    }
  };
}

export function useRecordVisit() {
  return useMutation<RecordVisitResponse, ApiError, RecordVisitRequest>({
    mutationFn: (body) => visitsService.record(body),
    // It carries the visitor's offer, and nobody is there to press again.
    retry: (failures, error) => failures < 2 && !isClientError(error),
  });
}

export function useClaimVisits() {
  return useMutation<unknown, ApiError, void>({
    mutationFn: () => visitsService.claim(),
  });
}
