import { z } from "zod";

/** The form of a player theme id (see `@veolms/video-player`). */
const PLAYER_THEME_ID_PATTERN = /^[a-z][a-z0-9-]{0,39}$/;
import {
  DEFAULT_PLATFORM_APPEARANCE_SETTINGS,
  MAX_MAX_DEVICES_PER_STUDENT,
  MAX_MAX_SIMULTANEOUS_STREAMS,
  MIN_MAX_DEVICES_PER_STUDENT,
  MIN_MAX_SIMULTANEOUS_STREAMS,
  PLATFORM_BRAND_ASSETS,
  PLATFORM_DISPLAY_MODES,
  type PlatformAppearanceSettings,
  type PlatformBrandingSettings,
  type PlatformInvoiceSettings,
  type PlatformLegalSettings,
  type PlatformSecuritySettings,
  type PlatformSettings,
  type PublicPlatformSettings,
} from "./platform-settings-defaults.ts";

export * from "./platform-settings-defaults.ts";

export const platformAppearanceSettingsSchema = z.strictObject({
  defaultDisplayMode: z
    .enum(PLATFORM_DISPLAY_MODES)
    .default(DEFAULT_PLATFORM_APPEARANCE_SETTINGS.defaultDisplayMode),
  // The theme list belongs to the web app; the API only checks the id's form.
  defaultColorTheme: z
    .string()
    .regex(/^[a-z][a-z0-9-]{0,39}$/, "Choose one of the colour themes")
    .default(DEFAULT_PLATFORM_APPEARANCE_SETTINGS.defaultColorTheme)
    .meta({ example: "ocean" }),
  // Player themes come from the web app and its plugins; the API only
  // checks the id's form.
  defaultVideoPlayerTheme: z
    .string()
    .regex(PLAYER_THEME_ID_PATTERN, "Choose one of the player themes")
    .default(DEFAULT_PLATFORM_APPEARANCE_SETTINGS.defaultVideoPlayerTheme)
    .meta({ example: "youtube" }),
}) satisfies z.ZodType<PlatformAppearanceSettings>;

export const platformSecuritySettingsSchema = z.strictObject({
  requireVerifiedPhoneForEnrollment: z.boolean(),
  maxDevicesPerStudent: z
    .number()
    .int()
    .min(MIN_MAX_DEVICES_PER_STUDENT)
    .max(MAX_MAX_DEVICES_PER_STUDENT)
    .nullable(),
  maxSimultaneousStreams: z
    .number()
    .int()
    .min(MIN_MAX_SIMULTANEOUS_STREAMS)
    .max(MAX_MAX_SIMULTANEOUS_STREAMS)
    .nullable(),
  googleSignInEnabled: z.boolean(),
}) satisfies z.ZodType<PlatformSecuritySettings>;

/** A GSTIN: state code, PAN, entity number, "Z", check character. */
const GSTIN_PATTERN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

/**
 * The invoice details, field by field. Every text field may be empty, which
 * leaves that line off the invoice.
 */
export const platformInvoiceSettingsSchema = z.strictObject({
  companyName: z.string().trim().max(120),
  address: z.string().trim().max(400),
  gstin: z
    .string()
    .trim()
    .toUpperCase()
    .refine(
      (value) => value === "" || GSTIN_PATTERN.test(value),
      "Enter a 15-character GSTIN, such as 29ABCDE1234F1Z5",
    ),
  email: z.union([z.literal(""), z.email("Enter an email address").max(254)]),
  phone: z
    .string()
    .trim()
    .max(30)
    .regex(/^[0-9+()\-\s]*$/, "Use digits, spaces, +, - and brackets only"),
  numberPrefix: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9-]{0,12}$/, "Use up to 12 letters, digits or hyphens")
    .meta({ example: "2e50" }),
  signatoryLabel: z.string().trim().max(60),
  footerNote: z.string().trim().max(200),
  showLogo: z.boolean(),
  logoUrl: z.url().nullable(),
}) satisfies z.ZodType<PlatformInvoiceSettings>;

/** The legal pages' details, field by field; any may be empty. */
export const platformLegalSettingsSchema = z.strictObject({
  companyName: z.string().trim().max(160),
  postalAddress: z.string().trim().max(500),
  contactEmail: z.union([
    z.literal(""),
    z.email("Enter an email address").max(254),
  ]),
  grievanceOfficer: z.string().trim().max(160),
}) satisfies z.ZodType<PlatformLegalSettings>;

/**
 * The website's artwork. Each address is one the server checked when it
 * was uploaded; none is set any other way.
 */
