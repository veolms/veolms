import { InfoIcon as Info } from "@phosphor-icons/react/Info";
import type { ReactNode } from "react";
import "./lesson-editor.css";

/**
 * A calm blue note: a title and a few plain words under it, for something
 * the person should know but need not act on. Not an error and not a
 * warning.
 */
export function Notice({
  title,
  children,
  tone = "info",
}: {
  title: string;
  children: ReactNode;
  tone?: "info";
}) {
  return (
    <div
      role="note"
      data-notice-tone={tone}
      className="flex items-start gap-2.5 rounded-xl border border-(--le-notice-border) bg-(--le-notice-bg) px-3.5 py-3"
    >
      <Info
        size={18}
        weight="fill"
        aria-hidden="true"
        className="mt-px shrink-0 text-(--le-notice-icon)"
      />
      <div className="min-w-0">
        <p className="m-0 text-sm leading-snug font-bold text-(--le-notice-title)">
          {title}
        </p>
        <div className="mt-0.5 text-[calc(0.8125rem*var(--le-scale,1))] leading-normal text-(--le-text-2)">
          {children}
        </div>
      </div>
    </div>
  );
}
