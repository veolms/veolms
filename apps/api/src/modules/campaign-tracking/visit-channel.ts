import type { VisitChannel } from "@veolms/contracts";

/** What `utm_source` says, in the words people use for it. */
const SOURCE_WORDS = new Map<string, VisitChannel>([
  ["whatsapp", "whatsapp"],
  ["wa", "whatsapp"],
  ["email", "email"],
  ["mail", "email"],
  ["newsletter", "email"],
  ["youtube", "youtube"],
  ["yt", "youtube"],
  ["instagram", "instagram"],
  ["ig", "instagram"],
  ["facebook", "facebook"],
  ["fb", "facebook"],
  ["telegram", "telegram"],
  ["tg", "telegram"],
  ["linkedin", "linkedin"],
  ["x", "x"],
  ["twitter", "x"],
  ["google", "search"],
  ["bing", "search"],
  ["duckduckgo", "search"],
]);

/**
 * Referring sites, each with its subdomains. Gmail comes before search,
 * whose pattern would take it for Google.
 */
const SITES: [string, VisitChannel][] = [
  ["mail.google.com", "email"],
  ["youtube.com", "youtube"],
  ["youtu.be", "youtube"],
  ["instagram.com", "instagram"],
  ["facebook.com", "facebook"],
  ["t.me", "telegram"],
  ["web.telegram.org", "telegram"],
  ["linkedin.com", "linkedin"],
  ["lnkd.in", "linkedin"],
  ["x.com", "x"],
  ["twitter.com", "x"],
  ["t.co", "x"],
  ["wa.me", "whatsapp"],
  ["web.whatsapp.com", "whatsapp"],
  ["bing.com", "search"],
  ["duckduckgo.com", "search"],
];

/** Android apps name themselves by package, which has no subdomains. */
const APPS = new Map<string, VisitChannel>([
  ["com.google.android.youtube", "youtube"],
  ["com.whatsapp", "whatsapp"],
  ["com.whatsapp.w4b", "whatsapp"],
  ["com.google.android.gm", "email"],
  ["com.instagram.android", "instagram"],
  ["org.telegram.messenger", "telegram"],
  ["com.google.android.googlequicksearchbox", "search"],
  ["com.linkedin.android", "linkedin"],
  ["com.facebook.katana", "facebook"],
  ["com.twitter.android", "x"],
]);

/** google.com, google.co.in, www.google.de and the like. */
const GOOGLE = /(^|\.)google(\.com?)?\.[a-z]{2,3}$/u;

/** Pages a buyer passes through and comes back from, not where they came from. */
const PASSED_THROUGH = [
  "razorpay.com",
  "cashfree.com",
  "dodopayments.com",
  "accounts.google.com",
  "appleid.apple.com",
];

const isWithin = (host: string, site: string) =>
  host === site || host.endsWith(`.${site}`);

/** The referring host, or null when it is no referrer at all. */
export function outsideReferrer(
  host: string | null,
  ownHosts: readonly string[] = [],
): string | null {
  const name = host?.trim().toLowerCase();
  if (!name || ownHosts.includes(name)) return null;
  return PASSED_THROUGH.some((site) => isWithin(name, site)) ? null : name;
}

function referrerChannel(host: string): VisitChannel {
  const app = APPS.get(host);
  if (app) return app;
  const site = SITES.find(([name]) => isWithin(host, name));
  if (site) return site[1];
  return GOOGLE.test(host) ? "search" : "other";
}

/**
 * The channel of a visit: what the signed message says, else the link's
 * channel, else the UTM tags, else the referring site. With none of these, a
 * visit through a link or with any tag is other, else direct.
 */
export function channelOf({
  linkChannel,
  messageChannel,
  utmSource,
  utmMedium,
  referrerHost,
  tagged,
}: {
  linkChannel?: VisitChannel | null;
  messageChannel?: VisitChannel | null;
  utmSource?: string | null;
  utmMedium?: string | null;
  referrerHost?: string | null;
  tagged?: boolean;
}): VisitChannel {
  if (messageChannel) return messageChannel;
  if (linkChannel) return linkChannel;
  if (utmSource || utmMedium) {
    return (
      SOURCE_WORDS.get(utmSource ?? "") ??
      (utmMedium === "email" ? "email" : "other")
    );
  }
  const host = outsideReferrer(referrerHost ?? null);
  if (host) return referrerChannel(host);
  return tagged ? "other" : "direct";
}

/**
 * Whether this is a link preview or a robot, not a person. A preview names
 * itself first ("WhatsApp/2.23"); the browser inside an app says "Mozilla".
 * "Cubot" is a phone maker.
 */
const PREVIEW_BOT =
  /^WhatsApp\/|facebookexternalhit|Facebot|Slack-ImgProxy|SkypeUriPreview|(?<!cu)bot\b|crawler|spider|preview|HeadlessChrome|curl|python/iu;

export function isPreviewBot(userAgent: string | undefined): boolean {
  return PREVIEW_BOT.test(userAgent ?? "");
}
