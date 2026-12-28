import {
  useInfiniteQuery,
  useQuery,
  type InfiniteData,
} from "@tanstack/react-query";
import type {
  WebhookDelivery,
  WebhookDeliveryList,
  WebhookDeliveryStatus,
  WebhookEndpoint,
  WebhookEndpointList,
  WebhookEventTypeList,
} from "@veolms/contracts";

import type { ApiError } from "../../lib/api-error";
import { webhooksKeys } from "./webhooks.keys";
import { webhooksService } from "./webhooks.service";

/** Every webhook and how it is doing; looked at again while it is open. */
export function useWebhooks() {
  return useQuery<WebhookEndpointList, ApiError>({
    queryKey: webhooksKeys.list(),
    queryFn: () => webhooksService.list(),
    refetchInterval: 15_000,
  });
}

export function useWebhook(id: string) {
  return useQuery<WebhookEndpoint, ApiError>({
    queryKey: webhooksKeys.detail(id),
    queryFn: () => webhooksService.get(id),
  });
}

const isUnderway = (status: WebhookDeliveryStatus) =>
  status === "waiting" || status === "sending";

/** A webhook's messages, newest first, loaded as the list scrolls. */
export function useWebhookDeliveries(
  id: string,
  status: WebhookDeliveryStatus | undefined,
) {
  return useInfiniteQuery<
    WebhookDeliveryList,
    ApiError,
    InfiniteData<WebhookDeliveryList, string | null>,
    readonly unknown[],
    string | null
  >({
    queryKey: webhooksKeys.deliveries(id, status ?? "all"),
    queryFn: ({ pageParam }) =>
      webhooksService.deliveries(id, {
        ...(status ? { status } : {}),
        cursor: pageParam,
      }),
    initialPageParam: null,
    getNextPageParam: (page) => page.nextCursor,
    // Every loaded page is asked for again: not once the list is long.
    refetchInterval: ({ state }) =>
      state.data?.pages.length === 1 ? 10_000 : false,
  });
}

/** One message with its tries; looked at again until it is done. */
export function useWebhookDelivery(id: string) {
  return useQuery<WebhookDelivery, ApiError>({
    queryKey: webhooksKeys.delivery(id),
    queryFn: () => webhooksService.delivery(id),
    refetchInterval: ({ state }) =>
      state.data && isUnderway(state.data.status) ? 5_000 : false,
  });
}

/** What a webhook can be sent, each with a whole example message. */
export function useWebhookEventTypes(options?: { enabled?: boolean }) {
  return useQuery<WebhookEventTypeList, ApiError>({
    queryKey: webhooksKeys.eventTypes(),
    queryFn: () => webhooksService.eventTypes(),
    enabled: options?.enabled ?? true,
    staleTime: Infinity,
  });
}
