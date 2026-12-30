import { z } from "zod";

import { minorUnitsPerMajor } from "./commerce/money.ts";

/**
 * Outgoing webhooks (docs/webhooks.md): the messages VeoLMS sends to Zapier,
 * Pabbly Connect, Make, n8n or a creator's own server, and the API the
 * Platform > Webhooks page uses.
 *
 * The message schemas are a promise to receivers. A field may be added; one
 * that is removed or changes its meaning needs a new `version`. A value that
 * is not known is `null`, never left out.
 */

// --- Messages ---------------------------------------------------------------

export const webhookEventTypeSchema = z.enum([
  "user.registered",
  "enrollment.created",
  "payment.completed",
  "course.completed",
  "certificate.issued",
]);
export type WebhookEventType = z.output<typeof webhookEventTypeSchema>;
export const WEBHOOK_EVENT_TYPES = webhookEventTypeSchema.options;

/** `email` and `phone` are null when the webhook does not send them. */
const userSchema = z.strictObject({
  id: z.uuid(),
  name: z.string().nullable(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
});

const courseSchema = z.strictObject({
  id: z.uuid(),
  title: z.string().nullable(),
  slug: z.string().nullable(),
  url: z.string().nullable(),
});

const orderSchema = z.strictObject({ id: z.uuid(), number: z.string() });

export const webhookDataSchemas = {
  "user.registered": z.strictObject({
    user: userSchema,
    source: z.enum(["self_signup", "google", "github", "added_by_staff"]),
  }),
  "enrollment.created": z.strictObject({
    user: userSchema,
    course: courseSchema,
    enrollment: z.strictObject({
      id: z.uuid(),
      /**
       * `reactivated`: they had the course before, and it had ended.
       * `upgraded`: they had some sections of it, and now have all of it.
       */
      kind: z.enum(["new", "reactivated", "upgraded"]),
      /** How they got it, such as `direct_purchase` or `admin_grant`. */
      source: z.string(),
      startsAt: z.iso.datetime(),
      /** Null: for life. */
      endsAt: z.iso.datetime().nullable(),
      /** False when only `sections` are open to them. */
      wholeCourse: z.boolean(),
      /** Titles; empty for the whole course. */
      sections: z.array(z.string()),
    }),
    order: orderSchema.nullable(),
  }),
  "payment.completed": z.strictObject({
    user: userSchema,
    order: orderSchema,
    payment: z.strictObject({
      id: z.uuid(),
      /** In the currency's smallest unit: 49900 is ₹499.00. 0 for free. */
      amount: z.int().nonnegative(),
      /** The same as text, such as "499.00" (or "500" in yen). */
      amountDecimal: z.string(),
      currency: z.string().length(3),
      provider: z.string(),
      items: z.array(z.strictObject({ type: z.string(), title: z.string() })),
    }),
  }),
  "course.completed": z.strictObject({
    user: userSchema,
    course: courseSchema,
    completedAt: z.iso.datetime(),
  }),
  "certificate.issued": z.strictObject({
    user: userSchema,
    course: courseSchema,
    certificate: z.strictObject({
      id: z.uuid(),
      code: z.string(),
      verifyUrl: z.string(),
      /** The calendar date printed on it. */
      issuedOn: z.iso.date(),
      nameOnCertificate: z.string(),
    }),
  }),
} satisfies Record<WebhookEventType, z.ZodType>;

export type WebhookData = {
  [Type in WebhookEventType]: z.output<(typeof webhookDataSchemas)[Type]>;
};

function messageSchemaFor<Type extends WebhookEventType>(type: Type) {
  return z.strictObject({
    /** The same on every retry and resend: receivers skip one they know. */
    id: z.string().regex(/^evt_[0-9a-f]{32}$/u),
    type: z.literal(type),
    version: z.literal(1),
    occurredAt: z.iso.datetime(),
    test: z.boolean(),
    academy: z.strictObject({ name: z.string(), url: z.string() }),
    data: webhookDataSchemas[type],
  });
}

export const webhookMessageSchema = z.discriminatedUnion("type", [
  messageSchemaFor("user.registered"),
  messageSchemaFor("enrollment.created"),
  messageSchemaFor("payment.completed"),
  messageSchemaFor("course.completed"),
  messageSchemaFor("certificate.issued"),
]);
export type WebhookMessage = z.output<typeof webhookMessageSchema>;

/** An amount as text, right for currencies without decimals. */
export function webhookAmountDecimal(amount: number, currency: string): string {
  const perMajor = minorUnitsPerMajor(currency);
  if (perMajor === 1) return String(amount);
  const rest = String(amount % perMajor).padStart(2, "0");
  return `${Math.floor(amount / perMajor)}.${rest}`;
}

const EXAMPLE_USER = {
  id: "7b0c1c52-3a5e-4c0e-9a39-0d6f4f2b8a11",
  name: "Asha Example",
  email: "asha@example.com",
  phone: "+910000000000",
};

/** A made-up message's `data`, for tests of a webhook and for the guides. */
export function webhookExampleData(siteUrl: string): WebhookData {
  const course = {
    id: "2f4d8f0a-6a0b-4d7f-8f0e-5a1d3c9b7e22",
    title: "Example course",
    slug: "example-course",
    url: `${siteUrl}/courses/example-course/overview`,
  };
  const order = {
    id: "c1a7e6d4-90b2-4f3c-a1d8-6e5f4b3a2c33",
    number: "ORD-EXAMPLE-1",
  };
  return {
    "user.registered": { user: EXAMPLE_USER, source: "self_signup" },
    "enrollment.created": {
      user: EXAMPLE_USER,
      course,
      enrollment: {
        id: "e5b9d3f7-1c2a-4b6d-8e4f-7a6b5c4d3e44",
        kind: "new",
        source: "direct_purchase",
        startsAt: "2026-12-29T10:15:30.000Z",
        endsAt: null,
        wholeCourse: true,
        sections: [],
      },
      order,
    },
    "payment.completed": {
      user: EXAMPLE_USER,
      order,
      payment: {
        id: "a9c8b7d6-5e4f-4a3b-9c2d-1e0f9a8b7c55",
        amount: 49900,
        amountDecimal: "499.00",
        currency: "INR",
        provider: "razorpay",
        items: [{ type: "course", title: "Example course" }],
      },
    },
    "course.completed": {
      user: EXAMPLE_USER,
      course,
      completedAt: "2026-12-29T10:15:30.000Z",
    },
    "certificate.issued": {
      user: EXAMPLE_USER,
      course,
      certificate: {
        id: "f1e2d3c4-b5a6-4798-8a9b-0c1d2e3f4a66",
        code: "EXAMPLE0CODE0000",
        verifyUrl: `${siteUrl}/verify/EXAMPLE0CODE0000`,
        issuedOn: "2026-12-29",
        nameOnCertificate: "Asha Example",
      },
    },
  };
}

// --- Managing webhooks ------------------------------------------------------

export const WEBHOOK_ENDPOINT_LIMIT = 20;
export const WEBHOOK_ADDRESS_MAX_LENGTH = 2048;
export const WEBHOOK_RESEND_LIMIT = 1000;

export const webhookEndpointStateSchema = z
  .enum(["on", "off", "held"])
  .describe(
    "`off`: staff turned it off, new events are not collected. `held`: VeoLMS stopped sending after failures, new events are still collected.",
  );

export const webhookHoldReasonSchema = z
  .enum(["failing", "gone", "secret_unreadable"])
  .describe(
    "`failing`: 5 days without a success. `gone`: the receiver answered 410. `secret_unreadable`: the secret or address cannot be decrypted.",
  );

/** Never holds the address: only its host. */
export const webhookEndpointSummarySchema = z.object({
  id: z.uuid(),
  name: z.string(),
  host: z.string(),
  eventTypes: z.array(webhookEventTypeSchema),
  sendContactDetails: z.boolean(),
  state: webhookEndpointStateSchema,
  holdReason: webhookHoldReasonSchema.nullable(),
  /** While it rests after failures: when the next message is tried. */
  restingUntil: z.iso.datetime().nullable(),
  /** The first failure since the last success. */
  failingSince: z.iso.datetime().nullable(),
  lastSuccessAt: z.iso.datetime().nullable(),
  waitingCount: z.int(),
  /** Failed for good, and not sent since. */
  failedCount: z.int(),
  createdAt: z.iso.datetime(),
});
export type WebhookEndpointSummary = z.output<
  typeof webhookEndpointSummarySchema
>;

export const webhookEndpointListSchema = z.object({
  webhooks: z.array(webhookEndpointSummarySchema),
  /** False when the server's operator switched webhooks off. */
  enabled: z.boolean(),
});
export type WebhookEndpointList = z.output<typeof webhookEndpointListSchema>;

export const webhookEndpointSchema = webhookEndpointSummarySchema.extend({
  /** Null when it can no longer be decrypted: enter it again. */
  address: z.string().nullable(),
  /** While a renewed secret's old one still signs too. */
  previousSecretEndsAt: z.iso.datetime().nullable(),
});
export type WebhookEndpoint = z.output<typeof webhookEndpointSchema>;

/** The secret is shown once: when it is made or renewed. */
export const webhookEndpointWithSecretSchema = webhookEndpointSchema.extend({
  secret: z.string(),
});
export type WebhookEndpointWithSecret = z.output<
  typeof webhookEndpointWithSecretSchema
>;

const endpointFields = {
  name: z.string().trim().min(1, "Give it a name.").max(80),
  address: z
    .string()
    .trim()
    .min(1, "Paste the address to send to.")
    .max(WEBHOOK_ADDRESS_MAX_LENGTH, "This address is too long."),
  eventTypes: z
    .array(webhookEventTypeSchema)
    .min(1, "Choose at least one event.")
    .transform((types) => [...new Set(types)]),
  sendContactDetails: z.boolean(),
};

export const createWebhookEndpointRequestSchema =
  z.strictObject(endpointFields);
export type CreateWebhookEndpointRequest = z.output<
  typeof createWebhookEndpointRequestSchema
>;

export const updateWebhookEndpointRequestSchema = z
  .strictObject(endpointFields)
  .partial();
export type UpdateWebhookEndpointRequest = z.output<
  typeof updateWebhookEndpointRequestSchema
>;

export const turnOnWebhookRequestSchema = z.strictObject({
  waiting: z
    .enum(["send", "skip"])
    .describe("What happens to the messages that wait."),
});
export type TurnOnWebhookRequest = z.output<typeof turnOnWebhookRequestSchema>;

// --- The log ----------------------------------------------------------------

export const webhookDeliveryStatusSchema = z.enum([
  "waiting",
  "sending",
  "delivered",
  "failed",
  "cancelled",
]);
export type WebhookDeliveryStatus = z.output<
  typeof webhookDeliveryStatusSchema
>;

export const webhookFailureSchema = z
  .enum([
    "status",
    "redirect",
    "timeout",
    "unknown_host",
    "blocked_address",
    "certificate",
    "connection",
  ])
  .describe(
    "Why a try failed. `status`: the receiver answered with something other than 2xx.",
  );
export type WebhookFailure = z.output<typeof webhookFailureSchema>;

export const webhookAttemptSchema = z.object({
  id: z.uuid(),
  startedAt: z.iso.datetime(),
  durationMs: z.int(),
  responseStatus: z.int().nullable(),
  /** Null when it was delivered. */
  failure: webhookFailureSchema.nullable(),
  /** The start of what the receiver answered, as plain text. */
  responseText: z.string().nullable(),
  sentContactDetails: z.boolean(),
});
export type WebhookAttempt = z.output<typeof webhookAttemptSchema>;

export const webhookDeliverySummarySchema = z.object({
  id: z.uuid(),
  eventId: z.string(),
  eventType: webhookEventTypeSchema,
  reason: z.enum(["event", "resend", "test"]),
  status: webhookDeliveryStatusSchema,
  /** Every request made, trial messages included. */
  attemptCount: z.int(),
  /** Null unless it waits. */
  nextTryAt: z.iso.datetime().nullable(),
  responseStatus: z.int().nullable(),
  failure: webhookFailureSchema.nullable(),
  createdAt: z.iso.datetime(),
});
export type WebhookDeliverySummary = z.output<
  typeof webhookDeliverySummarySchema
>;

export const webhookDeliveryListQuerySchema = z.object({
  status: webhookDeliveryStatusSchema.optional(),
  type: webhookEventTypeSchema.optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
export type WebhookDeliveryListQuery = z.output<
  typeof webhookDeliveryListQuerySchema
>;

export const webhookDeliveryListSchema = z.object({
  deliveries: z.array(webhookDeliverySummarySchema),
  nextCursor: z.string().nullable(),
});
export type WebhookDeliveryList = z.output<typeof webhookDeliveryListSchema>;

export const webhookDeliverySchema = webhookDeliverySummarySchema.extend({
  endpointId: z.uuid(),
  /** Exactly the text that is sent now, or was sent last. */
  message: z.string(),
  attempts: z.array(webhookAttemptSchema),
});
export type WebhookDelivery = z.output<typeof webhookDeliverySchema>;

export const testWebhookRequestSchema = z.strictObject({
  type: webhookEventTypeSchema,
});
export type TestWebhookRequest = z.output<typeof testWebhookRequestSchema>;

export const resendFailedWebhooksRequestSchema = z
  .strictObject({
    from: z.iso.datetime(),
    to: z.iso.datetime(),
  })
  .refine((period) => period.from <= period.to, {
    message: "The period must start before it ends.",
  });
export type ResendFailedWebhooksRequest = z.output<
  typeof resendFailedWebhooksRequestSchema
>;

export const resendFailedWebhooksResultSchema = z.object({
  queued: z.int(),
  /** More than one request queues are left: ask again for the rest. */
  more: z.boolean(),
});
export type ResendFailedWebhooksResult = z.output<
  typeof resendFailedWebhooksResultSchema
>;

export const webhookEventTypeInfoSchema = z.object({
  type: webhookEventTypeSchema,
  name: z.string(),
  description: z.string(),
  /** A whole example message. */
  example: z.string(),
});
export const webhookEventTypeListSchema = z.object({
  types: z.array(webhookEventTypeInfoSchema),
});
export type WebhookEventTypeInfo = z.output<typeof webhookEventTypeInfoSchema>;
export type WebhookEventTypeList = z.output<typeof webhookEventTypeListSchema>;

/** The short names the page shows. */
export const WEBHOOK_EVENT_LABELS: Readonly<
  Record<WebhookEventType, { name: string; description: string }>
> = {
  "user.registered": {
    name: "New student",
    description: "Someone creates an account.",
  },
  "enrollment.created": {
    name: "Course access",
    description: "A student gets a course, or the rest of one.",
  },
  "payment.completed": {
    name: "Payment",
    description: "An order is paid.",
  },
  "course.completed": {
    name: "Course finished",
    description: "A student finishes every lesson of a course.",
  },
  "certificate.issued": {
    name: "Certificate",
    description: "A student gets a certificate.",
  },
};
