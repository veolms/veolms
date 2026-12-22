/**
 * The app's on/off switch: accent when on, a muted track when off. The knob
 * takes --on-accent when on, so it shows on a white or very light accent.
 */
export function ToggleSwitch({
  checked,
  onChange,
  label,
  disabled = false,
  id,
  className = "",
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** Read by screen readers; the visible label sits next to the switch. */
  label: string;
  disabled?: boolean;
  /** For a `<label htmlFor>` beside the switch. */
  id?: string;
  /** Added to the switch (a larger touch area, say). */
  className?: string;
}) {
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
