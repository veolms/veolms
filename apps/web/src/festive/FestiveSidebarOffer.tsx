import { Suspense, useState } from "react";
import { useHomeFestive } from "../services/home";
import { FestiveCoupon } from "./FestiveCoupon";
import { getFestiveTheme } from "./festiveThemes";

/** Left out of the collapsed rail, which keeps only the middle figure. */
const notInRail = "[.courses-app--collapsed_&]:hidden";

/**
 * The festive offer in the sidebar, in the room between the menu and the
 * profile button: the festival's sky over a row of small figures (Diwali's
 * diyas, a Christmas tree, the new year; see `festiveThemes`), and the
 * coupon code under them, which copies with a press. It shows while an
 * admin has the festive offer on (Platform > Home page), with the festival
 * and the code set there; without a code it is the figures alone.
 *
 * It takes the room the menu leaves, and keeps enough for the card and a
 * little sky even beside a long menu, which then scrolls: a sale should be
 * seen in an ordinary window, not only in a tall one. Only a window too
 * short for both gives the menu all of it; the box is a size container, and
 * the card shows only where it fits whole. The sky takes what is left above
 * the card, up to its full height. The collapsed rail keeps only the figure
 * in the middle, in a box of its own height so its menu keeps its room.
 *
 * It can be hidden from its corner for the rest of the visit: it is back on
 * the next load, as a sale should be. Hidden or off, its box stays, empty,
 * so the profile button and the dock below keep their place at the
 * sidebar's foot.
 */
export function FestiveSidebarOffer() {
  const festive = useHomeFestive().data;
  const [hidden, setHidden] = useState(false);

  if (hidden || !festive?.enabled) {
    return (
      <div
        aria-hidden="true"
        className="min-h-0 flex-1 [.courses-app--collapsed_&]:hidden"
      />
    );
  }

  const { couponCode, couponNote } = festive;
  const { name, ticket, sidebarGlow, Sky, Row } = getFestiveTheme(festive);
  const hide = () => setHidden(true);

  return (
    <section
      aria-label={`${name} offer`}
      className={`group/festive relative mx-[9.5px] min-h-0 flex-1 [@media(min-height:36rem)]:min-h-48 [.courses-app--collapsed_&]:min-h-0! [container-name:festive] [container-type:size] [.courses-app--collapsed_&]:h-24 [.courses-app--collapsed_&]:flex-none ${ticket}`}
    >
      {/* Everything is laid out from the box's foot up; it shows only where
          the card fits whole. */}
      <div className="absolute inset-0 hidden flex-col justify-end pb-3 [@container_festive_(min-height:11rem)]:flex [@container_festive_(min-height:11rem)]:pb-0 [.courses-app--collapsed_&]:flex">
        {/* The festival's light over the foot of the sidebar. */}
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute -inset-x-8 -bottom-20 h-104 ${notInRail} ${sidebarGlow} [:root[data-theme=light]_&]:opacity-70`}
        />

        {/* The sky: what is left above the card, up to its full height. */}
        <div
          aria-hidden="true"
          className={`pointer-events-none relative min-h-0 shrink grow-0 basis-52 ${notInRail}`}
        >
          <Suspense>
            <Sky />
          </Suspense>
        </div>

        <div className="relative shrink-0">
          <button
            type="button"
            onClick={hide}
            aria-label={`Hide the ${name} offer`}
            title="Hide"
            // A faint mark rather than a control: no ring, only a whisper of
            // a circle, brighter when pointed at.
            className="absolute -top-6 right-0 z-10 grid size-5 [.courses-app--collapsed_&]:hidden cursor-pointer before:absolute before:-inset-2.5 before:content-[''] place-items-center rounded-full bg-white/[0.04] text-slate-400/60 opacity-0 transition-[opacity,background-color,color] duration-200 group-hover/festive:opacity-100 hover:bg-white/10 hover:text-slate-200 focus-visible:opacity-100 focus-visible:outline-1 focus-visible:outline-white/30 [@media(hover:none)]:opacity-60 [:root[data-theme=light]_&]:bg-slate-900/[0.04] [:root[data-theme=light]_&]:text-slate-500/70 [:root[data-theme=light]_&]:hover:bg-slate-900/10 [:root[data-theme=light]_&]:hover:text-slate-700"
          >
            <svg viewBox="0 0 24 24" className="size-2" aria-hidden="true">
              <path
                d="M6 6l12 12M18 6L6 18"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
              />
            </svg>
          </button>

          <Suspense fallback={<div className="h-12" />}>
            <Row year={festive.year} />
          </Suspense>

          {couponCode ? (
            <FestiveCoupon
              code={couponCode}
              note={couponNote}
              copyWord="container"
              className={`relative px-1 pt-6 pb-1 text-center ${notInRail}`}
            />
          ) : null}
        </div>
      </div>
    </section>
  );
}
