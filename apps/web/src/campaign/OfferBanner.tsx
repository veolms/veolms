import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import type { CouponCoursePrice, LinkOffer } from "@veolms/contracts";
import { formatMoney } from "@veolms/contracts/commerce/money";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { PageTopBar, PulsePill } from "../components/PageTopBar";
import { priceRegionClass } from "../courses/CoursePriceSwitch";
import { formatPriceWithCurrency } from "../courses/overview/coursePriceFormat";
import { celebrateOnce } from "./celebrateOnce";
import { setOfferDisplay, useAppliedLinkCode } from "./linkOfferStore";
import { offerSaving } from "./offerWords";
import { useLinkOffer } from "./useLinkOffer";

/**
 * The message of a link, in the bar a live class has at the top of a page.
 * Also the preview on the staff's screens.
 */
export function OfferBannerView({
  offer,
  saving,
  appliedCode,
  onClose,
}: {
  offer: Pick<LinkOffer, "title" | "message">;
  saving: ReactNode;
  /** The coupon, once the prices on the page have it taken off. */
  appliedCode: string | null;
  onClose: () => void;
}) {
  return (
    <PageTopBar live={false} onClose={onClose}>
      <PulsePill live={false}>{saving}</PulsePill>
      <p className="flex min-w-0 flex-1 items-center gap-2.5">
        <span className="max-w-full shrink-0 truncate text-[15px] font-semibold text-(--text) sm:text-base">
          {offer.title}
        </span>
        {offer.message && (
          <span className="hidden min-w-0 truncate text-[13px] text-(--muted) md:inline">
            {offer.message}
          </span>
        )}
      </p>
      {appliedCode && (
        <span className="hidden h-9 shrink-0 items-center gap-1.5 rounded-xl bg-(--success)/15 px-3 text-[13px] font-semibold text-[color-mix(in_srgb,var(--success)_72%,var(--text))] sm:inline-flex">
          <CheckCircle size={16} weight="fill" aria-hidden="true" />
          {appliedCode} applied
        </span>
      )}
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

/** The bar on a visitor's page, with the link's effect the first time. */
function OfferBar({
  offer,
  saving,
  appliedCode,
  className,
}: {
  offer: LinkOffer | null;
  saving: ReactNode;
  appliedCode: string | null;
  /** Its place in the page, at the very top. */
  className: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [closedLink, setClosedLink] = useState<string | null>(null);
  const shown =
    offer && closedLink !== offer.linkId && !readClosed(offer.linkId);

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
        <div
          className={`-mt-(--application-page-block-start) pt-(--application-page-inset-top) ${className}`}
        >
          <div
            ref={ref}
            className="animate-in fade-in slide-in-from-top-2 duration-300 motion-reduce:animate-none"
          >
            <OfferBannerView
              offer={offer}
              saving={saving}
              appliedCode={appliedCode}
              onClose={close}
            />
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Says who shows the offer on this page. Staff managing it see no buyer's
 * price, so they get the floating card. Null while that is not known.
 */
function useOfferDisplayOf(managing: boolean | null): void {
  useEffect(() => {
    setOfferDisplay(managing === null ? null : managing ? "card" : "bar");
    return () => setOfferDisplay(null);
  }, [managing]);
}

/**
 * The offer of the link that brought the visitor, above the course list, for
 * as long as it is kept.
 */
export function OfferBanner({ managing }: { managing: boolean }) {
  const current = useLinkOffer();
  const offer = managing ? null : current;
  useOfferDisplayOf(managing);
  return (
    <OfferBar
      offer={offer}
      saving={offer?.coupon && offerSaving(offer.coupon)}
      appliedCode={offer?.coupon?.code ?? null}
      className="mb-5 min-[641px]:-mx-(--application-page-inline-gutter)"
    />
  );
}

/** What the coupon takes off this course, in the visitor's own currency. */
function CourseSaving({ price }: { price: CouponCoursePrice }) {
  const home = price.listedPrice - price.price;
  const abroad =
    price.internationalListedPriceMinor !== null &&
    price.internationalPriceMinor !== null
      ? price.internationalListedPriceMinor - price.internationalPriceMinor
      : null;
  const homeLabel =
    home > 0 ? `${formatPriceWithCurrency(home)} off` : "Your coupon";
  if (abroad === null) return homeLabel;
  return (
    <>
      <span className={priceRegionClass("domestic", "inline")}>
        {homeLabel}
      </span>
      <span className={priceRegionClass("international", "inline")}>
        {abroad > 0
          ? `${formatMoney(abroad, { currency: "USD" })} off`
          : "Your coupon"}
      </span>
    </>
  );
}

/**
 * The same bar on the page of a course the coupon is for, with what this
 * course gets. It sits right on the page's hero, which starts with the same
 * space taken back.
 */
export function CourseOfferBanner({
  courseId,
  managing,
  owned,
}: {
  /** The course that is bought on this page. */
  courseId: string;
  /** Null until it is known who is looking. */
  managing: boolean | null;
  owned: boolean;
}) {
  const current = useLinkOffer();
  const appliedCode = useAppliedLinkCode();
  const price = current?.coupon?.coursePrices.find(
    (item) => item.courseId === courseId,
  );
  const offer = managing === false && !owned && price ? current : null;
  const code = offer?.coupon?.code;
  useOfferDisplayOf(managing);
  return (
    <OfferBar
      offer={offer}
      saving={price && <CourseSaving price={price} />}
      appliedCode={code && appliedCode === code ? code : null}
      className="mb-(--application-page-block-start) -mx-(--application-page-inline-gutter)"
    />
  );
}
