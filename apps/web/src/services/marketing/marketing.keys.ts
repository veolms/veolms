import type {
  MarketingAudiencePreviewRequest,
  MarketingRecipientFilter,
  MarketingTemplateSort,
} from "@veolms/contracts";

import type { MarketingEmailFilters } from "./marketing.service";

export const marketingKeys = {
  all: ["marketing"] as const,
  emails: () => [...marketingKeys.all, "list"] as const,
  emailList: (filters: MarketingEmailFilters) =>
    [...marketingKeys.emails(), filters] as const,
  email: (id: string) => [...marketingKeys.all, "email", id] as const,
  report: (id: string) => [...marketingKeys.all, "report", id] as const,
  recipients: (id: string, filter: MarketingRecipientFilter, search: string) =>
    [...marketingKeys.all, "recipients", id, filter, search] as const,
  audiencePreviews: () => [...marketingKeys.all, "audience-preview"] as const,
  audiencePreview: (
    channel: string,
    request: Omit<MarketingAudiencePreviewRequest, "offset" | "limit"> | null,
  ) =>
    [
      ...marketingKeys.audiencePreviews(),
      channel,
      request ? JSON.stringify(request) : "none",
    ] as const,
  audienceOptions: () => [...marketingKeys.all, "audience-options"] as const,
  overview: (channel: string, days: number) =>
    [...marketingKeys.all, "overview", channel, days] as const,
  analytics: (days: number, timeZone: string) =>
    [...marketingKeys.all, "analytics", days, timeZone] as const,
  allSources: () => [...marketingKeys.all, "sources"] as const,
  sources: (days: number) => [...marketingKeys.allSources(), days] as const,
  leads: (channel: string, days: number, search: string) =>
    [...marketingKeys.all, "leads", channel, days, search] as const,
  templates: () => [...marketingKeys.all, "templates"] as const,
  templateList: (search: string, sort: MarketingTemplateSort) =>
    [...marketingKeys.templates(), search, sort] as const,
  template: (id: string) => [...marketingKeys.all, "template", id] as const,
  readyTemplate: (key: string) =>
    [...marketingKeys.all, "ready-template", key] as const,
  lists: () => [...marketingKeys.all, "people-lists"] as const,
  listOfLists: (search: string) => [...marketingKeys.lists(), search] as const,
  listPeople: (id: string, search: string) =>
    [...marketingKeys.lists(), "people", id, search] as const,
  automations: () => [...marketingKeys.all, "automations"] as const,
};
