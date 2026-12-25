/**
 * An on/off switch drawn like the ones in the coupon builder and the
 * settings pages: accent when on, a muted track when off. `small` is drawn
 * 34 × 20 inside a 44px wide button, flush to its right edge, for a list row
 * or a form line; its knob takes --on-accent when on, so it shows on a white
 * or very light accent.
 */
export function ToggleSwitch({
  checked,
  onChange,
  label,
  disabled = false,
  size = "default",
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** Read by screen readers; the visible label sits next to the switch. */
  label: string;
  disabled?: boolean;
  size?: "default" | "small";
}) {
  if (size === "small")
    return (
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className="group relative flex h-9 w-11 shrink-0 cursor-pointer items-center justify-end outline-none disabled:cursor-not-allowed disabled:opacity-50 pointer-coarse:after:absolute pointer-coarse:after:-inset-y-1 pointer-coarse:after:inset-x-0"
      >
        <span
          className={`relative h-5 w-8.5 rounded-full transition-colors group-focus-visible:outline-2 group-focus-visible:outline-offset-2 group-focus-visible:outline-(--accent) ${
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
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative h-6 w-11 shrink-0 rounded-full transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 ${
        checked
          ? "bg-(--accent)"
          : "bg-[color-mix(in_srgb,var(--text)_22%,transparent)]"
      }`}
    >
      <span
        className={`absolute top-0.5 left-0.5 size-5 rounded-full bg-white shadow-sm transition-transform ${
          checked ? "translate-x-5" : "translate-x-0"
        }`}
      />
    </button>
  );
}
