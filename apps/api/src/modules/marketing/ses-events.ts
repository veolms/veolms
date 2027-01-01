/**
 * Amazon SES's reports about emails we sent, delivered through Amazon SNS.
 * Anyone can send a signed SNS message from a topic of their own, so a
 * message counts only when it is from our topic and Amazon's signature fits.
 */
import crypto from "node:crypto";

import { z } from "zod";

import type { EmailEvent } from "./email-events.ts";

/** The tag that names our recipient row on a sent email. */
export const RECIPIENT_TAG = "recipient";

const snsMessageSchema = z.object({
  Type: z.enum([
    "Notification",
    "SubscriptionConfirmation",
    "UnsubscribeConfirmation",
  ]),
  MessageId: z.string(),
  TopicArn: z.string(),
  Subject: z.string().nullish(),
  Message: z.string(),
  Timestamp: z.string(),
  SignatureVersion: z.enum(["1", "2"]),
  Signature: z.string(),
  SigningCertURL: z.string(),
  SubscribeURL: z.string().optional(),
  Token: z.string().optional(),
});
export type SnsMessage = z.infer<typeof snsMessageSchema>;

const AMAZON_SNS = /^sns\.[a-z0-9-]+\.amazonaws\.com(\.cn)?$/u;

/** Only addresses of Amazon's own SNS are ever fetched. */
function amazonUrl(value: string | undefined): URL | null {
  if (!value || !URL.canParse(value)) return null;
  const url = new URL(value);
  return url.protocol === "https:" &&
    AMAZON_SNS.test(url.hostname) &&
    !url.port &&
    !url.username
    ? url
    : null;
}

export function readSnsMessage(body: unknown): SnsMessage | null {
  try {
    const parsed = snsMessageSchema.safeParse(
      typeof body === "string" ? JSON.parse(body) : body,
    );
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** The text Amazon signed. */
export function snsSignedText(message: SnsMessage): string {
  const keys =
    message.Type === "Notification"
      ? ([
          "Message",
          "MessageId",
          "Subject",
          "Timestamp",
          "TopicArn",
          "Type",
        ] as const)
      : ([
          "Message",
          "MessageId",
          "SubscribeURL",
          "Timestamp",
          "Token",
          "TopicArn",
          "Type",
        ] as const);
  return keys
    .flatMap((key) => {
      const value = (message as Record<string, string | null | undefined>)[key];
      return value === undefined || value === null
        ? []
        : [`${key}\n${value}\n`];
    })
    .join("");
}

const TIMEOUT_MS = 5_000;
const MAX_CERTIFICATES = 10;

export function createSnsReader({
  topicArn,
  fetch: fetchImpl = fetch,
}: {
  topicArn: string;
  /** Replaced in tests. */
  fetch?: typeof fetch;
}) {
  const certificates = new Map<string, string>();

  async function certificateAt(url: URL): Promise<string> {
    const known = certificates.get(url.href);
    if (known) return known;
    const response = await fetchImpl(url, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new Error(`Amazon answered ${response.status} for its certificate`);
    }
    const certificate = await response.text();
    if (certificates.size >= MAX_CERTIFICATES) certificates.clear();
    certificates.set(url.href, certificate);
    return certificate;
  }

  return {
    /** Whether this is Amazon speaking for our own topic. */
    async isGenuine(message: SnsMessage): Promise<boolean> {
      if (message.TopicArn !== topicArn) return false;
      const url = amazonUrl(message.SigningCertURL);
      if (!url?.pathname.endsWith(".pem")) return false;
      const algorithm =
        message.SignatureVersion === "2" ? "RSA-SHA256" : "RSA-SHA1";
      const certificate = await certificateAt(url);
      try {
        return crypto
          .createVerify(algorithm)
          .update(snsSignedText(message), "utf8")
          .verify(certificate, message.Signature, "base64");
      } catch {
        return false;
      }
    },

    /** Agrees to receive the topic, once, when it is set up. */
    async confirm(message: SnsMessage): Promise<boolean> {
      const url = amazonUrl(message.SubscribeURL);
      if (!url) return false;
      const response = await fetchImpl(url, {
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      return response.ok;
    },
  };
}

const recipients = z
  .array(
    z.object({
      emailAddress: z.string(),
      diagnosticCode: z.string().optional(),
    }),
  )
  .min(1);

const sesEventSchema = z.object({
  eventType: z.string(),
  mail: z.object({
    timestamp: z.string(),
    tags: z.record(z.string(), z.array(z.string())).optional(),
  }),
  delivery: z.object({ timestamp: z.string() }).optional(),
  bounce: z
    .object({
      timestamp: z.string(),
      bounceType: z.string(),
      bounceSubType: z.string().optional(),
      bouncedRecipients: recipients,
    })
    .optional(),
  complaint: z
    .object({
      timestamp: z.string(),
      complaintFeedbackType: z.string().nullish(),
      complainedRecipients: recipients,
    })
    .optional(),
  reject: z.object({ reason: z.string().optional() }).optional(),
});

/** `"Asha" <asha@example.com>` or a bare address. */
function addressOf(value: string): string {
  return (/<([^>]+)>/u.exec(value)?.[1] ?? value).trim().toLowerCase();
}

function timeOf(value: string): Date {
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? new Date() : at;
}

/** Our event for one of Amazon's, or null when it is not about ours. */
export function readSesEvent(text: string): EmailEvent | null {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return null;
  }
  const parsed = sesEventSchema.safeParse(json);
  if (!parsed.success) return null;
  const { eventType, mail, delivery, bounce, complaint, reject } = parsed.data;
  const id = z.uuid().safeParse(mail.tags?.[RECIPIENT_TAG]?.[0]);
  if (!id.success) return null;
  const ref = { recipientId: id.data };
  if (eventType === "Delivery" && delivery) {
    return { kind: "delivered", ref, at: timeOf(delivery.timestamp) };
  }
  if (eventType === "Bounce" && bounce) {
    const [first] = bounce.bouncedRecipients;
    return {
      kind: "bounce",
      ref,
      at: timeOf(bounce.timestamp),
      hard: bounce.bounceType === "Permanent",
      address: addressOf(first!.emailAddress),
      detail: first!.diagnosticCode ?? bounce.bounceSubType ?? null,
    };
  }
  if (
    eventType === "Complaint" &&
    complaint &&
    // The reader told their mail app it was not spam after all.
    complaint.complaintFeedbackType !== "not-spam"
  ) {
    return {
      kind: "complaint",
      ref,
      at: timeOf(complaint.timestamp),
      address: addressOf(complaint.complainedRecipients[0]!.emailAddress),
    };
  }
  if (eventType === "Reject") {
    return {
      kind: "rejected",
      ref,
      at: timeOf(mail.timestamp),
      detail: reject?.reason ?? "The mail provider refused it",
    };
  }
  return null;
}

/** The headers that make Amazon report on this email. */
export function sesTrackingHeaders(
  configurationSet: string | undefined,
  recipientId: string,
): Record<string, string> {
  return configurationSet
    ? {
        "X-SES-CONFIGURATION-SET": configurationSet,
        "X-SES-MESSAGE-TAGS": `${RECIPIENT_TAG}=${recipientId}`,
      }
    : {};
}
