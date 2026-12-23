import { getApiError } from "../../../lib/api-error";
import { useCreateWhatsAppCampaign } from "../../../services/whatsapp-marketing";
import { whatsAppMessagePath } from "../whatsappHelpers";
import type { WhatsAppScreenProps } from "../whatsappTypes";

/** "Use in a message": a new draft with this template, opened to fill in. */
export function useUseInMessage({
  onNavigatePage,
  setNotice,
}: WhatsAppScreenProps) {
  const create = useCreateWhatsAppCampaign();
  return {
    isPending: create.isPending,
    start(template: { id: string; name: string }) {
      create.mutate(
        {
          name: template.name.replaceAll("_", " ").slice(0, 120),
          templateId: template.id,
          variables: { values: {} },
          audience: { segment: { type: "all" }, excludeCourseIds: [] },
        },
        {
          onSuccess: (campaign) =>
            onNavigatePage?.(whatsAppMessagePath(campaign.id)),
          onError: (error) => setNotice?.(getApiError(error).message),
        },
      );
    },
  };
}
