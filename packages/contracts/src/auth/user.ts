import { z } from "zod";
import { emailInput } from "./email-input.ts";
import {
  PUBLIC_PROFILE_USERNAME_MAX_LENGTH,
  PUBLIC_PROFILE_USERNAME_MIN_LENGTH,
  PUBLIC_PROFILE_USERNAME_PATTERN,
} from "./username-rules.ts";

export const otpSendRequestSchema = z
  .object({
    email: emailInput("Invalid email address")
      .meta({ example: "ada@example.com" })
      .optional(),
    phoneNo: z
      .string()
      .min(8, "Phone number is too short")
      .meta({ example: "+15551234567" })
      .optional(),
    // "sign_in": the code is only for getting into an existing account, so
    // a number that is not an account's confirmed number is refused instead
    // of being sent a sign-up code.
    intent: z.enum(["sign_in"]).optional(),
  })
  .refine((data) => data.email || data.phoneNo, {
    message: "Either email or phone number must be provided",
    path: ["email"],
  });

export const otpVerifyRequestSchema = z
  .object({
    email: emailInput().meta({ example: "ada@example.com" }).optional(),
    phoneNo: z.string().meta({ example: "+15551234567" }).optional(),
    code: z
      .string()
      .length(6, "Code must be exactly 6 digits")
      .regex(/^\d+$/, "Code must contain only digits")
      .meta({ example: "123456" }),
  })
  .refine((data) => data.email || data.phoneNo, {
    message: "Either email or phone number must be provided",
    path: ["email"],
  });

// An international number is at most "+" and 15 digits: 16 characters. That
// is what first-admin setup and the code service accept, and what the
// responses allow for a stored number; capped at 15 here, a 15-digit number
// entered at setup could never be confirmed from the profile.
export const phoneNumberSchema = z
  .string()
  .trim()
  .min(8, "Phone number is too short")
  .max(16, "Phone number is too long")
  .regex(
    /^\+?[0-9\s().-]+$/,
    "Phone number can contain digits, spaces, and + ( ) - only",
  )
  .meta({ example: "+15551234567" });

export const phoneVerificationSendRequestSchema = z.object({
  phoneNo: phoneNumberSchema,
});

export const phoneCodeStatusQuerySchema = z.object({
  phoneNo: phoneNumberSchema,
});

/**
 * How the newest WhatsApp code sent to this number for the signed-in account
 * is doing. "none": no WhatsApp code in the code's lifetime (an SMS code, or
 * none at all). "pending": handed to WhatsApp, no word back yet.
 */
export const phoneCodeStatusResponseSchema = z.object({
  status: z.enum(["none", "pending", "sent", "delivered", "read", "failed"]),
  /** Why it failed, when it did. */
  failure: z.enum(["not_on_whatsapp", "other"]).nullable(),
});

/**
 * True when the screen said that going on means agreeing to offers and course
 * updates on WhatsApp. Left out by screens that don't say so.
 */
const agreesToWhatsAppOffersSchema = z.boolean().optional();

export const phoneVerificationVerifyRequestSchema = z.object({
  phoneNo: phoneNumberSchema,
  agreesToWhatsAppOffers: agreesToWhatsAppOffersSchema,
  code: z
    .string()
    .length(6, "Code must be exactly 6 digits")
    .regex(/^\d+$/, "Code must contain only digits")
    .meta({ example: "123456" }),
});

export const emailVerificationSendRequestSchema = z.strictObject({});

export const emailVerificationVerifyRequestSchema = z.strictObject({
  code: z
    .string()
    .length(6, "Code must be exactly 6 digits")
    .regex(/^\d+$/, "Code must contain only digits")
    .meta({ example: "123456" }),
});

