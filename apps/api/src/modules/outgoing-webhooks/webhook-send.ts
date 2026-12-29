import type { WebhookEventType } from "@veolms/contracts";

import type { AddressCheck } from "../../lib/public-address.ts";
import type { WebhookEndpointRow } from "./webhook-endpoints.repository.ts";
import { tryDecrypt } from "./webhook-endpoints.service.ts";
import { publicEventId } from "./webhook-messages.ts";
import { sendWebhookRequest, type WebhookAnswer } from "./webhook-request.ts";
import { signatureHeaders } from "./webhook-signature.ts";

export interface WebhookTarget {
  url: URL;
  /** The current one first. */
  secrets: string[];
}

/** What sending to a webhook needs, or null when it cannot be decrypted. */
export function openEndpoint(
  endpoint: WebhookEndpointRow,
): WebhookTarget | null {
  const address = tryDecrypt(endpoint.address_encrypted);
  const secret = tryDecrypt(endpoint.secret_encrypted);
  if (address === null || secret === null) return null;
  const previous =
    endpoint.previous_secret_ends_at &&
    endpoint.previous_secret_ends_at > new Date()
      ? tryDecrypt(endpoint.previous_secret_encrypted)
      : null;
  return {
    url: new URL(address),
    secrets: previous === null ? [secret] : [secret, previous],
  };
}

/** Signs a message as of now and sends it. */
export async function sendMessage(input: {
  target: WebhookTarget;
  eventId: string;
  type: WebhookEventType;
  body: string;
  check: AddressCheck;
  stop?: AbortSignal;
}): Promise<WebhookAnswer> {
  return await sendWebhookRequest({
    url: input.target.url,
    body: input.body,
    headers: {
      ...signatureHeaders({
        id: publicEventId(input.eventId),
        sentAt: new Date(),
        body: input.body,
        secrets: input.target.secrets,
      }),
      "user-agent": "VeoLMS-Webhooks/1.0",
      "x-veolms-event": input.type,
    },
    check: input.check,
    ...(input.stop ? { stop: input.stop } : {}),
  });
}
