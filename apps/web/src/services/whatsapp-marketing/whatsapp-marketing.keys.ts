import type { WhatsAppAudience } from "@veolms/contracts";
import type {
  WhatsAppCampaignFilters,
  WhatsAppRecipientFilters,
  WhatsAppTemplateFilters,
} from "./whatsapp-marketing.service";

export const whatsAppMarketingKeys = {
  all: ["whatsapp-marketing"] as const,
  status: () => [...whatsAppMarketingKeys.all, "status"] as const,
  templates: () => [...whatsAppMarketingKeys.all, "templates"] as const,
  templateList: (filters: WhatsAppTemplateFilters) =>
    [...whatsAppMarketingKeys.templates(), filters] as const,
  template: (id: string, deleted = false) =>
    [
      ...whatsAppMarketingKeys.all,
      "template",
      id,
      ...(deleted ? ["deleted"] : []),
    ] as const,
  campaigns: () => [...whatsAppMarketingKeys.all, "campaigns"] as const,
  campaignList: (filters: WhatsAppCampaignFilters) =>
    [...whatsAppMarketingKeys.campaigns(), filters] as const,
  campaign: (id: string) =>
    [...whatsAppMarketingKeys.all, "campaign", id] as const,
  report: (id: string) => [...whatsAppMarketingKeys.all, "report", id] as const,
  recipients: (id: string, filters: WhatsAppRecipientFilters) =>
    [...whatsAppMarketingKeys.all, "recipients", id, filters] as const,
  audienceCount: (audience: WhatsAppAudience | null) =>
    [
      ...whatsAppMarketingKeys.all,
      "audience-count",
      audience ? JSON.stringify(audience) : "none",
    ] as const,
  offers: () => [...whatsAppMarketingKeys.all, "offers"] as const,
};
