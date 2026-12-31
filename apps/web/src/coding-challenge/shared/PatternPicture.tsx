import type { ReactNode } from "react";
import type { ChallengePicture } from "@veolms/contracts";

const box = (
  x: number,
  y: number,
  width: number,
  height: number,
  filled = false,
  rx = 1.5,
) => (
  <rect
    key={`${x}-${y}`}
    x={x}
    y={y}
    width={width}
    height={height}
    rx={rx}
    className={filled ? "fill-current" : undefined}
  />
);
const dot = (cx: number, cy: number, r: number, filled = false) => (
  <circle
    key={`${cx}-${cy}`}
    cx={cx}
    cy={cy}
    r={r}
    className={filled ? "fill-current" : undefined}
  />
);

const DRAWINGS: Record<ChallengePicture, ReactNode> = {
  table: (
    <>
      {dot(6, 14, 3, true)}
      <path d="M12 14h8" />
      {[2, 11, 20].map((y) => box(24, y, 20, 6, y === 11))}
    </>
  ),
  "two-arrows": (
    <>
      {[1, 9, 17, 25, 33, 41].map((x) => box(x, 5, 6, 6))}
      <path className="fill-current" d="M4 17l3.2 5h-6.4z" />
      <path className="fill-current" d="M44 17l3.2 5h-6.4z" />
    </>
  ),
  window: (
    <>
      {box(1.5, 11, 5, 6)}
      {[10.5, 18.5, 26.5].map((x) => box(x, 11, 5, 6, true))}
      {box(35.5, 11, 5, 6)}
      {box(42.5, 11, 4, 6)}
      {box(8, 6.5, 26, 15, false, 3.5)}
    </>
  ),
  bars: (
    <>
      {[20, 16, 11, 7, 2].map((y, i) => box(4 + i * 9, y, 5, 26 - y, true, 1))}
    </>
  ),
  middle: (
    <>
      {[1, 8, 15, 21.5, 28, 35, 42].map((x) => box(x, 12, 5, 6, x === 21.5))}
      <path d="M24 3v5" />
    </>
  ),
  pile: <>{[1.5, 12, 20.5].map((y) => box(11, y, 26, 6, y === 1.5))}</>,
  chain: (
    <>
      {[7, 24, 41].map((x) => dot(x, 14, 4, x === 7))}
      <path d="M12.5 14h6M29.5 14h6" />
    </>
  ),
  "branch-down": (
    <>
      {dot(24, 5, 3, true)}
      {dot(12, 14, 3, true)}
      {dot(36, 14, 3)}
      {dot(6, 23, 3, true)}
      {dot(18, 23, 3)}
      <path d="M21 7.3L15 11.7M27 7.3l6 4.4M9.9 17.2l-1.8 2.6M14.1 17.2l1.8 2.6" />
    </>
  ),
  "branch-wide": (
    <>
      {dot(24, 5, 3, true)}
      {[12, 36].map((x) => dot(x, 14, 3, true))}
      {[6, 18, 30, 42].map((x) => dot(x, 23, 3))}
      <path d="M21 7.3L15 11.7M27 7.3l6 4.4M9.9 17.2l-1.8 2.6M14.1 17.2l1.8 2.6M33.9 17.2l-1.8 2.6M38.1 17.2l1.8 2.6" />
    </>
  ),
  network: (
    <>
      {dot(7, 14, 3, true)}
      {dot(24, 5, 3)}
      {dot(24, 23, 3)}
      {dot(41, 14, 3)}
      <path d="M10.4 12.2l10.2-5.4M10.4 15.8l10.2 5.4M27.4 6.8l10.2 5.4M27.4 21.2l10.2-5.4M24 9.5v9" />
    </>
  ),
  pyramid: (
    <>
      {box(19, 1.5, 10, 6, true)}
      {box(13, 11, 22, 6)}
      {box(7, 20.5, 34, 6)}
    </>
  ),
  spans: (
    <>
      {box(2, 3, 20, 5, false, 2.5)}
      {box(14, 11.5, 22, 5, true, 2.5)}
      {box(32, 20, 14, 5, false, 2.5)}
    </>
  ),
  fork: (
    <>
      {dot(5, 14, 2.5, true)}
      <path d="M9 14h11M20 14l13-6.5M20 14l12 6M35.5 3.5l5 5M40.5 3.5l-5 5" />
      {dot(37, 22.5, 3, true)}
    </>
  ),
  "big-to-small": (
    <>
      {dot(8, 14, 6.5, true)}
      {dot(24, 14, 4.5)}
      {dot(36, 14, 3)}
      {dot(44.5, 14, 1.8)}
    </>
  ),
  grid: (
    <>
      {[2, 11, 20].map((y, row) =>
        [5, 15, 25, 35].map((x, column) =>
          box(x, y, 8, 6, row === 0 || (row === 1 && column < 2)),
        ),
      )}
    </>
  ),
};

/**
 * A pattern's small drawing, in the text's colour; its number where the
 * challenge file names no drawing. Size it with `className`.
 */
export function PatternPicture({
  picture,
  number,
  className = "h-5.25 w-9",
}: {
  picture: ChallengePicture | null | undefined;
  number: number;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 48 28"
      aria-hidden="true"
      focusable="false"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`shrink-0 ${className}`}
    >
      {picture ? (
        DRAWINGS[picture]
      ) : (
        <text
          x={24}
          y={21}
          textAnchor="middle"
          fontSize={20}
          fontWeight={700}
          stroke="none"
          className="fill-current"
        >
          {number}
        </text>
      )}
    </svg>
  );
}
