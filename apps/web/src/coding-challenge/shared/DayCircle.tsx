import type { ReactNode } from "react";
import { ProgressRing } from "../../components/ProgressRing";

const SHAPES = {
  round: "rounded-full",
  square: "rounded-md",
  dashed: "rounded-md border border-dashed border-(--text-secondary)",
} as const;

/**
 * One day: green once its goal was met, else a part-filled amber ring
 * (`share` of the goal) and, for today, an outline.
 */
export function DayCircle({
  met,
  today,
  share = 0,
  shape = "round",
  children,
}: {
  met: boolean;
  today: boolean;
  share?: number;
  shape?: keyof typeof SHAPES;
  children?: ReactNode;
}) {
  const circle = `grid size-8 place-items-center text-sm font-bold tabular-nums ${SHAPES[shape]} ${
    met
      ? "bg-(--found) text-(--on-found)"
      : "bg-[color-mix(in_srgb,var(--text)_8%,transparent)] text-(--text-secondary)"
  } ${today ? "outline-2 outline-offset-2 outline-(--text)" : ""}`;
  return !met && share > 0 ? (
    <ProgressRing
      share={share}
      stroke={4}
      arcClassName="stroke-(--code-warn)"
      className={circle}
    >
      {children}
    </ProgressRing>
  ) : (
    <span className={circle}>{children}</span>
  );
}
