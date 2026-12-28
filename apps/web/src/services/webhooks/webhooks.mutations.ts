import { useMutation, useQueryClient } from "@tanstack/react-query";
import type {
  CreateWebhookEndpointRequest,
  TurnOnWebhookRequest,
  UpdateWebhookEndpointRequest,
  WebhookEndpoint,
  WebhookEndpointWithSecret,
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