export const registerRequestSchema = z
  .object({
    email: emailInput("Invalid email address")
      .meta({ example: "ada@example.com" })
      .optional(),
    phoneNo: z
      .string()
      .min(8, "Phone number is too short")
      .meta({ example: "+15551234567" })
      .optional(),
    code: z
      .string()
      .length(6, "Code must be exactly 6 digits")
      .regex(/^\d+$/, "Code must contain only digits")
      .meta({ example: "123456" })
      .optional(),
    emailCode: z
      .string()
      .length(6, "Code must be exactly 6 digits")
      .regex(/^\d+$/, "Code must contain only digits")
      .meta({ example: "123456" })
      .optional(),
    phoneCode: z
      .string()
      .length(6, "Code must be exactly 6 digits")
      .regex(/^\d+$/, "Code must contain only digits")
      .meta({ example: "123456" })
      .optional(),
    username: z
      .string()
      .min(3, "Username must be at least 3 characters")
      .max(30, "Username is too long")
      .regex(
        /^[a-zA-Z0-9_]+$/,
        "Username must contain only letters, numbers, and underscores",
      )
      .toLowerCase()
      .meta({ example: "ada_lovelace" }),
    displayName: z
      .string()
      .min(1, "Display name is required")
      .max(100)
      .meta({ example: "Ada Lovelace" }),
    agreesToWhatsAppOffers: agreesToWhatsAppOffersSchema,
  })
  .refine((data) => data.email || data.phoneNo, {
    message: "Either email or phone number must be provided",
    path: ["email"],
  })
  .refine(
    (data) =>
      data.email && data.phoneNo
        ? Boolean(data.emailCode && data.phoneCode)
        : Boolean(data.code),
    {
      message:
        "A code is required, or both emailCode and phoneCode are required when both channels are provided",
      path: ["code"],
    },
  );

export {
  authMenuNodeSchema,
  authMenuPermissionSchema,
  type AuthMenuNode,
  type AuthMenuPermission,
} from "../navigation.ts";

export const avatarImageVariantSchema = z.strictObject({
  url: z.string().min(1).max(3_000),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
});

export type AvatarImageVariant = z.output<typeof avatarImageVariantSchema>;

const profileFieldSchemas = {
  avatarDataUrl: z.string().max(3_000_000).nullable().optional(),
  bio: z.string().max(160).nullable().optional(),
  emailPublic: z.boolean().optional(),
  mobilePublic: z.boolean().optional(),
  linkedinUrl: z.string().max(500).nullable().optional(),
  linkedinPublic: z.boolean().optional(),
  githubUrl: z.string().max(500).nullable().optional(),
  githubPublic: z.boolean().optional(),
  websiteUrl: z.string().max(500).nullable().optional(),
  websitePublic: z.boolean().optional(),
};

const avatarResponseFields = {
  avatarSrcSet: z.array(avatarImageVariantSchema).default([]),
};

export const authUserSchema = z.object({
  id: z.uuid(),
  username: z.string().max(30),
  displayName: z.string().max(100),
  email: z.email().max(255).nullable(),
  phoneNo: z.string().max(16).nullable(),
  emailVerified: z.boolean().default(false),
  mobileVerified: z.boolean().default(false),
  roles: z.array(z.string().max(50)).default([]),
  /**
   * A shared test account (TEST_LOGIN_ACCOUNTS): it may leave any course it
   * is enrolled in, as an admin may.
   */
  isTestAccount: z.boolean().optional(),
  /**
   * A TA account: an admin manages its name, picture, email and sign-in;
   * its codes come by chat to the learner account it is linked to.
   */
  isTaAccount: z.boolean().optional(),
  /**
   * A developer's machine with LOCAL_ANY_COURSE_UNENROLL: every account may
   * leave any course it is enrolled in, as an admin may.
   */
  localAnyCourseUnenroll: z.boolean().optional(),
  ...avatarResponseFields,
  ...profileFieldSchemas,
});

export const userProfileResponseSchema = z.object({
  id: z.uuid(),
  username: z.string().max(30),
  displayName: z.string().max(100),
  email: z.email().max(255).nullable(),
  phoneNo: z.string().max(16).nullable(),
  emailVerified: z.boolean(),
  mobileVerified: z.boolean(),
  roles: z.array(z.string().max(50)),
  isTestAccount: z.boolean().optional(),
  isTaAccount: z.boolean().optional(),
  localAnyCourseUnenroll: z.boolean().optional(),
  ...avatarResponseFields,
  ...profileFieldSchemas,
  mfaVerified: z.boolean(),
  totpEnabled: z.boolean(),
  passkeyEnabled: z.boolean(),
  mfaMandatory: z.boolean(),
});

