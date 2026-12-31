import type { CSSProperties } from "react";
import { PAUSED_WHILE_SCROLLING } from "../lib/page-scrolling";
import type { FestiveRowProps } from "./festiveThemes";
import { burstSize, FireworkBurst } from "./FireworkBurst";
import { MidnightClock } from "./MidnightClock";
import { comingYear } from "./newYear";
import { type Dot, paintDots } from "./paintDots";
import "./new-year.css";

/** Left out of the collapsed rail, which keeps only the clock. */
const notInRail = "[.courses-app--collapsed_&]:hidden";

/** Three bursts take turns, so there is one in the sky at a time. */
const bursts: readonly {
  left: string;
  top: string;
  size: number;
  color: string;
  delay: string;
}[] = [
  { left: "30%", top: "37%", size: 78, color: "#FFD27A", delay: "0s" },
  { left: "74%", top: "24%", size: 88, color: "#B7A8FF", delay: "3s" },
  { left: "58%", top: "53%", size: 58, color: "#FF9FC2", delay: "6s" },
];

/** How tall one tile of the stars is, in px: a layer repeats it downwards. */
const TILE = 112;

/**
 * The stars are two layers, near and far, each one element. They sink slowly
 * by a tile, starting again where it looks the same, and twinkle on the way,
 * one layer bright while the other is dim.
 */
const starLayers: readonly {
  stars: readonly Dot[];
  seconds: number;
  delay: string;
}[] = [
  {
    seconds: 16,
    delay: "0s",
    stars: [
      [14, 16, 1.2],
      [86, 34, 1.3],
      [44, 58, 1.1],
      [67, 88, 1.2],
    ],
  },
  {
    seconds: 24,
    delay: "-2s",
    stars: [
      [6, 72, 0.9],
      [30, 36, 0.8],
      [55, 12, 0.9],
      [76, 62, 0.8],
      [95, 90, 0.9],
    ],
  },
];

/** Stars that sit still while a lesson plays, the page scrolls or motion is not wanted. */
const standsStill = `motion-reduce:animate-none [:root[data-rendering=software]_&]:animate-none [:root[data-lesson-playing]_&]:animate-none ${PAUSED_WHILE_SCROLLING}`;

/**
 * New Year's sky: stars sinking and twinkling, one that falls across them
 * now and then, and a firework every three seconds.
 */
export function Sky() {
  return (
    <div className="absolute inset-x-0 top-0 -bottom-12 overflow-hidden mask-[linear-gradient(to_top,transparent,black_18%,black_63%,transparent)] [--star:#E9E4FF] [:root[data-theme=light]_&]:[--star:#7C6BD0]">
      {starLayers.map(({ stars, seconds, delay }) => (
        <span
          key={seconds}
          style={
            {
              "--star-tile": `${TILE}px`,
              top: -TILE,
              backgroundImage: paintDots(stars, "var(--star)"),
              backgroundSize: `100% ${TILE}px`,
              animationDuration: `${seconds}s`,
              animationDelay: delay,
            } as CSSProperties
          }
          className={`absolute inset-x-0 bottom-0 animate-[new-year-stars_16s_linear_infinite] ${standsStill}`}
        />
      ))}
      <span
        className={`absolute top-[12%] right-[8%] h-[1.5px] w-9 animate-[new-year-falling-star_9s_ease-in_2s_infinite] rounded-full bg-[linear-gradient(90deg,var(--star),transparent)] opacity-0 ${standsStill}`}
      />
      {bursts.map(({ left, top, size, color, delay }) => (
        <span key={color} className="absolute size-0" style={{ left, top }}>
          <FireworkBurst
            style={{ ...burstSize(size), animationDelay: delay, color }}
            className={`absolute -translate-1/2 animate-[new-year-burst_9s_cubic-bezier(.15,.7,.3,1)_infinite] overflow-visible opacity-0 motion-reduce:hidden [:root[data-lesson-playing]_&]:hidden [:root[data-rendering=software]_&]:hidden ${PAUSED_WHILE_SCROLLING}`}
          />
        </span>
      ))}
    </div>
  );
}

const digitClasses = `bg-[linear-gradient(180deg,#FFF0CC_0%,#F0C272_52%,#C98A35_100%)] bg-clip-text text-[2.875rem] leading-[0.86] font-extrabold tracking-[-0.02em] text-transparent [:root[data-theme=light]_&]:bg-[linear-gradient(180deg,#D08A1E_0%,#A8630F_55%,#7C430A_100%)] ${notInRail}`;

/**
 * The new year in gold, with a clock about to strike midnight for its zero,
 * on a pool of light. In the sidebar's collapsed rail only the clock stays.
 */
export function Row({ year }: FestiveRowProps) {
  const digits = [...String(year ?? comingYear())];
  const clockAt = digits.indexOf("0");
  return (
    <div
      aria-hidden="true"
      className="relative flex h-12 items-end justify-center gap-1"
    >
      <span className="absolute inset-x-6 -bottom-3 h-7 rounded-[50%] bg-[radial-gradient(closest-side,rgb(170_150_255/0.36),transparent)] [.courses-app--collapsed_&]:-inset-x-1.5 [.courses-app--collapsed_&]:-bottom-2 [.courses-app--collapsed_&]:h-4" />
      {digits.map((digit, index) =>
        index === clockAt ? (
          <MidnightClock key={index} className="size-10.5" />
        ) : (
          <span key={index} className={digitClasses}>
            {digit}
          </span>
        ),
      )}
    </div>
  );
}
