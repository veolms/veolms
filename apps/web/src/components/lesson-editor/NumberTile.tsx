/**
 * A number on a small grey tile (an idea's place in the note's outline).
 * The selected row's tile takes the main button's blue. 24 or 32px.
 * With `accent` given, the tile is filled with the theme accent while it is
 * true (an open section) and plain grey while false, the colour changing
 * over 0.15s.
 * Decorative beside the words it numbers, so screen readers read the
 * number as part of the row.
 */
export function NumberTile({
  n,
  selected = false,
  accent,
  size = "sm",
}: {
  n: number;
  selected?: boolean;
  accent?: boolean;
  size?: "sm" | "md";
}) {
  const box =
    size === "md"
      ? "h-8 w-8 rounded-[9px] text-[calc(0.8125rem*var(--le-scale,1))]"
      : "h-6 w-6 rounded-[7px] text-[calc(0.6875rem*var(--le-scale,1))]";
  const fill = accent
    ? "bg-(--accent) text-(--on-accent)"
    : selected
      ? "bg-(--button-primary) text-(--on-button-primary)"
      : "bg-(--surface-strong) text-(--text-secondary)";
  const motion =
    accent === undefined
      ? ""
      : "transition-colors duration-150 motion-reduce:transition-none";
  return (
    <span
      className={`inline-grid shrink-0 place-items-center font-bold tabular-nums ${box} ${fill} ${motion}`}
    >
      {n}
    </span>
  );
}
