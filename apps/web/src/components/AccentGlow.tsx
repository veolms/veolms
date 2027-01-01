/**
 * The soft accent glow from the top that the public profile card uses
 * (`.settings-profile__public-art` in profile.css), for other cards that
 * stand alone on a page: empty and error states, the live class screens.
 * Put it first inside a `relative isolate overflow-hidden` card; the
 * content after it sits on top.
 */
export function AccentGlow({ className = "" }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_50%_-12%,color-mix(in_srgb,var(--accent)_42%,transparent),transparent_52%),radial-gradient(circle_at_10%_31%,color-mix(in_srgb,var(--accent)_18%,transparent),transparent_42%),radial-gradient(circle_at_92%_28%,color-mix(in_srgb,var(--accent)_14%,transparent),transparent_38%),linear-gradient(165deg,color-mix(in_srgb,var(--accent)_16%,var(--canvas))_0%,var(--canvas)_63%,color-mix(in_srgb,var(--canvas)_84%,var(--surface-strong))_100%)] ${className}`}
    />
  );
}
