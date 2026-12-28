import { useQuery } from "@tanstack/react-query";
import type {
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

/** What a webhook can be sent, each with a whole example message. */
export function useWebhookEventTypes(options?: { enabled?: boolean }) {
  return useQuery<WebhookEventTypeList, ApiError>({
    queryKey: webhooksKeys.eventTypes(),
    queryFn: () => webhooksService.eventTypes(),
    enabled: options?.enabled ?? true,
    staleTime: Infinity,
  });
}
