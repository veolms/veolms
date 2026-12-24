import { z } from "zod";
import {
  passkeyLoginVerifyRequestSchema,
  totpVerifyRequestSchema,
} from "./auth/session.ts";
import {
  veoAiDoorSchema,
  veoAiToolKindSchema,
  veoAiToolOutcomeSchema,
} from "./veo-ai.ts";

/** What a connected AI app may do; reading is always part of it. */
export const AI_CONNECTION_SCOPES = [
  "procodrr.read",
  "procodrr.write",
  "procodrr.confirm",
] as const;
export const aiConnectionScopeSchema = z.enum(AI_CONNECTION_SCOPES);
export type AiConnectionScope = z.infer<typeof aiConnectionScopeSchema>;

/** One AI app a staff person connected, or one personal key of theirs. */
export const aiConnectionSchema = z.object({
  id: z.uuid(),
  /** What the app (or the person, for a key) calls it. */
  appName: z.string(),
  kind: z.enum(["oauth", "key"]),
  /** Known by its own website; anything else is shown as "Unverified". */
  checked: z.boolean(),
  /** Where the sign-in went back to; none for a key. */
  returnHost: z.string().nullable(),
  scopes: z.array(aiConnectionScopeSchema),
  createdAt: z.string(),
  lastUsedAt: z.string().nullable(),
  /** It ends then in any case, however much it is used. */
  endsAt: z.string(),
});
export type AiConnection = z.infer<typeof aiConnectionSchema>;

export const aiConnectionsResponseSchema = z.object({
  connections: z.array(aiConnectionSchema),
});
export type AiConnectionsResponse = z.infer<typeof aiConnectionsResponseSchema>;

export const aiConnectionParamsSchema = z.object({ id: z.uuid() });
export type AiConnectionParams = z.infer<typeof aiConnectionParamsSchema>;

export const aiConnectionCallsResponseSchema = z.object({
  calls: z.array(
    z.object({
      door: veoAiDoorSchema,
      action: z.string().nullable(),
      kind: veoAiToolKindSchema,
      outcome: veoAiToolOutcomeSchema,
      createdAt: z.string(),
    }),
  ),
});
export type AiConnectionCallsResponse = z.infer<
  typeof aiConnectionCallsResponseSchema
>;

export const aiConnectionRevokedResponseSchema = z.object({
  revoked: z.literal(true),
});

/** The person proves it is them, now: a code, or their passkey. */
export const freshProofSchema = z.discriminatedUnion("kind", [
  totpVerifyRequestSchema.extend({ kind: z.literal("code") }),
  passkeyLoginVerifyRequestSchema.extend({ kind: z.literal("passkey") }),
]);
export type FreshProof = z.infer<typeof freshProofSchema>;

/** Makes a personal key: it reads, and does more only when ticked. */
export const createAiKeyRequestSchema = z.strictObject({
  name: z.string().trim().min(1).max(60),
  write: z.boolean().default(false),
  confirm: z.boolean().default(false),
  proof: freshProofSchema,
});
export type CreateAiKeyRequest = z.output<typeof createAiKeyRequestSchema>;

export const createAiKeyResponseSchema = z.object({
  /** Shown this once; only its hash is kept. */
  key: z.string(),
  connection: aiConnectionSchema,
});
export type CreateAiKeyResponse = z.infer<typeof createAiKeyResponseSchema>;
