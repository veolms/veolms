import { useMutation } from "@tanstack/react-query";
import type { AiConsentRequest, AiConsentResponse } from "@veolms/contracts";

import type { ApiError } from "../../lib/api-error";
import { aiConnectionsService } from "./ai-connections.service";

export function useAnswerAiConsent() {
  return useMutation<AiConsentResponse, ApiError, AiConsentRequest>({
    mutationFn: (answer) => aiConnectionsService.answerConsent(answer),
  });
}
