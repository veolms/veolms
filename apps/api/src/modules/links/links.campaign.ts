import { CHANNEL_MEDIUMS, utmWord, VISIT_LINK_PARAM } from "@veolms/contracts";

import type { CampaignColumns } from "./links.repository.ts";
import { isPageDestination } from "./links.rules.ts";

/**
 * Pure rules for campaign links (docs/campaign-tracking.md): what a link to a
 * page of this site adds to its address.
 */

/** Whether the link gives the visitor something: a coupon or a celebration. */
export function hasOffer(
  link: Partial<
    Pick<
      CampaignColumns,
      "coupon_id" | "celebration" | "offer_title" | "offer_message"
    >
  >,
): boolean {
  return Boolean(
    link.coupon_id ||
    (link.celebration && link.celebration !== "none") ||
    link.offer_title ||
    link.offer_message,
  );
}

function isCampaign(link: CampaignColumns): boolean {
  return Boolean(
    link.name ||
    link.channel ||
    link.utm_source ||
    link.utm_medium ||
    link.utm_campaign ||
    link.utm_content ||
    hasOffer(link),
  );
}

/**
 * Where a redirect sends the visitor: a campaign link to a page of this site
 * carries its UTM tags and its own id. A parameter the destination already
 * has is left as written, except the id: the visit is the opened link's.
 * Other sites' addresses are never changed.
 */
export function campaignDestination(
  link: CampaignColumns & { id: string; path: string; destination: string },
): string {
  if (!isPageDestination(link.destination) || !isCampaign(link)) {
    return link.destination;
  }
  const url = new URL(link.destination, "https://site.invalid");
  const { channel } = link;
  const utm = {
    utm_source: link.utm_source ?? channel,
    utm_medium: link.utm_medium ?? (channel ? CHANNEL_MEDIUMS[channel] : null),
    utm_campaign:
      link.utm_campaign ??
      (channel ? utmWord(link.name ?? "") || utmWord(link.path) : null),
    utm_content: link.utm_content,
  };
  const added = new URLSearchParams();
  for (const [key, value] of Object.entries(utm)) {
    if (value && !url.searchParams.has(key)) added.set(key, value);
  }
  added.set(VISIT_LINK_PARAM, link.id);
  // Appended as text, so what was already in the address is not rewritten.
  const kept = url.search
    .slice(1)
    .split("&")
    .filter((part) => part && !new URLSearchParams(part).has(VISIT_LINK_PARAM));
  return `${url.pathname}?${[...kept, added].join("&")}${url.hash}`;
}
