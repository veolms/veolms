import { MARKETING_THEME_COLORS, type MarketingTheme } from "@veolms/contracts";

/** A small drawing of an email in its theme's colours. */
export function TemplateThumb({ theme }: { theme: MarketingTheme }) {
  const colors = MARKETING_THEME_COLORS[theme];
  return (
    <span
      aria-hidden="true"
      className="grid h-14 w-12 shrink-0 place-items-center rounded-lg border border-[color-mix(in_srgb,var(--text)_10%,transparent)]"
      style={{ backgroundColor: colors.page }}
    >
      <span
        className="grid w-9 gap-1 rounded-[5px] border p-1.5"
        style={{ backgroundColor: colors.card, borderColor: colors.cardBorder }}
      >
        <span
          className="block h-1 w-5 rounded-full"
          style={{ backgroundColor: colors.text }}
        />
        <span
          className="block h-0.5 w-full rounded-full opacity-70"
          style={{ backgroundColor: colors.muted }}
        />
        <span
          className="block h-0.5 w-4/5 rounded-full opacity-70"
          style={{ backgroundColor: colors.muted }}
        />
        <span
          className="mt-0.5 block h-1.5 w-4 rounded-sm"
          style={{ backgroundColor: colors.accent }}
        />
      </span>
    </span>
  );
}
