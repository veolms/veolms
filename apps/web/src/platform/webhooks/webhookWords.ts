import {
  WEBHOOK_EVENT_LABELS,
  WEBHOOK_EVENT_TYPES,
  type WebhookEndpointSummary,
  type WebhookEventType,
} from "@veolms/contracts";

/** How to connect each tool, step by step. */
export const WEBHOOKS_GUIDE_URL =
  "https://github.com/veolms/veolms/blob/main/docs/webhooks.md";

/** Counting stops at 10,000 on the server. */
export const countWords = (count: number) =>
  count >= 10_000 ? "10,000+" : count.toLocaleString();

export const messagesWords = (count: number) =>
  `${countWords(count)} ${count === 1 ? "message" : "messages"}`;

/** "New student, Payment", in the order the form lists them. */
export const eventNames = (types: readonly WebhookEventType[]) =>
  types.length === WEBHOOK_EVENT_TYPES.length
    ? "All events"
    : WEBHOOK_EVENT_TYPES.filter((type) => types.includes(type))
        .map((type) => WEBHOOK_EVENT_LABELS[type].name)
        .join(", ");

const minutesUntil = (moment: string, now: number) =>
  Math.ceil((Date.parse(moment) - now) / 60_000);

export interface WebhookHealth {
  words: string;
  tone: "good" | "quiet" | "warn" | "bad";
}

/** One line on how a webhook is doing. */
export function healthOf(
  webhook: WebhookEndpointSummary,
  now = Date.now(),
): WebhookHealth {
  const { waitingCount, failedCount } = webhook;
  const wait = waitingCount === 1 ? "waits" : "wait";
  const waiting = waitingCount
    ? ` ${messagesWords(waitingCount)} ${wait}.`
    : "";
  if (webhook.state === "off") {
    return { words: `Off.${waiting}`, tone: "quiet" };
  }
  if (webhook.state === "held") {
    const why = {
      failing: "Stopped after 5 days without an answer.",
      gone: "Stopped: the address says it is no longer used.",
      secret_unreadable:
        "Stopped: the saved address or secret can no longer be read.",
    }[webhook.holdReason ?? "failing"];
    return { words: `${why}${waiting}`, tone: "bad" };
  }
  if (webhook.restingUntil) {
    const minutes = minutesUntil(webhook.restingUntil, now);
    return {
      words: `Not answering. Resting, ${
        minutes > 0 ? `next try in ${minutes} min` : "trying again now"
      }.${waiting}`,
      tone: "warn",
    };
  }
  if (webhook.failingSince) {
    return {
      words: `The last message did not arrive. Trying again by itself.${waiting}`,
      tone: "warn",
    };
  }
  if (failedCount) {
    return {
      words: `Working. ${messagesWords(failedCount)} could not be delivered.`,
      tone: "warn",
    };
  }
  if (!webhook.lastSuccessAt) {
    return {
      words: waitingCount ? "Sending the first messages." : "No events yet.",
      tone: "quiet",
    };
  }
  return { words: `Working.${waiting}`, tone: "good" };
}

const KNOWN_TOOLS: readonly (readonly [host: RegExp, name: string])[] = [
  [/(^|\.)zapier\.com$/u, "Zapier"],
  [/(^|\.)pabbly\.com$/u, "Pabbly Connect"],
  [/(^|\.)(make|integromat)\.com$/u, "Make"],
  [/(^|\.)n8n\.(cloud|io)$/u, "n8n"],
];

/** The tool an address belongs to: "Zapier", else its host. */
export function toolOf(host: string): string {
  return KNOWN_TOOLS.find(([pattern]) => pattern.test(host))?.[1] ?? host;
}

export function hostOfAddress(address: string): string | null {
  const text = address.trim();
  return URL.canParse(text) ? new URL(text).hostname || null : null;
}
