import { InfoIcon as Info } from "@phosphor-icons/react/Info";
import type { ReactNode } from "react";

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
      className="flex items-start gap-2.5 rounded-xl border border-[#34476b] bg-[#1f2b40] px-3.5 py-3"
    >
      <Info
        size={18}
        weight="fill"
        aria-hidden="true"
        className="mt-px shrink-0 text-[#9db4ff]"
      />
      <div className="min-w-0">
        <p className="m-0 text-sm leading-snug font-bold text-[#eef2f8]">
          {title}
        </p>
        <div className="mt-0.5 text-[0.8125rem] leading-normal text-[#cdd8ea]">
          {children}
        </div>
      </div>
    </div>
  );
}
