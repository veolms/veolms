import {
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
} from "@tanstack/react-query";
import type {
  MarketingAudience,
  MarketingAudienceCountResponse,
  MarketingAudienceOptionsResponse,
  MarketingAutomationListResponse,
  MarketingEmail,
  MarketingEmailListResponse,
  MarketingOverview,
  MarketingRecipientFilter,
  MarketingRecipientsResponse,
  MarketingReport,
} from "@veolms/contracts";

import type { ApiError } from "../../lib/api-error";
import { marketingKeys } from "./marketing.keys";
import {
  marketingService,
  type MarketingChannelKey,
} from "./marketing.service";

/** While an email is sending, its numbers refresh on their own. */
const SENDING_REFRESH_MS = 5_000;
/** The numbers of a whole channel, while someone looks at them. */
const OVERVIEW_REFRESH_MS = 30_000;
const firstCursor: string | null = null;

export function useMarketingEmails(options?: { enabled?: boolean }) {
  return useQuery<MarketingEmailListResponse, ApiError>({
    // Scheduled emails go out on their own: ask again on each visit.
    refetchOnMount: "always",
    queryKey: marketingKeys.list(),
    queryFn: () => marketingService.list(),
    enabled: options?.enabled ?? true,
    refetchInterval: (query) =>
      query.state.data?.emails.some((email) => email.status === "sending")
        ? SENDING_REFRESH_MS
        : false,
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
  options?: { enabled?: boolean; refreshMs?: number | false },
) {
  return useInfiniteQuery({
    queryKey: marketingKeys.recipients(id ?? "", filter),
    queryFn: ({ pageParam }): Promise<MarketingRecipientsResponse> =>
      marketingService.recipients(id!, filter, pageParam),
    initialPageParam: 1,
    getNextPageParam: (last, pages) =>
      pages.length * last.pageSize < last.total ? pages.length + 1 : undefined,
    enabled: Boolean(id) && (options?.enabled ?? true),
    placeholderData: keepPreviousData,
    // A list scrolled far is not read again and again.
    refetchInterval: (query) =>
      (query.state.data?.pages.length ?? 0) > 4
        ? false
        : (options?.refreshMs ?? false),
  });
}

/** How many people an audience reaches now (pass it debounced). */
export function useMarketingAudienceCount(
  audience: MarketingAudience | null,
  options?: { enabled?: boolean },
) {
  return useQuery<MarketingAudienceCountResponse, ApiError>({
    queryKey: marketingKeys.audienceCount(audience),
    queryFn: () => marketingService.countAudience(audience!),
    enabled: Boolean(audience) && (options?.enabled ?? true),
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

/** People who clicked or replied and have not bought since. */
export function useMarketingLeads(channel: MarketingChannelKey, days: number) {
  return useInfiniteQuery({
    queryKey: marketingKeys.leads(channel, days),
    queryFn: ({ pageParam }) =>
      marketingService.leads(channel, days, pageParam),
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
