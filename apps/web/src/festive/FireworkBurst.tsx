import type { CSSProperties } from "react";

const RAYS = 10;

/** `size` px across, or less where the sidebar has little room for a sky. */
export const burstSize = (size: number): CSSProperties => {
  const across = `min(${size}px, ${(size / 3.2).toFixed(1)}cqh)`;
  return { width: across, height: across };
};

/**
 * A firework at its widest: a ring of sparks around a soft heart, in
 * `currentColor`. It is one element, which its scene grows and fades, so a
 * sky of them costs the compositor a layer each, not one per spark.
 */
export function FireworkBurst({
  className,
  style,
}: {
  className: string;
  style: CSSProperties;
}) {
  return (
    <svg viewBox="-50 -50 100 100" style={style} className={className}>
      <circle r="9" fill="currentColor" opacity=".35" />
      {Array.from({ length: RAYS }, (_, index) => {
        const angle = (index / RAYS) * Math.PI * 2;
        const x = Math.cos(angle);
        const y = Math.sin(angle);
        return (
          <g key={index}>
            <line
              x1={x * 18}
              y1={y * 18}
              x2={x * 40}
              y2={y * 40}
              stroke="currentColor"
              strokeWidth="2.6"
              strokeLinecap="round"
              opacity=".9"
            />
            <circle cx={x * 46} cy={y * 46} r="2.6" fill="#FFF4D6" />
          </g>
        );
      })}
    </svg>
  );
}
