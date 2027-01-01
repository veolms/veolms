import { PAUSED_WHILE_SCROLLING } from "../lib/page-scrolling";
import { useId } from "react";
import "./new-year.css";

/**
 * A round gold clock with a minute to go before midnight. Only the second
 * hand moves, a tick a second; it is an element of its own over the dial,
 * so nothing of the clock is drawn again.
 */
export function MidnightClock({ className = "" }: { className?: string }) {
  const id = useId();
  const gold = `${id}-gold`;
  return (
    <span aria-hidden="true" className={`relative inline-block ${className}`}>
      {/* A little room around the rim, which would be cut where the clock
          does not fall on whole pixels. */}
      <svg viewBox="-1 -1 42 42" className="block h-full w-full">
        <defs>
          <linearGradient id={gold} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#FFE9B8" />
            <stop offset=".5" stopColor="#E9B65C" />
            <stop offset="1" stopColor="#A86F22" />
          </linearGradient>
        </defs>
        <circle cx="20" cy="20" r="20" fill={`url(#${gold})`} />
        <circle cx="20" cy="20" r="16.2" fill="#1B1B3A" />
        <g stroke="#F3D79B" strokeLinecap="round">
          <path
            d="M20 6.2v3M33.8 20h-3M20 33.8v-3M6.2 20h3"
            strokeWidth="1.8"
          />
          <path
            d="M26.9 8.05l-.75 1.3M31.95 13.1l-1.3.75M31.95 26.9l-1.3-.75M26.9 31.95l-.75-1.3M13.1 31.95l.75-1.3M8.05 26.9l1.3-.75M8.05 13.1l1.3.75M13.1 8.05l.75 1.3"
            strokeWidth="1"
            opacity=".7"
          />
          {/* A minute to twelve. */}
          <path d="M20 20l-.2-7.5" strokeWidth="2.6" stroke="#FFF4DA" />
          <path d="M20 20l-1.2-11" strokeWidth="1.7" stroke="#FFF4DA" />
        </g>
        <circle cx="20" cy="20" r="2" fill="#FFF4DA" />
      </svg>
      <span
        className={`absolute inset-0 animate-[new-year-second-hand_60s_steps(60)_infinite] motion-reduce:animate-none [:root[data-rendering=software]_&]:animate-none [:root[data-lesson-playing]_&]:animate-none ${PAUSED_WHILE_SCROLLING}`}
      >
        <span className="absolute top-[20%] left-1/2 h-[38%] w-px -translate-x-1/2 rounded-full bg-[#FF8A8A]" />
      </span>
    </span>
  );
}
