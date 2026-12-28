import type {
  CreateWebhookEndpointRequest,
  TurnOnWebhookRequest,
  UpdateWebhookEndpointRequest,
  WebhookEndpoint,
  WebhookEndpointList,
  WebhookEndpointWithSecret,
  WebhookEventTypeList,
} from "@veolms/contracts";

import { api } from "../../lib/api-client";

const BASE = "/webhook-endpoints";
const at = (id: string) => `${BASE}/${encodeURIComponent(id)}`;

/** Webhooks to Zapier, Pabbly, Make and others (Platform > Webhooks). */
export const webhooksService = {
  list(): Promise<WebhookEndpointList> {
    return api.get<WebhookEndpointList>(BASE);
  },

  /** With its address, which the list leaves out. */
  get(id: string): Promise<WebhookEndpoint> {
    return api.get<WebhookEndpoint>(at(id));
  },

  eventTypes(): Promise<WebhookEventTypeList> {
    return api.get<WebhookEventTypeList>("/webhook-event-types");
  },

  /** The secret comes back this one time. */
  create(
    body: CreateWebhookEndpointRequest,
  ): Promise<WebhookEndpointWithSecret> {
    return api.post<WebhookEndpointWithSecret>(BASE, body);
  },

  update(
    id: string,
    body: UpdateWebhookEndpointRequest,
  ): Promise<WebhookEndpoint> {
    return api.patch<WebhookEndpoint>(at(id), body);
  },

  remove(id: string): Promise<{ deleted: true }> {
    return api.delete<{ deleted: true }>(at(id));
  },

  turnOn(id: string, body: TurnOnWebhookRequest): Promise<WebhookEndpoint> {
    return api.post<WebhookEndpoint>(`${at(id)}/turn-on`, body);
  },

  turnOff(id: string): Promise<WebhookEndpoint> {
    return api.post<WebhookEndpoint>(`${at(id)}/turn-off`);
  },

  renewSecret(id: string): Promise<WebhookEndpointWithSecret> {
    return api.post<WebhookEndpointWithSecret>(`${at(id)}/renew-secret`);
  },

  stopPreviousSecret(id: string): Promise<WebhookEndpoint> {
    return api.post<WebhookEndpoint>(`${at(id)}/stop-previous-secret`);
  },
};
