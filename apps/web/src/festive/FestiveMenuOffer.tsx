import { Suspense } from "react";
import { useHomeFestive } from "../services/home";
import { FestiveCoupon } from "./FestiveCoupon";
import { getFestiveTheme } from "./festiveThemes";

/**
 * The festive offer in the phone's menu drawer, above its dock: the phone
 * has no sidebar, so this is where its offer is. The festival's figures
 * over the coupon, on the same light as in the sidebar. Shown while an
 * admin has the festive offer on.
 */
export function FestiveMenuOffer() {
  const festive = useHomeFestive().data;
  if (!festive?.enabled) return null;
  const { couponCode, couponNote } = festive;
  const { name, ticket, menuGlow, Row } = getFestiveTheme(festive);

  return (
    <section
      aria-label={`${name} offer`}
      className={`relative mx-auto w-full max-w-[19rem] px-4 pt-10 pb-4 text-center ${ticket}`}
    >
      <span
        aria-hidden="true"
        // Larger than the offer and fading out well inside its own box
        // (closest-side), so no edge of the light is ever cut off.
        className={`pointer-events-none absolute -inset-x-10 -top-10 -bottom-6 ${menuGlow} [:root[data-theme=light]_&]:opacity-70`}
      />
      {/* Its room is kept while it loads: the drawer is measured by it. */}
      <Suspense fallback={<div className="h-12" />}>
        <Row year={festive.year} />
      </Suspense>
      {couponCode ? (
        <FestiveCoupon
          code={couponCode}
          note={couponNote}
          className="relative px-1 pt-6"
        />
      ) : null}
    </section>
  );
}
