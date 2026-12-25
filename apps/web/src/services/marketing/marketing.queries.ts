import {
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
} from "@tanstack/react-query";
import type {
  MarketingAnalytics,
  MarketingAudienceOptionsResponse,
  MarketingAudiencePreviewRequest,
  MarketingAutomationListResponse,
  MarketingEmail,
  MarketingEmailContent,
  MarketingEmailTemplate,
  MarketingOverview,
  MarketingRecipientFilter,
  MarketingRecipientsResponse,
  MarketingReport,
  MarketingSources,
  MarketingTemplateKey,
  MarketingTemplateSort,
} from "@veolms/contracts";

import type { ApiError } from "../../lib/api-error";
import { getDeviceTimeZone } from "../../lib/device-time-zone";
import { marketingKeys } from "./marketing.keys";
import {
  marketingService,
  type MarketingChannelKey,
  type MarketingEmailFilters,
} from "./marketing.service";

/** While an email is sending, its numbers refresh on their own. */
const SENDING_REFRESH_MS = 5_000;
/** The numbers of a whole channel, while someone looks at them. */
const OVERVIEW_REFRESH_MS = 30_000;
/** A list scrolled further than this is not read again and again. */
const LIVE_PAGES = 4;
const PREVIEW_PAGE = 30;
const firstCursor: string | null = null;

export function useMarketingEmails(filters: MarketingEmailFilters) {
  return useInfiniteQuery({
    // Scheduled emails go out on their own: ask again on each visit.
    refetchOnMount: "always",
    queryKey: marketingKeys.emailList(filters),
    queryFn: ({ pageParam }) => marketingService.list(filters, pageParam),
    initialPageParam: firstCursor,
    getNextPageParam: (page) => page.nextCursor,
    placeholderData: keepPreviousData,
    refetchInterval: (query) => {
      const pages = query.state.data?.pages ?? [];
      return pages.length <= LIVE_PAGES &&
        pages.some((page) =>
          page.emails.some((email) => email.status === "sending"),
        )
        ? SENDING_REFRESH_MS
        : false;
    },
  });
}

export function useMarketingEmail(
  id: string | null,
  options?: { enabled?: boolean },
) {
  return useQuery<MarketingEmail, ApiError>({
    queryKey: marketingKeys.email(id ?? ""),
    queryFn: () => marketingService.get(id!),
    enabled: Boolean(id) && (options?.enabled ?? true),
    refetchInterval: (query) => {
      const email = query.state.data;
      if (email?.status === "sending") return SENDING_REFRESH_MS;
      // A scheduled email about to start: notice when it does.
      if (
        email?.status === "scheduled" &&
        email.scheduledAt &&
        new Date(email.scheduledAt).getTime() - Date.now() < 60_000
      ) {
        return SENDING_REFRESH_MS;
      }
      return false;
    },
  });
}

/** For a day after an email, people still open it and click. */
const ANSWERS_REFRESH_MS = 20_000;
const ANSWERS_FOR_MS = 24 * 60 * 60 * 1_000;

/** How often an email's numbers change by themselves. */
export function emailRefreshMs(
  email: Pick<MarketingEmail, "status" | "startedAt" | "finishedAt">,
): number | false {
  if (email.status === "sending" || email.status === "active") {
    return SENDING_REFRESH_MS;
  }
  const last = email.finishedAt ?? email.startedAt;
  return last && Date.now() - new Date(last).getTime() < ANSWERS_FOR_MS
    ? ANSWERS_REFRESH_MS
    : false;
}

export function useMarketingReport(
  id: string | null,
  options?: { enabled?: boolean; refreshMs?: number | false },
) {
  return useQuery<MarketingReport, ApiError>({
    queryKey: marketingKeys.report(id ?? ""),
    queryFn: () => marketingService.report(id!),
    enabled: Boolean(id) && (options?.enabled ?? true),
    refetchInterval: options?.refreshMs ?? false,
  });
}

/** Who an email went to, a page at a time as the list is scrolled. */
export function useMarketingRecipients(
  id: string | null,
  filter: MarketingRecipientFilter,
  search: string,
  options?: { enabled?: boolean; refreshMs?: number | false },
) {
  return useInfiniteQuery({
    queryKey: marketingKeys.recipients(id ?? "", filter, search),
    queryFn: ({ pageParam }): Promise<MarketingRecipientsResponse> =>
      marketingService.recipients(id!, filter, search, pageParam),
    initialPageParam: 1,
    getNextPageParam: (last, pages) =>
      pages.length * last.pageSize < last.total ? pages.length + 1 : undefined,
    enabled: Boolean(id) && (options?.enabled ?? true),
    placeholderData: keepPreviousData,
    refetchInterval: (query) =>
      (query.state.data?.pages.length ?? 0) > LIVE_PAGES
        ? false
        : (options?.refreshMs ?? false),
  });
}

