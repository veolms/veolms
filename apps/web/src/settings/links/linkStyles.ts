import type { ShortLink } from "@veolms/contracts";

/** The Links tab's field look, as the Coupons pages draw theirs. */
export const linkInputClass =
  "h-10 w-full rounded-[10px] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] bg-[color-mix(in_srgb,var(--canvas)_75%,var(--surface))] px-3 text-sm text-(--text) outline-none transition-[border-color,box-shadow] placeholder:text-(--muted) focus:border-(--accent) focus:ring-2 focus:ring-(--accent)/20";

/** Small square icon buttons in rows and the side panel. */
export const linkIconButtonClass =
  "relative tap-area inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-(--muted) transition-colors hover:bg-(--hover) hover:text-(--text) disabled:cursor-default disabled:opacity-50";

/** The site's own address, as links are shown and copied. */
export function siteOrigin(): string {
  return typeof window === "undefined" ? "" : window.location.origin;
}

export function siteHost(): string {
  return siteOrigin().replace(/^https?:\/\//u, "");
}

export function linkAddress(link: Pick<ShortLink, "path">): string {
  return `${siteOrigin()}${link.path}`;
}

/** Only a link to our own page can count visitors, orders and sales. */
export function opensOwnPage(link: Pick<ShortLink, "destination">): boolean {
  return link.destination.startsWith("/");
}

export function modeLabel(link: Pick<ShortLink, "mode" | "redirectStatus">) {
  return link.mode === "rewrite"
    ? "Shown here"
    : `Redirect ${link.redirectStatus}`;
}

const dateFormatter = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  year: "numeric",
});

export function formatLinkDate(value: string): string {
  return dateFormatter.format(new Date(value));
}

/** This site's own full address becomes its path, which a link takes. */
export function toSitePath(value: string): string {
  const text = value.trim();
  if (!/^https?:\/\//iu.test(text) || !URL.canParse(text)) return text;
  const url = new URL(text);
  const bare = (host: string) => host.replace(/^www\./u, "");
  if (bare(url.host) !== bare(window.location.host)) return text;
  return `${url.pathname}${url.search}${url.hash}`;
}
