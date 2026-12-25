import { useEffect, useEffectEvent, useRef, useState } from "react";
import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { GiftIcon as Gift } from "@phosphor-icons/react/Gift";
import { X } from "@phosphor-icons/react/X";
import type { LinkOffer } from "@veolms/contracts";

import { AccentGlow } from "../components/AccentGlow";
import { formatPriceWithCurrency } from "../courses/overview/coursePriceFormat";
import { playCelebration } from "./celebrations";
import { useAppliedLinkCode } from "./linkOfferStore";

const HIDE_AFTER_MS = 12_000;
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

const STATE_TITLES = {
  ended: "This offer has ended",
  used: "You've used this offer already",
  not_started: "This offer starts soon",
} as const;

export interface OfferCardViewProps {
  offer: Pick<LinkOffer, "title" | "message" | "coupon" | "celebration">;
  /** The open course page has put the coupon on its price. */
  applied?: boolean;
  onClose?: () => void;
}

/** The message a link shows. Also the preview on the staff's screens. */
export function OfferCardView({
  offer,
  applied = false,
  onClose,
}: OfferCardViewProps) {
  const { coupon } = offer;
  const closedState =
    coupon && coupon.state !== "active" ? coupon.state : undefined;
  // Both are null when the coupon's saving differs from course to course.
  const saving =
    coupon &&
    (coupon.discountType === null || coupon.discountValue === null
      ? "Your coupon"
      : coupon.discountType === "percentage"
        ? `${coupon.discountValue}% off`
        : `${formatPriceWithCurrency(coupon.discountValue)} off`);

  return (
    <div className="relative isolate w-full max-w-104 overflow-hidden rounded-2xl border border-[color-mix(in_srgb,var(--text)_14%,transparent)] p-4 text-(--text) shadow-(--card-floating-shadow)">
      <AccentGlow />
      <div className="flex items-start gap-3">
        {!closedState && (
          <span
            aria-hidden="true"
            className="grid size-11 shrink-0 place-items-center rounded-xl bg-[color-mix(in_srgb,var(--accent)_16%,transparent)] text-(--accent)"
          >
            <Gift size={26} weight="duotone" />
          </span>
        )}
        <div className="min-w-0 flex-1 wrap-break-word">
          <p
            className={`text-base font-semibold tracking-tight ${onClose ? "pr-9" : ""}`}
          >
            {closedState ? STATE_TITLES[closedState] : offer.title}
          </p>
          {closedState ? (
            closedState === "ended" && (
              <p
                className={`mt-1 text-sm text-(--muted) ${onClose ? "pr-9" : ""}`}
              >
                You can still join at today&apos;s price.
              </p>
            )
          ) : (
            <>
              {offer.message && (
                <p
                  className={`mt-0.5 text-sm text-(--muted) ${onClose ? "pr-7" : ""}`}
                >
                  {offer.message}
                </p>
              )}
              {coupon && (
                <>
                  <p className="mt-2 flex flex-wrap items-center gap-x-2">
                    <span className="text-2xl leading-tight font-extrabold tracking-tight text-(--accent)">
                      {saving}
                    </span>
                    <span className="sr-only">{applied ? " is " : ", "}</span>
                    <span className="inline-flex items-center gap-1 text-sm font-semibold">
                      {applied
                        ? "applied for you"
                        : "applied when you open the course"}
                      {applied && (
                        <CheckCircle
                          size={16}
                          weight="fill"
                          aria-hidden="true"
                          className="shrink-0 text-(--success)"
                        />
                      )}
                    </span>
                  </p>
                  <p className="mt-0.5 text-xs text-(--muted)">
                    Code {coupon.code}
                  </p>
                </>
              )}
            </>
          )}
        </div>
      </div>
      {onClose && (
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="absolute top-2 right-2 grid size-10 cursor-pointer place-items-center rounded-full text-(--muted) hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)"
        >
          <X size={16} weight="bold" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

/**
 * The card on the visitor's page, near the top so it never covers the buy
 * bar, and to the right on wide screens, clear of the course name. The live
 * region is there before its text, so the text is announced.
 * It takes no focus, and goes by itself unless pointed at or focused.
 */
export function OfferCard({
  offer,
  onClose,
}: {
  offer: LinkOffer | null;
  onClose: () => void;
}) {
  const appliedCode = useAppliedLinkCode();
  const cardRef = useRef<HTMLDivElement>(null);
  const [pointed, setPointed] = useState(false);
  const [focused, setFocused] = useState(false);
  const held = pointed || focused;

  // `onClose` is new on every render; the timer must not start over for it.
  const close = useEffectEvent(onClose);
  useEffect(() => {
    if (!offer || held) return undefined;
    const timer = window.setTimeout(() => close(), HIDE_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [offer, held]);

  useEffect(() => {
    if (!offer) {
      setPointed(false);
      setFocused(false);
      return undefined;
    }
    const works = !offer.coupon || offer.coupon.state === "active";
    if (
      !works ||
      offer.celebration === "none" ||
      document.visibilityState !== "visible" ||
      !takeFirstCelebration(offer.linkId)
    ) {
      return undefined;
    }
    return playCelebration(offer.celebration, { origin: cardRef.current });
  }, [offer]);

  return (
    <div
      role="status"
      className="pointer-events-none fixed inset-x-0 top-[calc(var(--app-inset-top)+4.5rem)] z-[48] flex justify-center pr-[max(1rem,var(--app-inset-right))] pl-[max(1rem,var(--app-inset-left))] lg:justify-end lg:pr-8"
    >
      {offer && (
        <div
          ref={cardRef}
          className="pointer-events-auto flex w-full max-w-104 animate-in fade-in slide-in-from-top-2 duration-200 motion-reduce:animate-none"
          onPointerEnter={() => setPointed(true)}
          onPointerLeave={() => setPointed(false)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
        >
          <OfferCardView
            offer={offer}
            applied={Boolean(appliedCode && appliedCode === offer.coupon?.code)}
            onClose={onClose}
          />
        </div>
      )}
    </div>
  );
}