/** The people of an audience, a page at a time (pass it debounced). */
export function useMarketingAudiencePreview(
  channel: MarketingChannelKey,
  request: Omit<MarketingAudiencePreviewRequest, "offset" | "limit"> | null,
) {
  return useInfiniteQuery({
    queryKey: marketingKeys.audiencePreview(channel, request),
    queryFn: ({ pageParam }) =>
      marketingService.previewAudience(channel, {
        ...request!,
        offset: pageParam,
        limit: PREVIEW_PAGE,
      }),
    initialPageParam: 0,
    getNextPageParam: (page) => page.nextOffset,
    enabled: request !== null,
    placeholderData: keepPreviousData,
    staleTime: 15_000,
  });
}

export function useMarketingAudienceOptions(options?: { enabled?: boolean }) {
  return useQuery<MarketingAudienceOptionsResponse, ApiError>({
    queryKey: marketingKeys.audienceOptions(),
    queryFn: () => marketingService.audienceOptions(),
    enabled: options?.enabled ?? true,
    staleTime: 60_000,
  });
}

/** How a channel did lately; the numbers go on changing after a send. */
export function useMarketingOverview(
  channel: MarketingChannelKey,
  days: number,
) {
  return useQuery<MarketingOverview, ApiError>({
    queryKey: marketingKeys.overview(channel, days),
    queryFn: () => marketingService.overview(channel, days),
    placeholderData: keepPreviousData,
    refetchOnMount: "always",
    refetchInterval: OVERVIEW_REFRESH_MS,
  });
}

/** Email and WhatsApp side by side, by the viewer's days. */
export function useMarketingAnalytics(days: number) {
  const timeZone = getDeviceTimeZone();
  return useQuery<MarketingAnalytics, ApiError>({
    queryKey: marketingKeys.analytics(days, timeZone),
    queryFn: () => marketingService.analytics(days, timeZone),
    placeholderData: keepPreviousData,
  });
}

/** Where visitors and orders came from. */
export function useMarketingSources(days: number) {
  return useQuery<MarketingSources, ApiError>({
    queryKey: marketingKeys.sources(days),
    queryFn: () => marketingService.sources(days),
    placeholderData: keepPreviousData,
  });
}

/** People who clicked or replied and have not bought since. */
export function useMarketingLeads(
  channel: MarketingChannelKey,
  days: number,
  search: string,
) {
  return useInfiniteQuery({
    queryKey: marketingKeys.leads(channel, days, search),
    queryFn: ({ pageParam }) =>
      marketingService.leads(channel, days, search, pageParam),
    initialPageParam: firstCursor,
    getNextPageParam: (page) => page.nextCursor,
    placeholderData: keepPreviousData,
    refetchOnMount: "always",
  });
}

export function useMarketingAutomations(options?: { enabled?: boolean }) {
  return useQuery<MarketingAutomationListResponse, ApiError>({
    queryKey: marketingKeys.automations(),
    queryFn: () => marketingService.automations(),
    enabled: options?.enabled ?? true,
  });
}

/** The academy's own email templates. */
export function useEmailTemplates(search: string, sort: MarketingTemplateSort) {
  return useInfiniteQuery({
    queryKey: marketingKeys.templateList(search, sort),
    queryFn: ({ pageParam }) =>
      marketingService.templates(search, sort, pageParam),
    initialPageParam: 0,
    getNextPageParam: (page) => page.nextOffset,
    placeholderData: keepPreviousData,
    refetchOnMount: "always",
  });
}

export function useEmailTemplate(id: string | null) {
  return useQuery<MarketingEmailTemplate, ApiError>({
    queryKey: marketingKeys.template(id ?? ""),
    queryFn: () => marketingService.template(id!),
    enabled: Boolean(id),
  });
}

/** One of the ready-made templates; they never change. */
export function useReadyEmailTemplate(key: MarketingTemplateKey | null) {
  return useQuery<MarketingEmailContent, ApiError>({
    queryKey: marketingKeys.readyTemplate(key ?? ""),
    queryFn: () => marketingService.readyTemplate(key!),
    enabled: key !== null,
    staleTime: Infinity,
  });
}

/** The saved lists of people from outside. */
export function usePeopleLists(search = "") {
  return useInfiniteQuery({
    queryKey: marketingKeys.listOfLists(search),
    queryFn: ({ pageParam }) => marketingService.lists(search, pageParam),
    initialPageParam: firstCursor,
    getNextPageParam: (page) => page.nextCursor,
    placeholderData: keepPreviousData,
  });
}

export function usePeopleOfList(id: string, search: string) {
  return useInfiniteQuery({
    queryKey: marketingKeys.listPeople(id, search),
    queryFn: ({ pageParam }) =>
      marketingService.listPeople(id, search, pageParam),
    initialPageParam: firstCursor,
    getNextPageParam: (page) => page.nextCursor,
    placeholderData: keepPreviousData,
  });
}
