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
  /** The website it is known by, when checked ("Checked: from claude.ai"). */
  checkedFrom: z.string().nullable(),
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

/** Every live connection, for admins: whose it is, and what it may do. */
export const allAiConnectionsResponseSchema = z.object({
  connections: z.array(
    aiConnectionSchema.extend({
      staff: z.object({ id: z.uuid(), name: z.string() }),
    }),
  ),
});
export type AllAiConnectionsResponse = z.infer<
  typeof allAiConnectionsResponseSchema
>;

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

/** What an AI app asks for when its person signs in with the browser. */
const consentAsk = {
  clientId: z.string().min(1).max(2048),
  redirectUri: z.string().min(1).max(2048),
  /** SHA-256 of the app's secret for this sign-in (PKCE). */
  codeChallenge: z.string().regex(/^[\w-]{43}$/u),
  codeChallengeMethod: z.literal("S256"),
  /** Space between them; left out, the app asks for everything. */
  scope: z.string().max(500).optional(),
  resource: z.string().max(2048).optional(),
  /** The app's own note, handed back unchanged. */
  state: z.string().max(4096).optional(),
};
export const aiConsentPreviewRequestSchema = z.strictObject(consentAsk);
export type AiConsentPreviewRequest = z.output<
  typeof aiConsentPreviewRequestSchema
>;

export const aiConsentPreviewResponseSchema = z.object({
  /** The app's own claim. */
  appName: z.string(),
  returnHost: z.string(),
  checked: z.boolean(),
  /** The website it is known by, when checked. */
  checkedFrom: z.string().nullable(),
  /** It goes back to an app on this computer, not to a website. */
  onThisComputer: z.boolean(),
  scopes: z.array(aiConnectionScopeSchema),
  eligibility: z.enum(["ok", "not_staff", "needs_mfa", "switched_off"]),
});
export type AiConsentPreviewResponse = z.infer<
  typeof aiConsentPreviewResponseSchema
>;

export const aiConsentRequestSchema = z
  .strictObject({
    ...consentAsk,
    allow: z.boolean(),
    write: z.boolean(),
    confirm: z.boolean(),
    proof: freshProofSchema.optional(),
  })
  .refine((body) => !body.allow || body.proof !== undefined, {
    message: "Prove it is you with a code or your passkey.",
    path: ["proof"],
  });
export type AiConsentRequest = z.output<typeof aiConsentRequestSchema>;

/** Where the browser goes next: back to the app. */
export const aiConsentResponseSchema = z.object({ redirectTo: z.string() });
export type AiConsentResponse = z.infer<typeof aiConsentResponseSchema>;

/** What an AI app sends to `/oauth/*`; the standards fix these names. More
 * fields may come and are ignored. */
export const aiAppRegisterRequestSchema = z.object({
  client_name: z.string().trim().min(1).catch("An AI app"),
  redirect_uris: z.array(z.string().max(2048)).min(1).max(10),
});
const oauthValue = z.string().min(1).max(2048);
export const aiAppTokenRequestSchema = z.discriminatedUnion("grant_type", [
  z.object({
    grant_type: z.literal("authorization_code"),
    code: oauthValue,
    client_id: oauthValue,
    redirect_uri: oauthValue,
    code_verifier: oauthValue,
    resource: oauthValue.optional(),
  }),
  z.object({
    grant_type: z.literal("refresh_token"),
    refresh_token: oauthValue,
    client_id: oauthValue,
    resource: oauthValue.optional(),
  }),
]);
export type AiAppTokenRequest = z.output<typeof aiAppTokenRequestSchema>;
export const aiAppRevokeRequestSchema = z.object({ token: oauthValue });
