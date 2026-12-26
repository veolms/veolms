import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import type { LinkOffer } from "@veolms/contracts";
import { useEffect, useRef, useState } from "react";

import { PageTopBar, PulsePill } from "../components/PageTopBar";
import {
  couponCalendarDaysLeft,
  formatCouponDate,
} from "../coupons/couponHelpers";
import { celebrateOnce } from "./celebrateOnce";
import { setListOfferDisplay } from "./linkOfferStore";
import { offerSaving, type OfferCoupon } from "./offerWords";
import { useLinkOffer } from "./useLinkOffer";

/** A date further off than this is said as a date, not as days left. */
const NEAR_DAYS = 14;

function endOf(expiresAt: string): string {
  const days = couponCalendarDaysLeft(expiresAt);
  if (days <= 0) return "Ends today";
  if (days === 1) return "Ends tomorrow";
  return days <= NEAR_DAYS
    ? `Ends in ${days} days`
    : `Ends ${formatCouponDate(expiresAt)}`;
}

/**
 * The message above the courses, in the bar a live class has at the top of a
 * page. Also the preview on the staff's screens.
 */
export function OfferBannerView({
  offer,
  onClose,
}: {
  offer: Pick<LinkOffer, "title" | "message"> & { coupon: OfferCoupon };
  onClose: () => void;
}) {
  const { coupon } = offer;
  return (
    <PageTopBar live={false} onClose={onClose}>
      <PulsePill live={false}>{offerSaving(coupon)}</PulsePill>
      <p className="flex min-w-0 flex-1 items-center gap-2.5">
        <span className="max-w-full shrink-0 truncate text-[15px] font-semibold text-(--text) sm:text-base">
          {offer.title}
        </span>
        <span className="hidden min-w-0 truncate text-[13px] text-(--muted) md:inline">
          {offer.message ? `${offer.message} · ` : ""}
          {endOf(coupon.expiresAt)}
        </span>
      </p>
      <span className="hidden h-9 shrink-0 items-center gap-1.5 rounded-xl bg-(--success)/15 px-3 text-[13px] font-semibold text-[color-mix(in_srgb,var(--success)_72%,var(--text))] sm:inline-flex">
        <CheckCircle size={16} weight="fill" aria-hidden="true" />
        {coupon.code} applied
      </span>
    </PageTopBar>
  );
}

/** Closed for this visit; opening the link another day shows it again. */
const closedKey = (linkId: string) => `veolms-offer-closed:${linkId}`;

function readClosed(linkId: string): boolean {
  try {
    return window.sessionStorage.getItem(closedKey(linkId)) === "1";
  } catch {
    return false;
  }
}

/**
 * The offer of the link that brought the visitor, above the course list, for
 * as long as it is kept, in place of the floating card. Staff managing the
 * courses see no buyer's prices, so they get the card.
 */
export function OfferBanner({ managing }: { managing: boolean }) {
  const current = useLinkOffer();
  const offer = managing ? null : current;
  const coupon = offer?.coupon;
  const ref = useRef<HTMLDivElement>(null);
  const [closedLink, setClosedLink] = useState<string | null>(null);
  const shown =
    offer && coupon && closedLink !== offer.linkId && !readClosed(offer.linkId);

  useEffect(() => {
    setListOfferDisplay(managing ? "card" : "list");
    return () => setListOfferDisplay(null);
  }, [managing]);
  useEffect(
    () => (offer ? celebrateOnce(offer, ref.current, "sides") : undefined),
    [offer],
  );

  const close = () => {
    if (!offer) return;
    setClosedLink(offer.linkId);
    try {
      window.sessionStorage.setItem(closedKey(offer.linkId), "1");
    } catch {
      // Closed until the page loads again.
    }
  };

  return (
    <div role="status" data-link-offer-banner={shown ? "" : undefined}>
      {shown && (
        <div className="-mt-(--application-page-block-start) mb-5 pt-(--application-page-inset-top) min-[641px]:-mx-(--application-page-inline-gutter)">
          <div
            ref={ref}
            className="animate-in fade-in slide-in-from-top-2 duration-300 motion-reduce:animate-none"
          >
            <OfferBannerView offer={{ ...offer, coupon }} onClose={close} />
          </div>
        </div>
      )}
    </div>
  );
}
