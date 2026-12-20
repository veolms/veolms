import { useId } from "react";

/** The flame that heads the streak card and the profile's streak badge. */
export function StreakFlame({ className = "" }: { className?: string }) {
  const id = useId();
  const outer = `${id}-outer`;
  const inner = `${id}-inner`;
  const glow = `${id}-glow`;

  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden="true">
      <defs>
        <linearGradient
          id={outer}
          x1="18"
          y1="8"
          x2="45"
          y2="57"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0" stopColor="#FFD34E" />
          <stop offset=".48" stopColor="#FF9F0A" />
          <stop offset="1" stopColor="#FFC928" />
        </linearGradient>
        <linearGradient
          id={inner}
          x1="31"
          y1="24"
          x2="33"
          y2="54"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0" stopColor="#FFF36A" />
          <stop offset="1" stopColor="#FFE52E" />
        </linearGradient>
        <filter id={glow} x="-25%" y="-20%" width="150%" height="150%">
          <feGaussianBlur stdDeviation="1.1" />
        </filter>
      </defs>
      <path
        d="M31.8 5.7c-1.1 8.4-5.1 13.2-8.2 17.1-1.8 2.3-3.1 4.6-3.7 7.1-1.3-2.5-1.7-5.3-1.4-8.1-5.5 5.2-9.2 12.4-9.2 20.1 0 12.1 9.7 20.1 22.7 20.1 13.1 0 22.5-8.2 22.5-20.3 0-7.2-3.3-14.2-8.9-19.8.2 4.3-.6 7.1-2.1 9.2-.9-8.9-4.5-18.3-11.7-25.4Z"
        fill="#FFB51B"
        opacity=".38"
        filter={`url(#${glow})`}
      />
      <path
        d="M32 5.5c-1 8.5-5.1 13.3-8.2 17.3-2.4 3.1-3.9 6.2-4 10.2-1.9-2.7-2.2-6-1.4-9.1-5.6 5.2-9.3 12.5-9.3 20.1 0 12.1 9.6 20.2 22.8 20.2 13 0 22.6-8.2 22.6-20.4 0-7.2-3.4-14.4-9-20 .3 4.3-.5 7.4-2.1 9.5C42.5 22.9 39 13 32 5.5Z"
        fill={`url(#${outer})`}
      />
      <path
        d="M31.9 26.2c-.3 5.2-3.2 8.1-5.1 11.4-1.2 2.1-1.7 4.1-1.3 6.4-1.5-1.1-2.2-2.7-2.2-4.7-2.6 3.2-4 6.5-4 9.6 0 6.2 5.1 10.3 12.8 10.3 7.5 0 12.6-4.2 12.6-10.4 0-4.2-2.1-8.1-5.7-11.7.1 2.4-.5 4.2-1.5 5.4-.4-6.2-2.3-11.8-5.6-16.3Z"
        fill={`url(#${inner})`}
      />
    </svg>
  );
}
