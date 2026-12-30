import { PAUSED_WHILE_SCROLLING } from "../lib/page-scrolling";
import { useId } from "react";
import "./christmas.css";

/** The lights blink in two groups, each while the other is lit. */
const lightGroups: readonly {
  delay: string;
  lights: readonly [x: number, y: number, color: string][];
}[] = [
  {
    delay: "0s",
    lights: [
      [24, 23, "#FFD86B"],
      [36, 35, "#FF6B5E"],
      [17, 49, "#FFD86B"],
      [40, 52, "#8FD3FF"],
    ],
  },
  {
    delay: "-1.8s",
    lights: [
      [32, 20, "#FF6B5E"],
      [20, 36, "#8FD3FF"],
      [28, 43, "#FFD86B"],
      [29, 55, "#FF6B5E"],
    ],
  },
];

const still = `motion-reduce:animate-none [:root[data-rendering=software]_&]:animate-none [:root[data-lesson-playing]_&]:animate-none ${PAUSED_WHILE_SCROLLING}`;

/**
 * A small Christmas tree dusted with snow, drawn 56 by 70, under a star.
 * Only its lights move. Each group of them is a drawing of its own laid
 * over the tree, so blinking fades a finished layer and draws nothing again.
 */
export function ChristmasTree({ className = "" }: { className?: string }) {
  const id = useId();
  const leaves = `${id}-leaves`;
  return (
    <span aria-hidden="true" className={`relative inline-block ${className}`}>
      {/* The star's light. */}
      <span className="pointer-events-none absolute top-[9%] left-1/2 aspect-square w-[120%] -translate-1/2 rounded-full bg-[radial-gradient(circle,rgb(255_216_107/0.42),rgb(255_216_107/0.1)_42%,transparent_68%)]" />
      <svg viewBox="0 0 56 70" className="relative block h-full w-full">
        <defs>
          <linearGradient id={leaves} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#3FB478" />
            <stop offset="1" stopColor="#12573A" />
          </linearGradient>
        </defs>
        <path d="M24.5 57h7v7h-7z" fill="#7A4A2A" />
        <path d="M20.5 62.5h15l-1.8 7.5h-11.4z" fill="#C8372F" />
        <path d="M19.6 61.5h16.8v2.6H19.6z" fill="#E4584E" />
        <g fill={`url(#${leaves})`}>
          <path d="M28 29 L51 56 Q28 63 5 56Z" />
          <path d="M28 18 L46 41 Q28 47 10 41Z" />
          <path d="M28 8 L40.5 26.5 Q28 31 15.5 26.5Z" />
        </g>
        {/* Snow along the edge of each tier. */}
        <g
          fill="none"
          stroke="#EAF3FF"
          strokeWidth="2"
          strokeLinecap="round"
          opacity=".92"
        >
          <path d="M16.5 26.8 Q28 31 39.5 26.8" />
          <path d="M11 41.2 Q28 47 45 41.2" />
          <path d="M6 56.2 Q28 63 50 56.2" />
        </g>
        <path
          d="M28 1.5 L29.9 5.9 L34.7 6.3 L31.1 9.4 L32.2 14.1 L28 11.6 L23.8 14.1 L24.9 9.4 L21.3 6.3 L26.1 5.9Z"
          className="fill-[#FFD86B] [:root[data-theme=light]_&]:fill-[#E39A17]"
        />
      </svg>
      {lightGroups.map(({ delay, lights }) => (
        <svg
          key={delay}
          viewBox="0 0 56 70"
          style={{ animationDelay: delay }}
          className={`absolute inset-0 h-full w-full animate-[christmas-lights_3.6s_ease-in-out_infinite] ${still}`}
        >
          {lights.map(([x, y, color]) => (
            <g key={`${x}-${y}`} fill={color}>
              <circle cx={x} cy={y} r="3.4" opacity=".28" />
              <circle cx={x} cy={y} r="1.9" />
            </g>
          ))}
        </svg>
      ))}
    </span>
  );
}
