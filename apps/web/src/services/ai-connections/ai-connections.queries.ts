import { skipToken, useQuery } from "@tanstack/react-query";
import type {
  AiConsentPreviewRequest,
  AiConsentPreviewResponse,
} from "@veolms/contracts";

import type { ApiError } from "../../lib/api-error";
import { aiConnectionsKeys } from "./ai-connections.keys";
import { aiConnectionsService } from "./ai-connections.service";

/** What the app asks for; nothing is asked without a request and a person. */
export function useAiConsentPreview(
  userId: string | undefined,
  ask: AiConsentPreviewRequest | null,
) {
  return useQuery<AiConsentPreviewResponse, ApiError>({
    queryKey: aiConnectionsKeys.consentPreview(userId ?? "", ask),
    queryFn:
      userId && ask
        ? () => aiConnectionsService.previewConsent(ask)
        : skipToken,
    // Read afresh each time the page opens, and left alone while it is
    // answered: the person goes to another app for their code and back.
    gcTime: 0,
    staleTime: Infinity,
    refetchOnReconnect: false,
  });
}
