/**
 * A number on a small grey tile (an idea's place in the note's outline).
 * The selected row's tile takes the main button's blue. 24 or 32px.
 * Decorative beside the words it numbers, so screen readers read the
 * number as part of the row.
 */
export function NumberTile({
  n,
  selected = false,
  size = "sm",
}: {
  n: number;
  selected?: boolean;
  size?: "sm" | "md";
}) {
  const box =
    size === "md"
      ? "h-8 w-8 rounded-[9px] text-[0.8125rem]"
      : "h-6 w-6 rounded-[7px] text-[0.6875rem]";
  const fill = selected
    ? "bg-(--button-primary) text-(--on-button-primary)"
    : "bg-(--surface-strong) text-(--text-secondary)";
  return (
    <span
      className={`inline-grid shrink-0 place-items-center font-bold tabular-nums ${box} ${fill}`}
    >
      {n}
    </span>
  );
}
