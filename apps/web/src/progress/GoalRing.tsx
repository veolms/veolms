import type { ReactNode } from "react";
import { ProgressRing } from "../components/ProgressRing";

export type GoalRingTone = "accent" | "beyond";

const arcClasses: Record<GoalRingTone, string> = {
  accent: "stroke-(--accent)",
  beyond: "stroke-emerald-500",
};

export function GoalRing({
  share,
  stroke = 3,
  tone = "accent",
  animate = true,
  className = "",
  children,
  extraShare = 0,
  gradient,
}: {
  share: number;
  stroke?: number;
  tone?: GoalRingTone;
  animate?: boolean;
  className?: string;
  children?: ReactNode;
  /** The part of the share beyond the goal, drawn in the beyond colour. */
  extraShare?: number;
  /** Defaults to on for the accent tone; off draws the plain accent. */
  gradient?: boolean;
}) {
  return (
    <ProgressRing
      share={share}
      stroke={stroke}
      arcClassName={arcClasses[tone]}
      gradient={gradient ?? tone === "accent"}
      extraShare={extraShare}
      extraClassName="stroke-emerald-500"
      animate={animate}
      className={className}
    >
      {children}
    </ProgressRing>
  );
}
