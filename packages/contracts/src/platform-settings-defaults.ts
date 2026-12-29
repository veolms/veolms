/**
 * The academy-wide settings an administrator manages on the Platform page,
 * and what applies before anything is saved. Kept free of dependencies (no
 * zod) so the web app's startup code can read the defaults without loading
 * the schemas; `platform-settings.ts` validates the same shapes.
 */

export const PLATFORM_DISPLAY_MODES = ["light", "dark", "device"] as const;
export type PlatformDisplayMode = (typeof PLATFORM_DISPLAY_MODES)[number];

export interface PlatformAppearanceSettings {
  /**
   * What everyone sees until they pick their own in Settings: light, dark,
   * or whatever their device is set to.
   */
  defaultDisplayMode: PlatformDisplayMode;
  /**
   * The colour theme everyone sees until they pick their own. One of the web
   * app's theme ids; an id it does not know falls back to its first theme.
   */
  defaultColorTheme: string;
  /**
   * The video player theme everyone sees until they pick their own in the
   * player's settings. A player theme id; an id the web app does not have
   * (a plugin theme that is not installed) plays as YouTube.
   */
  defaultVideoPlayerTheme: string;
}

export interface PlatformSecuritySettings {
  /** Enrolling in a course, free or paid, needs a verified mobile number. */
  requireVerifiedPhoneForEnrollment: boolean;
  /**
   * How many devices a student may be signed in on at once; null for no
   * limit. Signing in on one more asks them to sign one of the others out
   * first. Staff are not limited.
   */
  maxDevicesPerStudent: number | null;
  /**
   * How many devices a student may play video on at once; null for no limit.
   * The most recent play wins; the others pause within one sync interval (~1 minute) and show a
   * notice. Staff are never limited.
   */
  maxSimultaneousStreams: number | null;
}

/** What a student's device limit is until an admin changes it. */
export const DEFAULT_MAX_DEVICES_PER_STUDENT = 3;
/** The device limits an admin may set. */
export const MIN_MAX_DEVICES_PER_STUDENT = 1;
export const MAX_MAX_DEVICES_PER_STUDENT = 20;

/** How many simultaneous streams a student may have until an admin changes it. */
export const DEFAULT_MAX_SIMULTANEOUS_STREAMS = 1;
/** The stream limits an admin may set. */
export const MIN_MAX_SIMULTANEOUS_STREAMS = 1;
export const MAX_MAX_SIMULTANEOUS_STREAMS = 5;

/** Default GST rate applied when GST is enabled on the academy's invoices. */
export const DEFAULT_INVOICE_GST_RATE_PERCENT = 18;

/**
 * What the academy prints on the invoices its students download. Empty text
 * leaves that line off the invoice; an empty company name prints the
 * academy's name.
 */
export interface PlatformInvoiceSettings {
  /** The seller's legal name, e.g. "ACME LEARNING LLP". */
  companyName: string;
  /** The registered address, as it should read on the invoice. */
  address: string;
  /** Whether GST details and tax breakdowns appear on invoices. */
  gstEnabled: boolean;
  /** Default GST rate (%) used when GST is enabled on invoices. */
  gstRatePercent: number;
  /** The GST registration number, when the seller has one. */
  gstin: string;
  email: string;
  phone: string;
  /**
   * Starts every invoice number: "<prefix>/<year>/<running number>". A
   * change applies to invoices issued from then on; issued numbers keep the
   * prefix they were given.
   */
  numberPrefix: string;
  /** Under "For <company name>" at the foot of the invoice. */
  signatoryLabel: string;
  /** The last line of the invoice. */
  footerNote: string;
  /** Print the academy's logo (General tab) above the company name. */
  showLogo: boolean;
  /**
   * A logo for the invoice only, printed instead of the General tab's one.
   * The emails are dark and the invoice is white, so a logo with light text
   * for the emails needs a dark-text version here. Null prints the General
   * tab's logo. Set by its own upload, never by a settings save.
   */
  logoUrl: string | null;
}

/**
 * The learning rules an administrator sets. A day counts towards a learner's
 * streak when the time credited reaches this percentage of the goal that was
 * in force when the day began.
 */
export interface PlatformLearningSettings {
  /** 1-100; the default is 80. */
  streakThresholdPercent: number;
}

export interface PlatformSettings {
  appearance: PlatformAppearanceSettings;
  security: PlatformSecuritySettings;
  invoice: PlatformInvoiceSettings;
  learning: PlatformLearningSettings;
}

/**
 * What every visitor's browser is sent. The invoice details are left out,
 * except the email and company name `academy` carries.
 */
export type PublicPlatformSettings = Omit<PlatformSettings, "invoice"> & {
  /**
   * How phone codes reach people, so the sign-in screen can name it:
   * "whatsapp" for every number, "sms" for every number, or "mixed" (India
   * by SMS, other countries on WhatsApp). Absent from older servers.
   */
  phoneCodes?: "whatsapp" | "sms" | "mixed";
  /**
   * The academy as its pages present it. Absent from older servers, null when
   * it could not be read.
   */
  academy?: PublicAcademyBrand | null;
};

export interface PublicAcademyBrand {
  name: string;
  logoUrl: string | null;
  /** The email printed on invoices (Platform > Invoice), if any. */
  supportEmail: string | null;
  /** The company name on invoices, shown in the public footer, if any. */
  companyName: string | null;
  /**
   * A site set up before academies had their own branding: what is not set
   * shows as it did then (`LEGACY_BRAND`), until the owner turns that off.
   */
  legacyBrand: boolean;
}

export const DEFAULT_PLATFORM_INVOICE_SETTINGS: PlatformInvoiceSettings = {
  companyName: "",
  address: "",
  gstEnabled: false,
  gstRatePercent: DEFAULT_INVOICE_GST_RATE_PERCENT,
  gstin: "",
  email: "",
  phone: "",
  numberPrefix: "INV",
  signatoryLabel: "Authorised signatory",
  footerNote:
    "This is computer generated receipt and does not require physical signature",
  showLogo: true,
  logoUrl: null,
};

export const DEFAULT_PLATFORM_APPEARANCE_SETTINGS: PlatformAppearanceSettings =
  {
    defaultDisplayMode: "dark",
    defaultColorTheme: "ocean",
    defaultVideoPlayerTheme: "veo-player",
  };

/** The threshold a day uses until an admin changes it. */
export const DEFAULT_PLATFORM_LEARNING_SETTINGS: PlatformLearningSettings = {
  streakThresholdPercent: 80,
};
