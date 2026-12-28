import { useMutation, useQueryClient } from "@tanstack/react-query";
import type {
  CreateWebhookEndpointRequest,
  ResendFailedWebhooksRequest,
  ResendFailedWebhooksResult,
  TurnOnWebhookRequest,
  UpdateWebhookEndpointRequest,
  WebhookDelivery,
  WebhookEndpoint,
  WebhookEndpointWithSecret,
  WebhookEventType,
} from "@veolms/contracts";

import type { ApiError } from "../../lib/api-error";
import { webhooksKeys } from "./webhooks.keys";
import { webhooksService } from "./webhooks.service";

function useRefresh() {
  const queryClient = useQueryClient();
  return () =>
    queryClient.invalidateQueries({
      queryKey: webhooksKeys.all,
      predicate: ({ queryKey }) => queryKey[1] !== "event-types",
    });
}

export function useCreateWebhook() {
  const refresh = useRefresh();
  return useMutation<
    WebhookEndpointWithSecret,
    ApiError,
    CreateWebhookEndpointRequest
  >({
    mutationFn: (body) => webhooksService.create(body),
    onSuccess: refresh,
    // It holds the secret: forgotten with the form.
    gcTime: 0,
  });
}

export function useUpdateWebhook() {
  const refresh = useRefresh();
  return useMutation<
    WebhookEndpoint,
    ApiError,
    { id: string; body: UpdateWebhookEndpointRequest }
  >({
    mutationFn: ({ id, body }) => webhooksService.update(id, body),
    onSuccess: refresh,
  });
}

export function useDeleteWebhook() {
  const queryClient = useQueryClient();
  return useMutation<{ deleted: true }, ApiError, string>({
    mutationFn: (id) => webhooksService.remove(id),
    // Not its own details: they are gone.
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: webhooksKeys.list() }),
  });
}

/** `waiting`: what to do with the messages that wait; left out to turn off. */
export function useSwitchWebhook() {
  const refresh = useRefresh();
  return useMutation<
    WebhookEndpoint,
    ApiError,
    | { id: string; on: false }
    | ({ id: string; on: true } & TurnOnWebhookRequest)
  >({
    mutationFn: (change) =>
      change.on
        ? webhooksService.turnOn(change.id, { waiting: change.waiting })
        : webhooksService.turnOff(change.id),
    onSuccess: refresh,
  });
}

export function useRenewWebhookSecret() {
  const refresh = useRefresh();
  return useMutation<WebhookEndpointWithSecret, ApiError, string>({
    mutationFn: (id) => webhooksService.renewSecret(id),
    onSuccess: refresh,
    gcTime: 0,
  });
}

export function useStopPreviousWebhookSecret() {
  const refresh = useRefresh();
  return useMutation<WebhookEndpoint, ApiError, string>({
    mutationFn: (id) => webhooksService.stopPreviousSecret(id),
    onSuccess: refresh,
  });
}

export function useTestWebhook() {
  const refresh = useRefresh();
  return useMutation<
    WebhookDelivery,
    ApiError,
    { id: string; type: WebhookEventType }
  >({
    mutationFn: ({ id, type }) => webhooksService.test(id, type),
    // Not waited for: the answer shows at once.
    onSuccess: () => void refresh(),
  });
}

export function useResendWebhookMessage() {
  const refresh = useRefresh();
  return useMutation<WebhookDelivery, ApiError, string>({
    mutationFn: (id) => webhooksService.resend(id),
    onSuccess: refresh,
  });
}

export function useResendFailedWebhookMessages() {
  const refresh = useRefresh();
  return useMutation<
    ResendFailedWebhooksResult,
    ApiError,
    { id: string; period: ResendFailedWebhooksRequest }
  >({
    mutationFn: ({ id, period }) => webhooksService.resendFailed(id, period),
    onSuccess: refresh,
  });
}
