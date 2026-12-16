import type { ReactNode } from "react";

/**
 * A plain grey strip with a small icon: a fact about the tab the author
 * should know (who sees the answer, when the editorial opens). Anything
 * `trailing` sits at its right end.
 */
export function PlainStrip({
  icon,
  children,
  trailing,
}: {
  icon: ReactNode;
  children: ReactNode;
  trailing?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-[10px] border border-[color-mix(in_srgb,var(--text)_7%,transparent)] bg-[color-mix(in_srgb,var(--text)_4%,transparent)] px-3 py-2.5 text-[0.84375rem] leading-normal text-(--le-text-2)">
      <span className="flex shrink-0" aria-hidden="true">
        {icon}
      </span>
      <span className="min-w-0 flex-1">{children}</span>
      {trailing}
    </div>
  );
}