export const platformBrandingSettingsSchema = z.strictObject({
  logoLightUrl: z.url().nullable(),
  logoDarkUrl: z.url().nullable(),
  iconUrl: z.url().nullable(),
}) satisfies z.ZodType<PlatformBrandingSettings>;

/** Which piece of the website's artwork an upload is for. */
export const platformBrandAssetParamsSchema = z.strictObject({
  asset: z.enum(PLATFORM_BRAND_ASSETS, {
    message: "Choose logo-light, logo-dark or icon",
  }),
});
export type PlatformBrandAssetParams = z.infer<
  typeof platformBrandAssetParamsSchema
>;

export const platformSettingsSchema = z.strictObject({
  appearance: platformAppearanceSettingsSchema,
  security: platformSecuritySettingsSchema,
  branding: platformBrandingSettingsSchema,
  invoice: platformInvoiceSettingsSchema,
  legal: platformLegalSettingsSchema,
}) satisfies z.ZodType<PlatformSettings>;

export const platformSettingsResponseSchema = z.strictObject({
  settings: platformSettingsSchema,
  /** Null until an admin saves for the first time (the defaults apply). */
  updatedAt: z.string().nullable(),
});
export type PlatformSettingsResponse = z.infer<
  typeof platformSettingsResponseSchema
>;

/**
 * Changes one or more settings; what is left out keeps its saved value. Each
 * control on the Platform page saves on its own, as the Settings page does.
 */
export const updatePlatformSettingsRequestSchema = z
  .strictObject({
    appearance: z
      .strictObject({
        defaultDisplayMode: z.enum(PLATFORM_DISPLAY_MODES),
        defaultColorTheme: z
          .string()
          .regex(/^[a-z][a-z0-9-]{0,39}$/, "Choose one of the colour themes"),
        defaultVideoPlayerTheme: z
          .string()
          .regex(PLAYER_THEME_ID_PATTERN, "Choose one of the player themes"),
      })
      .partial()
      .optional(),
    security: platformSecuritySettingsSchema.partial().optional(),
    // The invoice logo is set by its own upload (an address the server
    // checked), never sent with the other details.
    invoice: platformInvoiceSettingsSchema
      .omit({ logoUrl: true })
      .partial()
      .optional(),
    legal: platformLegalSettingsSchema.partial().optional(),
  })
  .refine(
    (value) =>
      Object.keys(value.appearance ?? {}).length > 0 ||
      Object.keys(value.security ?? {}).length > 0 ||
      Object.keys(value.invoice ?? {}).length > 0 ||
      Object.keys(value.legal ?? {}).length > 0,
    "Nothing to change",
  );
export type UpdatePlatformSettingsRequest = z.input<
  typeof updatePlatformSettingsRequestSchema
>;

/**
 * What every visitor's browser needs before it shows a page: the default look,
 * the website's artwork and the student rules the screens follow. Nothing in
 * it is private; the invoice details are not part of it.
 */
export const publicPlatformSettingsResponseSchema = platformSettingsSchema.omit(
  { invoice: true, legal: true },
) satisfies z.ZodType<PublicPlatformSettings>;
export type PublicPlatformSettingsResponse = PublicPlatformSettings;

/**
 * The last "Rebuild all public pages" of the API process that answers: every
 * course page, lesson page and the home page built again and deployed.
 */
export const staticSiteRebuildStatusSchema = z.strictObject({
  status: z.enum(["idle", "queued", "running", "succeeded", "failed"]),
  message: z.string().nullable(),
  updatedAt: z.string(),
  runUrl: z.string().url().nullable(),
});
export type StaticSiteRebuildStatus = z.infer<
  typeof staticSiteRebuildStatusSchema
>;
z.globalRegistry.add(staticSiteRebuildStatusSchema, {
  id: "StaticSiteRebuildStatus",
});

/**
 * Whether learners can use Google sign-in on this academy, and why not when
 * they cannot. `enabled` is the academy's own setting; `available` also
 * counts the platform switch and whether the site has a Google client.
 */
export const googleSignInStatusResponseSchema = z.strictObject({
  enabled: z.boolean(),
  available: z.boolean(),
  reason: z
    .enum([
      "disabled_by_platform",
      "disabled_by_academy",
      "not_configured",
      "relay_not_configured",
    ])
    .nullable(),
  /** Learners who have connected a Google account. */
  linkedUsers: z.number().int().min(0),
});
export type GoogleSignInStatusResponse = z.infer<
  typeof googleSignInStatusResponseSchema
>;
z.globalRegistry.add(googleSignInStatusResponseSchema, {
  id: "GoogleSignInStatusResponse",
});
