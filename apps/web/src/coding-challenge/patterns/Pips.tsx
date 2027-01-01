/** One dot for each solve a pattern needs; solid ones are done. */
export function Pips({
  done,
  of,
  className = "",
}: {
  done: number;
  of: number;
  className?: string;
}) {
  return (
    <span aria-hidden="true" className={`inline-flex gap-1 ${className}`}>
      {Array.from({ length: of }, (_, index) => (
        <i
          key={index}
          className={`size-2 rounded-full ${index < done ? "bg-current" : "bg-[color-mix(in_srgb,currentColor_28%,transparent)]"}`}
        />
      ))}
    </span>
  );
}
