import type { ReactNode } from "react";
import { Fragment } from "react";
import type { Icon } from "@phosphor-icons/react";
import { cn } from "../../lib/utils";
import { Glyph } from "./ChallengeIcon";
import type { RowState } from "../home/challengeModel";

/** Facts side by side, parted by small dots. */
export function Facts({
  facts,
  className,
}: {
  facts: readonly ReactNode[];
  className?: string;
}) {
  const shown = facts.filter(Boolean);
  return (
    <span
      className={cn("inline-flex flex-wrap items-center gap-x-1.5", className)}
    >
      {shown.map((fact, index) => (
        <Fragment key={index}>
          {index > 0 ? (
            <i
              aria-hidden="true"
              className="size-0.75 shrink-0 rounded-full bg-current"
            />
          ) : null}
          <span>{fact}</span>
        </Fragment>
      ))}
    </span>
  );
}

/** Small marks, one for each problem of the day. */
export function Segments({ states }: { states: readonly RowState[] }) {
  return (
    <span aria-hidden="true" className="inline-flex max-w-full gap-1">
      {states.map((state, index) => (
        <i
          key={index}
          className={cn(
            "h-1.5 w-5 min-w-1 rounded-[3px]",
            state === "done"
              ? "bg-(--pass)"
              : state === "now"
                ? "bg-(--gold)"
                : "bg-[color-mix(in_srgb,var(--text)_22%,transparent)]",
          )}
        />
      ))}
    </span>
  );
}

const BRICK_SIZES = {
  md: "size-19 rounded-[14px] @max-[37.5rem]:size-13 @max-[37.5rem]:rounded-xl",
  lg: "size-19 rounded-[14px]",
};

/** The big solid icon of what is open. */
export function Brick({
  icon,
  tone,
  size = "md",
}: {
  icon: Icon;
  tone: "done" | "now" | "wait";
  size?: keyof typeof BRICK_SIZES;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "challenge-brick shrink-0 [&>svg]:mt-1.25 [&>svg]:size-[50%]",
        `challenge-${tone}`,
        BRICK_SIZES[size],
      )}
    >
      <Glyph icon={icon} />
    </span>
  );
}

/** A thin line that fills up. */
export function Meter({
  share,
  label,
  fill = "bg-(--accent)",
  className,
}: {
  share: number;
  label: string;
  fill?: string;
  className?: string;
}) {
  return (
    <span
      role="img"
      aria-label={label}
      className={cn(
        "block h-1.5 overflow-hidden rounded-full bg-[color-mix(in_srgb,var(--text)_10%,transparent)]",
        className,
      )}
    >
      <i
        className={cn("block h-full rounded-full", fill)}
        style={{ width: `${Math.min(1, share || 0) * 100}%` }}
      />
    </span>
  );
}
