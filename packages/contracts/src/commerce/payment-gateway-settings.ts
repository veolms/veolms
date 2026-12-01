import { z } from "zod";
import { paymentProviderSchema } from "./payment.ts";

/**
 * Platform → Payments: the gateways payments are taken through, and which
 * one takes the payments of each region. Keys are only ever sent in; nothing
 * here carries one back.
 */

export const paymentGatewayModeSchema = z.enum(["test", "live"]);
export type PaymentGatewayMode = z.infer<typeof paymentGatewayModeSchema>;

export const paymentGatewayStatusSchema = z.strictObject({
  provider: paymentProviderSchema,
  /** Whether payments can be taken through it. */
  connected: z.boolean(),
  /**
   * Where its keys are kept: the server's settings, or connected here by
   * the academy.
   */
  keysFrom: z.enum(["server", "academy"]),
  mode: paymentGatewayModeSchema.nullable(),
  /** The account, masked ("rzp_live••••1a2B"); null when not connected. */
  account: z.string().nullable(),
  connectedBy: z.string().nullable(),
  connectedAt: z.string().nullable(),
  /** The address the gateway is to send its notices to, where it needs one. */
  webhookUrl: z.string().nullable(),
});
export type PaymentGatewayStatus = z.infer<typeof paymentGatewayStatusSchema>;

/** Null: the server's own rule picks the gateway, as without a choice. */
export const paymentGatewayRoutingSchema = z.strictObject({
  domestic: paymentProviderSchema.nullable(),
  international: paymentProviderSchema.nullable(),
});
export type PaymentGatewayRouting = z.infer<typeof paymentGatewayRoutingSchema>;

export const paymentGatewaySettingsSchema = z.strictObject({
  gateways: z.array(paymentGatewayStatusSchema),
  routing: paymentGatewayRoutingSchema,
  /** What the server's own rule picks, where nothing is chosen. */
  defaults: z.strictObject({
    domestic: paymentProviderSchema,
    international: paymentProviderSchema,
  }),
  /**
   * Whether payments may be given to a gateway connected with test keys.
   * Not on a live site: anyone could pay with a test card.
   */
  testGatewaysAllowed: z.boolean(),
  /** Whether keys can be stored safely on this server. */
  keysCanBeStored: z.boolean(),
});
export type PaymentGatewaySettings = z.infer<
  typeof paymentGatewaySettingsSchema
>;

/** A key id as PayGlocal names one, the first part of a key file's name. */
const keyIdSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9-]{4,100}$/u, "This does not look like a key ID.");
const pemSchema = z
  .string()
  .trim()
  .min(1, "Paste the key.")
  .max(10_000, "This is too long for a key.");

const merchantIdSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_-]{3,60}$/u, "This does not look like a Merchant ID.");

export const connectPayGlocalRequestSchema = z.strictObject({
  mode: paymentGatewayModeSchema,
  merchantId: merchantIdSchema,
  publicKeyId: keyIdSchema,
  publicKey: pemSchema,
  privateKeyId: keyIdSchema,
  privateKey: pemSchema,
  /** The merchant the private key's file names, where it is another one. */
  privateKeyMerchantId: merchantIdSchema.optional(),
  /** The address this page reaches the API at; buyers come back through it. */
  apiBaseUrl: z.url().max(300),
});
export type ConnectPayGlocalRequest = z.infer<
  typeof connectPayGlocalRequestSchema
>;

export const checkPaymentGatewayResponseSchema = z.strictObject({
  result: z.enum(["ok", "rejected", "unreachable"]),
});
export type CheckPaymentGatewayResponse = z.infer<
  typeof checkPaymentGatewayResponseSchema
>;
