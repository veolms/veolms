/**
 * The settings that name and address the site: its name in emails and on
 * passkeys, the address its links point to, the sender of its emails, and
 * the passkey domain.
 *
 * Read them through `siteSettings(config)` rather than from the config
 * directly. By default they are the configured values (ACADEMY_NAME,
 * WEB_URL, EMAIL_FROM, RP_ID, WEBAUTHN_RP_IDS, WEBAUTHN_ORIGINS). A
 * deployment that serves the same code under several names sets a provider
 * with `setSiteSettingsProvider`, read at the moment a setting is needed
 * (for example from an AsyncLocalStorage set per request); what it leaves
 * out keeps the configured value.
 */

export interface SiteSettings {
  /** Shown in emails, on authenticator apps and on passkeys. */
  name: string;
  /** The website's origin, which links in emails and redirects point to. */
  webUrl: string;
  /** The From address of emails. */
  emailFrom: string;
  /** The passkey (WebAuthn) relying party. */
  passkeys: {
    /** The default relying party id. */
    rpId: string;
    /** Every relying party id a passkey may belong to. */
    rpIds: readonly string[];
    /** Every origin a passkey ceremony may come from. */
    origins: readonly string[];
  };
}

/** The configured values a site's settings default to. */
export interface SiteSettingsSource {
  ACADEMY_NAME: string;
  WEB_URL: string;
  EMAIL_FROM: string;
  RP_ID: string;
  WEBAUTHN_RP_IDS: readonly string[];
  WEBAUTHN_ORIGINS: readonly string[];
}

export type SiteSettingsOverride = Partial<Omit<SiteSettings, "passkeys">> & {
  passkeys?: Partial<SiteSettings["passkeys"]>;
};

let provider: (() => SiteSettingsOverride | undefined) | null = null;

/** Sets (or with null removes) the provider of per-use site settings. */
export function setSiteSettingsProvider(
  next: (() => SiteSettingsOverride | undefined) | null,
): void {
  provider = next;
}

/** The site settings in effect right now. */
export function siteSettings(config: SiteSettingsSource): SiteSettings {
  const override = provider?.() ?? {};
  return {
    name: override.name || config.ACADEMY_NAME,
    webUrl: override.webUrl || config.WEB_URL,
    emailFrom: override.emailFrom || config.EMAIL_FROM,
    passkeys: {
      rpId: override.passkeys?.rpId || config.RP_ID,
      rpIds: override.passkeys?.rpIds ?? config.WEBAUTHN_RP_IDS,
      origins: override.passkeys?.origins ?? config.WEBAUTHN_ORIGINS,
    },
  };
}

/**
 * Whether the site running now has an address of its own (from the
 * provider), rather than the configured WEB_URL. Its links, and what
 * outside services call, must then use that address: the shared API address
 * cannot tell which site a call is for.
 */
export function hasOwnSiteAddress(): boolean {
  return Boolean(provider?.()?.webUrl);
}

interface SiteApiSource {
  WEB_URL: string;
  EMAIL_API_URL?: string | undefined;
}

/**
 * Where the site's API answers, for links that must reach the API itself:
 * EMAIL_API_URL, or the site's own address followed by `/api`.
 */
export function siteApiUrl(config: SiteApiSource): string {
  const own = provider?.()?.webUrl;
  const base =
    (own ? undefined : config.EMAIL_API_URL) ??
    new URL("/api", own || config.WEB_URL).toString();
  return base.replace(/\/+$/u, "");
}

/**
 * A configured API address (`https://api.example.com/v1/...`) as the site
 * running now is reached: unchanged, unless the site has an address of its
 * own.
 */
export function onSiteApi(
  config: SiteApiSource,
  configuredUrl: string,
): string {
  if (!hasOwnSiteAddress()) return configuredUrl;
  const { pathname, search } = new URL(configuredUrl);
  const path = pathname.replace(/^\/api(?=\/)/u, "");
  return `${siteApiUrl(config)}${path}${search}`;
}
