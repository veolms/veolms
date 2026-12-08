import { useId } from "react";

import "./streak-flame-overlay.css";

/**
 * The learning-streak flame: an abstract flame on the right of the card, two
 * faint trails that carry a bright light across each other, and a golden
 * flare where they meet.
 *
 * The flare sits at the solved intersection of the two trail paths,
 * (764.67, 196.37). Decorative only: it sits under the text, fades towards
 * the left and ignores the pointer. All motion is CSS so
 * `prefers-reduced-motion` can stop it, and the blurred glow layer is static
 * so no filter is animated.
 */
export function StreakFlameOverlay() {
  const raw = useId().replace(/:/g, "");
  const flameFill = `${raw}-flame-fill`;
  const trailGradient = `${raw}-trail`;
  const ambientGlow = `${raw}-ambient`;
  const starGlow = `${raw}-star`;
  const trailBlur = `${raw}-trail-blur`;
  const overlayClip = `${raw}-clip`;

  return (
    <svg
      viewBox="0 0 800 400"
      preserveAspectRatio="xMaxYMid slice"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className="streak-flame-overlay absolute inset-y-0 right-0 h-full w-[76%] origin-right max-sm:scale-[0.5] sm:w-[66%] md:hidden lg:block lg:w-[62%]"
      aria-hidden="true"
    >
      <defs>
        <linearGradient
          id={flameFill}
          x1="250"
          y1="60"
          x2="540"
          y2="390"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#FFB14D" stopOpacity=".12" />
          <stop offset="55%" stopColor="#F58B27" stopOpacity=".2" />
          <stop offset="100%" stopColor="#FFB347" stopOpacity=".06" />
        </linearGradient>

        <linearGradient
          id={trailGradient}
          x1="0"
          y1="0"
          x2="800"
          y2="400"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#FFB547" stopOpacity="0" />
          <stop offset="45%" stopColor="#FFB547" />
          <stop offset="75%" stopColor="#FF8A24" />
          <stop offset="100%" stopColor="#FFB547" stopOpacity="0" />
        </linearGradient>

        <radialGradient id={ambientGlow}>
          <stop offset="0%" stopColor="#F28C28" stopOpacity=".18" />
          <stop offset="100%" stopColor="#F28C28" stopOpacity="0" />
        </radialGradient>

        <radialGradient id={starGlow}>
          <stop offset="0%" stopColor="#FFF4D2" stopOpacity="1" />
          <stop offset="30%" stopColor="#FFB547" stopOpacity=".8" />
          <stop offset="100%" stopColor="#FF8A24" stopOpacity="0" />
        </radialGradient>

        <filter id={trailBlur} x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="4" />
        </filter>

        <clipPath id={overlayClip}>
          <rect width="800" height="400" rx="28" />
        </clipPath>
      </defs>

      <g clipPath={`url(#${overlayClip})`}>
        {/* Ambient background */}
        <ellipse
          className="streak-ambient"
          cx="620"
          cy="210"
          rx="330"
          ry="260"
          fill={`url(#${ambientGlow})`}
        />

        {/* Abstract flame */}
        <g className="streak-flame">
          <path
            d="M337 390
               C286 332 282 271 326 210
               C356 169 403 139 420 69
               C467 112 487 168 460 227
               C498 211 512 176 509 142
               C557 206 547 272 498 307
               C458 341 389 351 337 390Z"
            fill={`url(#${flameFill})`}
            stroke="#F99A36"
            strokeOpacity=".2"
            strokeWidth="2"
          />
          <path
            d="M399 333
               C363 293 376 246 414 216
               C408 258 440 279 466 269
               C453 309 429 324 399 333Z"
            fill="#FFB547"
            opacity=".07"
          />
        </g>

        {/* Faint trails, always visible */}
        <g filter={`url(#${trailBlur})`} opacity=".45">
          <path
            d="M440 -35 C535 10 668 85 812 247"
            stroke="#FFAD42"
            strokeWidth="8"
          />
          <path
            d="M300 410 C480 390 610 272 825 165"
            stroke="#FFAD42"
            strokeWidth="8"
          />
        </g>
        <g
          className="streak-trails-base"
          stroke={`url(#${trailGradient})`}
          strokeWidth="1.5"
          strokeLinecap="round"
        >
          <path d="M440 -35 C535 10 668 85 812 247" />
          <path d="M300 410 C480 390 610 272 825 165" />
        </g>

        {/* Traveling lights */}
        <path
          className="streak-trail streak-trail-one"
          d="M440 -35 C535 10 668 85 812 247"
          pathLength={100}
          stroke={`url(#${trailGradient})`}
          strokeWidth="2.5"
          strokeLinecap="round"
        />
        <path
          className="streak-trail streak-trail-two"
          d="M300 410 C480 390 610 272 825 165"
          pathLength={100}
          stroke={`url(#${trailGradient})`}
          strokeWidth="2.5"
          strokeLinecap="round"
        />

        {/* Moving light particles */}
        <circle className="streak-particle particle-one" r="3" fill="#FFD18A" />
        <circle
          className="streak-particle particle-two"
          r="2.5"
          fill="#FFD18A"
        />

        {/* The flare at the trails' intersection */}
        <circle
          className="streak-intersection-glow"
          cx="764.67"
          cy="196.37"
          r="34"
          fill={`url(#${starGlow})`}
        />
        <circle
          className="streak-intersection-ring"
          cx="764.67"
          cy="196.37"
          r="16"
          stroke="#FFD18A"
          strokeWidth="1.4"
        />
        <path
          className="streak-star"
          d="M764.67 181.37 L768.67 192.37 L779.67 196.37 L768.67 200.37 L764.67 211.37 L760.67 200.37 L749.67 196.37 L760.67 192.37 Z"
          fill="#FFF0C4"
        />

        {/* Decorative particles */}
        <g fill="#FFB547">
          <circle
            className="streak-mote mote-one"
            cx="175"
            cy="175"
            r="4"
            opacity=".12"
          />
          <circle
            className="streak-mote mote-two"
            cx="130"
            cy="210"
            r="6"
            opacity=".2"
          />
          <circle
            className="streak-mote mote-three"
            cx="710"
            cy="320"
            r="4"
            opacity=".12"
          />
          <circle
            className="streak-mote mote-four"
            cx="735"
            cy="90"
            r="3"
            opacity=".1"
          />
        </g>
      </g>
    </svg>
  );
}
