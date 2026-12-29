import type {
  CreateWebhookEndpointRequest,
  ResendFailedWebhooksRequest,
  ResendFailedWebhooksResult,
  TurnOnWebhookRequest,
  UpdateWebhookEndpointRequest,
  WebhookDelivery,
  WebhookDeliveryList,
  WebhookDeliveryStatus,
  WebhookEndpoint,
  WebhookEndpointList,
  WebhookEndpointWithSecret,
  WebhookEventType,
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

  /** Sends an example now; answers with what came of it. */
  test(id: string, type: WebhookEventType): Promise<WebhookDelivery> {
    return api.post<WebhookDelivery>(`${at(id)}/test`, { type });
  },

  /** What was sent in the last 30 days, newest first. */
  deliveries(
    id: string,
    page: { status?: WebhookDeliveryStatus; cursor: string | null },
  ): Promise<WebhookDeliveryList> {
    const query = new URLSearchParams();
    if (page.status) query.set("status", page.status);
    if (page.cursor) query.set("cursor", page.cursor);
    return api.get<WebhookDeliveryList>(`${at(id)}/deliveries?${query}`);
  },

  delivery(id: string): Promise<WebhookDelivery> {
    return api.get<WebhookDelivery>(
      `${BASE}/deliveries/${encodeURIComponent(id)}`,
    );
  },

  resend(id: string): Promise<WebhookDelivery> {
    return api.post<WebhookDelivery>(
      `${BASE}/deliveries/${encodeURIComponent(id)}/resend`,
    );
  },

  resendFailed(
    id: string,
    period: ResendFailedWebhooksRequest,
  ): Promise<ResendFailedWebhooksResult> {
    return api.post<ResendFailedWebhooksResult>(
      `${at(id)}/resend-failed`,
      period,
    );
  },
};
