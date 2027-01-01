import type { LinkOffer } from "@veolms/contracts";

import { playCelebration, type CelebrationFrom } from "./celebrations";

/** The links already celebrated in this browser, newest last. */
const CELEBRATED_KEY = "veolms-link-celebrated-v1";
const CELEBRATED_KEPT = 20;

/** True the first time a link is asked about in this browser. */
function takeFirstCelebration(linkId: string): boolean {
  try {
    const stored: unknown = JSON.parse(
      window.localStorage.getItem(CELEBRATED_KEY) ?? "[]",
    );
    const seen = Array.isArray(stored) ? stored : [];
    if (seen.includes(linkId)) return false;
    window.localStorage.setItem(
      CELEBRATED_KEY,
      JSON.stringify([...seen, linkId].slice(-CELEBRATED_KEPT)),
    );
    return true;
  } catch {
    // Better once too few than on every page load.
    return false;
  }
}

/**
 * Plays a link's effect the first time this browser sees its offer, when the
 * offer works. Returns what stops it.
 */
export function celebrateOnce(
  offer: LinkOffer,
  origin: HTMLElement | null,
  from?: CelebrationFrom,
): (() => void) | undefined {
  const works = !offer.coupon || offer.coupon.state === "active";
  if (
    !works ||
    offer.celebration === "none" ||
    document.visibilityState !== "visible" ||
    !takeFirstCelebration(offer.linkId)
  ) {
    return undefined;
  }
  return playCelebration(offer.celebration, { origin, from });
}
