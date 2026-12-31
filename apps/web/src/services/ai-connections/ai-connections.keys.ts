import type { AiConsentPreviewRequest } from "@veolms/contracts";

export const aiConnectionsKeys = {
  all: ["ai-connections"] as const,
  consentPreview: (userId: string, ask: AiConsentPreviewRequest | null) =>
    [...aiConnectionsKeys.all, "consent-preview", userId, ask] as const,
};
