import type { ReactNode } from "react";
import "./lesson-editor.css";
import { NumberTile } from "./NumberTile";

/**
 * One numbered item of a list a person writes (a lab's test, a hint): a
 * block with a 1px field outline, a grey number tile, a title line (often
 * a field), anything `trailing` at the right of that line, then the body.
 */
export function OutlinedItem({
  number,
  title,
  trailing,
  children,
}: {
  number: number;
  title: ReactNode;
  trailing?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="grid gap-3 rounded-xl border border-(--le-field-line) p-3.5">
      {/* Top-aligned, so a tall title (a hint's text) keeps the tile and
          the trailing buttons on its first line, level with a 38px field. */}
      <div className="flex flex-wrap items-start gap-3">
        <span className="mt-1.75 flex">
          <NumberTile n={number} />
        </span>
        <div className="min-w-40 flex-1">{title}</div>
        {trailing ? (
          <div className="mt-0.75 flex shrink-0 items-center gap-2">
            {trailing}
          </div>
        ) : null}
      </div>
      {children}
    </div>
  );
}
