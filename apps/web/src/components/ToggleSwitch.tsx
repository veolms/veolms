/**
 * The app's on/off switch: accent when on, a muted track when off. The knob
 * takes --on-accent when on, so it shows on a white or very light accent.
 * `small` is drawn 34 × 20 inside a 44px wide button, flush to its right
 * edge, for a list row or a form line.
 */
export function ToggleSwitch({
  checked,
  onChange,
  label,
  disabled = false,
  busy = false,
  id,
  className = "",
  size = "default",
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** Read by screen readers; the visible label sits next to the switch. */
  label: string;
  disabled?: boolean;
  /** What was pressed is still being saved (small size). */
  busy?: boolean;
  /** For a `<label htmlFor>` beside the switch. */
  id?: string;
  /** Added to the switch (a larger touch area, say). */
  className?: string;
  size?: "default" | "small";
}) {
  if (size === "small")
    return (
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        aria-busy={busy || undefined}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className="group relative flex h-9 w-11 shrink-0 cursor-pointer items-center justify-end outline-none disabled:cursor-not-allowed disabled:opacity-50 pointer-coarse:after:absolute pointer-coarse:after:-inset-y-1 pointer-coarse:after:inset-x-0"
      >
        <span
          className={`relative h-5 w-8.5 rounded-full transition-colors ${busy ? "animate-pulse motion-reduce:animate-none motion-reduce:opacity-60" : ""} group-focus-visible:outline-2 group-focus-visible:outline-offset-2 group-focus-visible:outline-(--accent) ${
            checked
              ? "bg-(--accent)"
              : "bg-[color-mix(in_srgb,var(--text)_30%,var(--surface))]"
          }`}
        >
          <span
            className={`absolute top-0.75 left-0.75 size-3.5 rounded-full shadow-sm transition-transform ${
              checked
                ? "translate-x-3.5 bg-(--on-accent)"
                : "translate-x-0 bg-white"
            }`}
          />
        </span>
      </button>
    );
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative h-6 w-11 shrink-0 rounded-full transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) disabled:cursor-not-allowed disabled:opacity-50 ${
        checked ? "bg-(--accent)" : "bg-(--switch-off-track)"
      } ${className}`}
    >
      <span
        className={`absolute top-0.5 left-0.5 size-5 rounded-full shadow-sm transition-transform ${
          checked ? "translate-x-5 bg-(--on-accent)" : "translate-x-0 bg-white"
        }`}
      />
    </button>
  );
}
