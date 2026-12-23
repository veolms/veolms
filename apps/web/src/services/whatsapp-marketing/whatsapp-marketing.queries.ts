import {
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
} from "@tanstack/react-query";
import type {
  WhatsAppAudience,
  WhatsAppAudienceCountResponse,
  WhatsAppCampaign,
  WhatsAppCampaignReportResponse,
  WhatsAppMarketingStatusResponse,
  WhatsAppOffers,
  WhatsAppTemplateDetail,
} from "@veolms/contracts";

import type { ApiError } from "../../lib/api-error";
import { whatsAppMarketingKeys as keys } from "./whatsapp-marketing.keys";
import {
  whatsAppMarketingService as service,
  type WhatsAppCampaignFilters,
  type WhatsAppRecipientFilters,
  type WhatsAppTemplateFilters,
} from "./whatsapp-marketing.service";

/** While a message is sending, its numbers refresh on their own. */
const SENDING_REFRESH_MS = 5_000;
/** While Meta is checking a template, its result shows without a reload. */
const REVIEW_REFRESH_MS = 10_000;
const firstCursor: string | null = null;

export function useWhatsAppStatus() {
  return useQuery<WhatsAppMarketingStatusResponse, ApiError>({
    queryKey: keys.status(),
    queryFn: () => service.status(),
    staleTime: 30_000,
  });
}

export function useWhatsAppTemplates(
  filters: WhatsAppTemplateFilters,
  options?: { enabled?: boolean },
) {
  return useInfiniteQuery({
    queryKey: keys.templateList(filters),
    queryFn: ({ pageParam }) => service.templates(filters, pageParam),
    initialPageParam: firstCursor,
    getNextPageParam: (page) => page.nextCursor,
    placeholderData: keepPreviousData,
    enabled: options?.enabled ?? true,
    refetchInterval: (query) =>
      query.state.data?.pages.some((page) =>
        page.templates.some((template) => template.status === "pending"),
      )
        ? REVIEW_REFRESH_MS
        : false,
  });
}

export function useWhatsAppTemplate(id: string | null) {
  return useQuery<WhatsAppTemplateDetail, ApiError>({
    queryKey: keys.template(id ?? ""),
    queryFn: () => service.template(id!),
    enabled: Boolean(id),
    refetchInterval: (query) =>
      query.state.data?.status === "pending" ? REVIEW_REFRESH_MS : false,
  });
}

export function useWhatsAppCampaigns(filters: WhatsAppCampaignFilters) {
  return useInfiniteQuery({
    queryKey: keys.campaignList(filters),
    queryFn: ({ pageParam }) => service.campaigns(filters, pageParam),
    initialPageParam: firstCursor,
    getNextPageParam: (page) => page.nextCursor,
    placeholderData: keepPreviousData,
    refetchInterval: (query) =>
      query.state.data?.pages.some((page) =>
        page.campaigns.some((campaign) => campaign.status === "sending"),
      )
        ? SENDING_REFRESH_MS
        : false,
  });
}

export function useWhatsAppCampaign(id: string) {
  return useQuery<WhatsAppCampaign, ApiError>({
    queryKey: keys.campaign(id),
    queryFn: () => service.campaign(id),
    refetchInterval: (query) => {
      const campaign = query.state.data;
      if (campaign?.status === "sending") return SENDING_REFRESH_MS;
      // A scheduled message about to start: notice when it does.
      return campaign?.status === "scheduled" &&
        campaign.scheduledAt &&
        new Date(campaign.scheduledAt).getTime() - Date.now() < 60_000
        ? SENDING_REFRESH_MS
        : false;
    },
  });
}

export function useWhatsAppReport(id: string, live: boolean) {
  return useQuery<WhatsAppCampaignReportResponse, ApiError>({
    queryKey: keys.report(id),
    queryFn: () => service.report(id),
    refetchInterval: live ? SENDING_REFRESH_MS : false,
  });
}

export function useWhatsAppRecipients(
  id: string,
  filters: WhatsAppRecipientFilters,
  live: boolean,
) {
  return useInfiniteQuery({
    queryKey: keys.recipients(id, filters),
    queryFn: ({ pageParam }) => service.recipients(id, filters, pageParam),
    initialPageParam: firstCursor,
    getNextPageParam: (page) => page.nextCursor,
    placeholderData: keepPreviousData,
    refetchInterval: live ? SENDING_REFRESH_MS : false,
  });
}

/** How many people an audience reaches now (pass it debounced). */
export function useWhatsAppAudienceCount(audience: WhatsAppAudience | null) {
  return useQuery<WhatsAppAudienceCountResponse, ApiError>({
    queryKey: keys.audienceCount(audience),
    queryFn: () => service.countAudience(audience!),
    enabled: Boolean(audience),
    placeholderData: keepPreviousData,
    staleTime: 15_000,
  });
}

export function useWhatsAppOffers(options?: { enabled?: boolean }) {
  return useQuery<WhatsAppOffers, ApiError>({
    queryKey: keys.offers(),
    queryFn: () => service.offers(),
    enabled: options?.enabled ?? true,
  });
}
