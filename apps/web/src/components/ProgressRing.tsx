import { useId, type ReactNode } from "react";

const VIEW = 40;

export function ProgressRing({
  share,
  stroke = 3,
  arcClassName = "stroke-(--accent)",
  trackClassName = "stroke-(--text)/10",
  animate = true,
  className = "",
  children,
  gradient = false,
  extraShare = 0,
  extraClassName = "stroke-emerald-500",
}: {
  share: number;
  stroke?: number;
  arcClassName?: string;
  trackClassName?: string;
  animate?: boolean;
  className?: string;
  children?: ReactNode;
  gradient?: boolean;
  /** The part of the share beyond a full turn, drawn over the start. */
  extraShare?: number;
  extraClassName?: string;
}) {
  const gradientId = useId();

  const radius = VIEW / 2 - stroke / 2;

  // A met goal is a whole circle, with no gap left at the top.
  const clamped = Math.min(1, Math.max(0, share));
  const extra = Math.min(1, Math.max(0, extraShare));

  const motion = animate
    ? "transition-[stroke-dasharray] duration-700 ease-out motion-reduce:transition-none"
    : "";

  return (
    <span className={`relative grid place-items-center ${className}`}>
      <svg
        viewBox={`0 0 ${VIEW} ${VIEW}`}
        aria-hidden="true"
        className="absolute inset-0 size-full -rotate-90"
      >
        {gradient && (
          <defs>
            <linearGradient id={gradientId} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#06D6D3" />
              <stop offset="50%" stopColor="#08DFA0" />
              <stop offset="100%" stopColor="#16E66A" />
            </linearGradient>
          </defs>
        )}

        {/* Background track */}
        <circle
          cx={VIEW / 2}
          cy={VIEW / 2}
          r={radius}
          fill="none"
          strokeWidth={stroke}
          className={trackClassName}
        />

        {/* Progress arc */}
        {clamped > 0 && (
          <circle
            cx={VIEW / 2}
            cy={VIEW / 2}
            r={radius}
            fill="none"
            strokeWidth={stroke}
            strokeLinecap="round"
            pathLength={100}
            strokeDasharray={`${clamped * 100} 100`}
            stroke={gradient ? `url(#${gradientId})` : undefined}
            className={`${gradient ? "" : arcClassName} ${motion}`}
          />
        )}

        {/* The time beyond the goal, wrapping over the start */}
        {extra > 0 && (
          <circle
            cx={VIEW / 2}
            cy={VIEW / 2}
            r={radius}
            fill="none"
            strokeWidth={stroke}
            strokeLinecap="round"
            pathLength={100}
            strokeDasharray={`${extra * 100} 100`}
            strokeDashoffset={-clamped * 100}
            className={`${extraClassName} ${motion}`}
          />
        )}
      </svg>

      {children}
    </span>
  );
}
