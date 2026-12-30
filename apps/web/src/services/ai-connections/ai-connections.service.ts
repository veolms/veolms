import {
  aiConsentPreviewResponseSchema,
  aiConsentResponseSchema,
  type AiConsentPreviewRequest,
  type AiConsentPreviewResponse,
  type AiConsentRequest,
  type AiConsentResponse,
} from "@veolms/contracts";
import { api } from "../../lib/api-client";

/** Letting an AI app (Claude, Codex, Gemini) use ProCodrr as this person. */
export const aiConnectionsService = {
  /** What the app asks for. 400: not a request the page may answer. */
  async previewConsent(
    ask: AiConsentPreviewRequest,
  ): Promise<AiConsentPreviewResponse> {
    return aiConsentPreviewResponseSchema.parse(
      await api.post<unknown>("/ai-connections/consent/preview", ask),
    );
  },

  /** Allow (with a fresh code or passkey) or Cancel: where to go next. */
  async answerConsent(answer: AiConsentRequest): Promise<AiConsentResponse> {
    return aiConsentResponseSchema.parse(
      await api.post<unknown>("/ai-connections/consent", answer),
    );
  },
};