export const profileUpdateRequestSchema = z.strictObject({
  username: z
    .string()
    .min(3, "Username must be at least 3 characters")
    .max(30, "Username is too long")
    .regex(
      /^[a-zA-Z0-9._-]+$/,
      "Username must contain only letters, numbers, dots, underscores, and hyphens",
    )
    .toLowerCase()
    .optional(),
  displayName: z
    .string()
    .min(1, "Display name is required")
    .max(100)
    .optional(),
  ...profileFieldSchemas,
});

export const publicProfileUsernameParamsSchema = z.strictObject({
  username: z
    .string()
    .min(PUBLIC_PROFILE_USERNAME_MIN_LENGTH)
    .max(PUBLIC_PROFILE_USERNAME_MAX_LENGTH)
    .regex(PUBLIC_PROFILE_USERNAME_PATTERN)
    .toLowerCase(),
});

export const publicProfileResponseSchema = z.strictObject({
  id: z.uuid().optional(),
  username: z.string().min(3).max(30),
  displayName: z.string().min(1).max(100),
  avatarDataUrl: z.string().max(3_000_000).nullable(),
  avatarSrcSet: z.array(avatarImageVariantSchema),
  bio: z.string().max(160).nullable(),
  email: z.email().max(255).nullable(),
  phoneNo: z.string().max(16).nullable(),
  linkedinUrl: z.string().max(500).nullable(),
  githubUrl: z.string().max(500).nullable(),
  websiteUrl: z.string().max(500).nullable(),
  /** A team member's title ("Lead Engineer"), shown as a badge; null for others. */
  teamTitle: z.string().max(40).nullable().optional(),
});

/** The most names one `GET /auth/usernames/existing` checks. */
export const EXISTING_USERNAMES_MAX = 25;

/**
 * `GET /auth/usernames/existing?names=a,b`: which of these words are the
 * usernames of members (an "@name" in a post is marked only for those).
 * Words that cannot be usernames are dropped rather than refused.
 */
export const existingUsernamesQuerySchema = z.strictObject({
  names: z.string().max(EXISTING_USERNAMES_MAX * 31),
});

export const existingUsernamesResponseSchema = z.strictObject({
  /** The members among the names, lower-case. */
  usernames: z.array(z.string().min(3).max(30)),
});

/** The session may be absent when the client is visiting a public route. */
export const currentUserResponseSchema = userProfileResponseSchema.nullable();

export const creatorRegisterRequestSchema = z.object({
  name: z
    .string()
    .min(1, "Name is required")
    .max(100)
    .meta({ example: "Ada Lovelace" }),
  email: emailInput("Invalid email address").meta({
    example: "ada@example.com",
  }),
  phoneNo: z
    .string()
    .trim()
    .min(8)
    .max(32)
    .regex(
      /^\+?[0-9\s().-]+$/,
      "Phone number can contain digits, spaces, and + ( ) - only",
    )
    .meta({ example: "+15551234567" })
    .nullable()
    .optional(),
});

export const academyRequestSchema = z.object({
  // Left out, the academy takes the name the installer was given (ACADEMY_NAME).
  name: z.string().min(1).max(255).optional().meta({ example: "Acme Academy" }),
  logoUrl: z
    .url()
    .meta({ example: "https://cdn.example.com/logo.png" })
    .nullable()
    .optional(),
  customDomain: z
    .string()
    .max(255)
    .meta({ example: "learn.example.com" })
    .nullable()
    .optional(),
});

export const academyResponseSchema = z.object({
  id: z.uuid(),
  name: z.string().max(255),
  logoUrl: z.string().nullable(),
  customDomain: z.string().nullable(),
  setupCompleted: z.boolean(),
});

export const setupTokenRequestSchema = z.object({
  token: z.string().meta({ example: "veo_setup_token_123" }),
});

/**
 * The installer's link sends the setup key; the setup page sends the academy
 * name, authorised by its setup session.
 */
export const setupGoogleStartRequestSchema = z.object({
  token: z.string().optional(),
  academyName: z.string().trim().min(1).max(255).optional(),
});

/** The page the browser goes to, to sign in with Google through VeoLMS. */
export const setupGoogleStartResponseSchema = z.object({
  url: z.string(),
});

