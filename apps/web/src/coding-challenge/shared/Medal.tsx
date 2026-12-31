import type { ChallengeIcon } from "@veolms/contracts";
import { useId } from "react";
import { cn } from "../../lib/utils";
import { challengeIcon, Glyph } from "./ChallengeIcon";

const METALS = {
  gold: {
    rim: ["#fbe7a6", "#d8a645", "#8a5d16"],
    face: ["#0f4a39", "#061a14"],
    tail: ["#0b5a43", "#14946c"],
    ink: ["#fff1bd", "#e6b54a", "#9a6a14"],
  },
  silver: {
    rim: ["#ffffff", "#b9c2ce", "#5f6875"],
    face: ["#2b3442", "#10151c"],
    tail: ["#4b5563", "#8f9aa9"],
    ink: ["#ffffff", "#c9d1dc", "#7a8494"],
  },
} as const;

const stops = (colours: readonly string[]) =>
  colours.map((colour, i) => (
    <stop
      key={colour + String(i)}
      offset={i / (colours.length - 1)}
      stopColor={colour}
    />
  ));

/** A pattern's medal: gold once found, silver at half way, blank before. */
export function Medal({
  icon,
  metal,
  className,
}: {
  icon: ChallengeIcon | null;
  metal: "gold" | "silver" | null;
  className?: string;
}) {
  const id = useId().replace(/[^\w-]/g, "");
  const tone = metal && METALS[metal];
  const blank = "fill-[color-mix(in_srgb,var(--text)_17%,var(--surface))]";
  return (
    <svg
      viewBox="0 0 100 128"
      aria-hidden="true"
      focusable="false"
      className={cn(
        "overflow-visible",
        tone && "drop-shadow-[0_4px_7px_rgb(0_0_0/0.3)]",
        className,
      )}
    >
      {tone ? (
        <defs>
          <linearGradient id={`${id}r`} x2="1" y2="1">
            {stops(tone.rim)}
          </linearGradient>
          <linearGradient id={`${id}t`}>
            {stops([tone.tail[0], tone.tail[1], tone.tail[0]])}
          </linearGradient>
          <radialGradient id={`${id}f`} cx=".42" cy=".34" r=".78">
            {stops(tone.face)}
          </radialGradient>
          <linearGradient id={`${id}i`} x2="0" y2="1">
            {stops(tone.ink)}
          </linearGradient>
        </defs>
      ) : null}
      {[
        "M29 68 L14 123 L26.5 115.5 L37 126 L50 80 Z",
        "M71 68 L86 123 L73.5 115.5 L63 126 L50 80 Z",
      ].map((d) => (
        <path
          key={d}
          d={d}
          strokeWidth="1.6"
          strokeLinejoin="round"
          {...(tone
            ? { fill: `url(#${id}t)`, stroke: `url(#${id}r)` }
            : { className: blank })}
        />
      ))}
      <circle
        cx="50"
        cy="50"
        r="41"
        {...(tone ? { fill: `url(#${id}r)` } : { className: blank })}
      />
      <circle
        cx="50"
        cy="50"
        r="35.5"
        {...(tone
          ? { fill: `url(#${id}f)` }
          : {
              className:
                "fill-[color-mix(in_srgb,var(--text)_5%,var(--surface))]",
            })}
      />
      {tone ? (
        <path
          d="M19 40 A33 33 0 0 1 58 13"
          fill="none"
          stroke="#fff"
          strokeOpacity=".3"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
      ) : null}
      <Glyph
        icon={challengeIcon(icon)}
        x="30"
        y="30"
        width="40"
        height="40"
        {...(tone
          ? { fill: `url(#${id}i)` }
          : { color: "color-mix(in srgb, var(--text) 58%, var(--surface))" })}
      />
    </svg>
  );
}
