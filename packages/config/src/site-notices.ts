/**
 * Site notices (optional).
 *
 * Banners the site shows above its pages: on the admin area to its staff
 * (`admin`), or on every page to everyone (`public`, for example a
 * maintenance window). A deployment that runs many sites sets a provider
 * with `setSiteNoticesProvider` and answers from its own announcements.
 *
 * With no provider (a self-hosted install), there are no notices.
 */

export type SiteNoticeSurface = "admin" | "public";

export type SiteNoticeSeverity = "info" | "warning" | "maintenance";

export interface SiteNotice {
  /** Stable while the notice runs (a dismissal is remembered by it). */
  id: string;
  severity: SiteNoticeSeverity;
  title: string;
  body: string;
  /** Whether a person may hide it (info notices); others stay until they end. */
  dismissible: boolean;
  /** When the notice stops showing, or null. */
  endsAt: Date | null;
}

export type SiteNoticesProvider = (
  surface: SiteNoticeSurface,
) => Promise<SiteNotice[]> | SiteNotice[];

let provider: SiteNoticesProvider | null = null;

/** Sets (or with null removes) who answers the site's notices. */
export function setSiteNoticesProvider(next: SiteNoticesProvider | null): void {
  provider = next;
}

/** The notices to show on a surface now; none with no provider. */
export async function siteNotices(
  surface: SiteNoticeSurface,
): Promise<SiteNotice[]> {
  if (!provider) return [];
  return await provider(surface);
}
