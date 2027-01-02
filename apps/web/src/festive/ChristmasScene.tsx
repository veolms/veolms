import { PAUSED_WHILE_SCROLLING } from "../lib/page-scrolling";
import type { CSSProperties } from "react";
import { ChristmasTree } from "./ChristmasTree";
import { type Dot, paintDots } from "./paintDots";
import "./christmas.css";

/** Left out of the collapsed rail, which keeps only the tree. */
const notInRail = "[.courses-app--collapsed_&]:hidden";

/** How tall one tile of the snow is, in px: a layer repeats it downwards. */
const TILE = 104;

/**
 * The snow is two layers, near and far, whatever the number of flakes: each
 * is one element with its flakes painted as a repeating background, sinking
 * by a tile and starting again where it looks the same.
 */
const snowLayers: readonly {
  flakes: readonly Dot[];
  seconds: number;
  opacity: number;
}[] = [
  {
    seconds: 15,
    opacity: 0.5,
    flakes: [
      [8, 18, 0.9],
      [27, 62, 0.8],
      [45, 30, 0.9],
      [63, 82, 0.8],
      [80, 44, 0.9],
      [94, 8, 0.8],
    ],
  },
  {
    seconds: 9,
    opacity: 0.9,
    flakes: [
      [17, 74, 1.4],
      [38, 12, 1.2],
      [57, 55, 1.5],
      [88, 70, 1.3],
    ],
  },
];

/** Snow falling gently over the tree, down to the ground it stands on. */
export function Sky() {
  return (
    <div className="absolute inset-x-0 top-0 -bottom-12 overflow-hidden mask-[linear-gradient(to_top,transparent,black_18%,black_60%,transparent)] [--flake:#fff] [:root[data-theme=light]_&]:[--flake:#7F9CC4]">
      {snowLayers.map(({ flakes, seconds, opacity }) => (
        <span
          key={seconds}
          style={
            {
              "--snow-tile": `${TILE}px`,
              top: -TILE,
              opacity,
              backgroundImage: paintDots(flakes, "var(--flake)"),
              backgroundSize: `100% ${TILE}px`,
              animationDuration: `${seconds}s`,
            } as CSSProperties
          }
          className={`absolute inset-x-0 bottom-0 animate-[christmas-snowfall_9s_linear_infinite] motion-reduce:animate-none [:root[data-rendering=software]_&]:animate-none [:root[data-lesson-playing]_&]:animate-none ${PAUSED_WHILE_SCROLLING}`}
        />
      ))}
    </div>
  );
}

function Gift() {
  return (
    <svg
      viewBox="0 0 34 34"
      aria-hidden="true"
      className={`relative size-8 ${notInRail}`}
    >
      <path d="M3 15h28v17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" fill="#B5322B" />
      <path d="M1.5 10.5h31v6h-31z" fill="#D6483F" />
      <path d="M14.2 10.5h5.6V34h-5.6z" fill="#FFD27A" />
      <path
        d="M17 10C13 2.5 6.5 3.5 8 7.5 9 10 13.5 10 17 10ZM17 10C21 2.5 27.5 3.5 26 7.5 25 10 20.5 10 17 10Z"
        fill="none"
        stroke="#FFD27A"
        strokeWidth="2.2"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function Snowman() {
  return (
    <svg
      viewBox="0 0 34 46"
      aria-hidden="true"
      className={`relative h-11 w-8 ${notInRail}`}
    >
      <g fill="#F3F8FF">
        <circle cx="17" cy="34" r="12" />
        <circle cx="17" cy="17" r="8.5" />
      </g>
      {/* Shade on the side away from the tree's light. */}
      <path
        d="M20 22.5a12 12 0 0 1-1 23.3A12 12 0 0 0 25 25z"
        fill="#B9CCE8"
        opacity=".7"
      />
      <path d="M9.5 9.8h15v2h-15zM12 2h10v8.5H12z" fill="#33415C" />
      <path d="M12 7.6h10v2.2H12z" fill="#D6483F" />
      <g fill="#33415C">
        <circle cx="14" cy="16" r="1.1" />
        <circle cx="20" cy="16" r="1.1" />
        <circle cx="17" cy="32" r="1.2" />
        <circle cx="17" cy="37" r="1.2" />
      </g>
      <path d="M17 18.2 9.8 19.9 17 20.4z" fill="#F08A3C" />
      <path
        d="M10 23.5q7 3.6 14 0l.6 2.6q-1.8 1-3.6 1.5l.8 5.4h-3.4l-.6-4.9q-4.2.2-8.4-2z"
        fill="#2F9E62"
      />
    </svg>
  );
}

/**
 * A lit tree between a gift and a snowman, on snow. In the sidebar's
 * collapsed rail only the tree stays.
 */
export function Row() {
  return (
    <div
      aria-hidden="true"
      className="relative flex h-12 items-end justify-center gap-4 [.courses-app--collapsed_&]:gap-0"
    >
      <span className="absolute inset-x-1 -bottom-2.5 h-5 rounded-[50%] bg-[radial-gradient(closest-side,rgb(232_242_255/0.85),rgb(190_212_245/0.4)_58%,transparent)] [.courses-app--collapsed_&]:-inset-x-1.5 [.courses-app--collapsed_&]:-bottom-1.5 [.courses-app--collapsed_&]:h-3.5 [:root[data-theme=light]_&]:bg-[radial-gradient(closest-side,#fff,rgb(255_255_255/0.6)_58%,transparent)]" />
      <Gift />
      <ChristmasTree className="h-16.5 w-13 [.courses-app--collapsed_&]:h-13 [.courses-app--collapsed_&]:w-10.5" />
      <Snowman />
    </div>
  );
}