/** What the VeoLMS sign-in service adds when it sends the browser back. */
export const setupGoogleCallbackQuerySchema = z.object({
  state: z.string().min(1).max(600),
  ticket: z.string().min(1).max(600),
});

export const setupStorageProviderSchema = z.enum([
  "veolms_media",
  "s3",
  "gcs",
  "spaces",
  // Any other S3-compatible service: Cloudflare R2, Backblaze B2, MinIO.
  "other",
]);

export const setupStatusResponseSchema = z.object({
  setupCompleted: z.boolean(),
  /** This browser holds a valid setup session. */
  unlocked: z.boolean(),
  adminCreated: z.boolean(),
  academyName: z.string().max(255),
  idServiceAvailable: z.boolean(),
  storageConfigured: z.boolean(),
});

const setupStorageFields = z.object({
  provider: setupStorageProviderSchema,
  endpoint: z
    .string()
    .trim()
    .url()
    .regex(/^https?:\/\//i, "The endpoint must start with http:// or https://.")
    .optional(),
  region: z.string().trim().min(1).max(64),
  bucket: z
    .string()
    .trim()
    .regex(
      /^[a-z0-9][a-z0-9.-]{1,62}$/,
      "Bucket name must use lowercase letters, numbers, dots, and dashes.",
    ),
  accessKeyId: z.string().trim().min(1, "Access Key ID is required").max(255),
  secretAccessKey: z
    .string()
    .trim()
    .min(1, "Secret Access Key is required")
    .max(512),
});

export const setupStorageRequestSchema = setupStorageFields.refine(
  (data) => data.provider !== "other" || data.endpoint,
  { message: "Enter the storage endpoint address.", path: ["endpoint"] },
);

export const setupStorageResponseSchema = z.object({
  message: z.string(),
  provider: setupStorageProviderSchema,
  bucket: z.string(),
});

export type OtpSendRequest = z.input<typeof otpSendRequestSchema>;
export type OtpVerifyRequest = z.input<typeof otpVerifyRequestSchema>;
export type PhoneVerificationSendRequest = z.input<
  typeof phoneVerificationSendRequestSchema
>;
export type PhoneCodeStatusQuery = z.input<typeof phoneCodeStatusQuerySchema>;
export type PhoneCodeStatusResponse = z.output<
  typeof phoneCodeStatusResponseSchema
>;
export type PhoneVerificationVerifyRequest = z.input<
  typeof phoneVerificationVerifyRequestSchema
>;
export type EmailVerificationSendRequest = z.input<
  typeof emailVerificationSendRequestSchema
>;
export type EmailVerificationVerifyRequest = z.input<
  typeof emailVerificationVerifyRequestSchema
>;
export type RegisterRequest = z.input<typeof registerRequestSchema>;
export type AuthUser = z.output<typeof authUserSchema>;
export type UserProfileResponse = z.output<typeof userProfileResponseSchema>;
export type ProfileUpdateRequest = z.input<typeof profileUpdateRequestSchema>;
export type ExistingUsernamesQuery = z.input<
  typeof existingUsernamesQuerySchema
>;
export type ExistingUsernamesResponse = z.output<
  typeof existingUsernamesResponseSchema
>;
export type PublicProfileUsernameParams = z.input<
  typeof publicProfileUsernameParamsSchema
>;
export type PublicProfileResponse = z.output<
  typeof publicProfileResponseSchema
>;
export type CurrentUserResponse = z.output<typeof currentUserResponseSchema>;
export type CreatorRegisterRequest = z.input<
  typeof creatorRegisterRequestSchema
>;
export type AcademyRequest = z.input<typeof academyRequestSchema>;
export type AcademyResponse = z.output<typeof academyResponseSchema>;
export type SetupTokenRequest = z.input<typeof setupTokenRequestSchema>;
export type SetupGoogleStartRequest = z.input<
  typeof setupGoogleStartRequestSchema
>;
export type SetupGoogleCallbackQuery = z.input<
  typeof setupGoogleCallbackQuerySchema
>;
export type SetupStorageProvider = z.output<typeof setupStorageProviderSchema>;
export type SetupStatusResponse = z.output<typeof setupStatusResponseSchema>;
export type SetupStorageRequest = z.input<typeof setupStorageRequestSchema>;
export type SetupStorageResponse = z.output<typeof setupStorageResponseSchema>;
