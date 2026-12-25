import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { GiftIcon as Gift } from "@phosphor-icons/react/Gift";
import { TicketIcon as Ticket } from "@phosphor-icons/react/Ticket";
import type { LinkOffer } from "@veolms/contracts";
import { useEffect, useRef } from "react";

import { AccentGlow } from "../components/AccentGlow";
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

/** The message above the courses. Also the preview on the staff's screens. */
export function OfferBannerView({
  offer,
}: {
  offer: Pick<LinkOffer, "title" | "message"> & { coupon: OfferCoupon };
}) {
  const { coupon } = offer;
  return (
    <div className="@container relative isolate overflow-hidden rounded-2xl border border-[color-mix(in_srgb,var(--text)_14%,transparent)] text-(--text)">
      <AccentGlow />
      <div className="flex flex-col gap-3.5 p-4 @2xl:flex-row @2xl:items-center @2xl:justify-between @2xl:gap-6 @2xl:px-6 @2xl:py-5">
        <div className="flex min-w-0 items-start gap-3 @2xl:items-center @2xl:gap-4">
          <span
            aria-hidden="true"
            className="grid size-11 shrink-0 place-items-center rounded-xl bg-[color-mix(in_srgb,var(--accent)_16%,transparent)] text-(--accent) @2xl:size-14 @2xl:rounded-2xl"
          >
            <Gift weight="duotone" className="size-6.5 @2xl:size-8" />
          </span>
          <div className="min-w-0 flex-1 wrap-break-word">
            <p className="text-lg leading-snug font-bold tracking-tight @2xl:text-xl">
              {offer.title}
            </p>
            {offer.message && (
              <p className="mt-0.5 text-sm text-balance text-(--text-secondary) @2xl:text-[0.95rem]">
                {offer.message}
              </p>
            )}
          </div>
        </div>
        <div className="shrink-0 @2xl:text-right">
          <p className="text-[1.75rem] leading-tight font-extrabold tracking-tight text-(--accent) @2xl:text-[2rem]">
            {offerSaving(coupon)}
          </p>
          <p className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[0.8125rem] text-(--text-secondary) @2xl:justify-end">
            <span className="inline-flex items-center gap-1 font-semibold text-(--text)">
              <Ticket
                size={16}
                weight="fill"
                aria-hidden="true"
                className="text-(--accent)"
              />
              {coupon.code}
            </span>
            <span className="inline-flex items-center gap-1">
              <CheckCircle
                size={15}
                weight="fill"
                aria-hidden="true"
                className="text-(--success)"
              />
              Applied to the prices below
            </span>
            <span>{endOf(coupon.expiresAt)}</span>
          </p>
        </div>
      </div>
    </div>
  );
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

  useEffect(() => {
    setListOfferDisplay(managing ? "card" : "list");
    return () => setListOfferDisplay(null);
  }, [managing]);
  useEffect(
    () => (offer ? celebrateOnce(offer, ref.current) : undefined),
    [offer],
  );

  return (
    <div
      role="status"
      data-link-offer-banner={offer && coupon ? "" : undefined}
      className="max-[640px]:px-(--application-page-inline-gutter)"
    >
      {offer && coupon && (
        <div
          ref={ref}
          className="mb-5 animate-in fade-in slide-in-from-top-2 duration-300 motion-reduce:animate-none"
        >
          <OfferBannerView offer={{ ...offer, coupon }} />
        </div>
      )}
    </div>
  );
}
