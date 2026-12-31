import type { ReactNode, Ref } from "react";
import { HAIRLINE } from "../../coding-practice/shared/ui";

/** A quiet row: a label on the left, the answer on the right. */
export function OverviewRow({
  ref,
  title,
  caption,
  children,
}: {
  ref?: Ref<HTMLElement>;
  title: string;
  caption?: string;
  children: ReactNode;
}) {
  return (
    <section
      ref={ref}
      aria-label={title}
      className={`grid gap-x-11 gap-y-3.5 border-t py-8 first:border-t-0 first:pt-2 min-[700px]:grid-cols-[11rem_minmax(0,1fr)] ${HAIRLINE}`}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3.5 min-[700px]:block">
        <h2 className="text-[1.0625rem] font-bold text-(--text)">{title}</h2>
        {caption ? (
          <p className="text-sm text-(--muted) min-[700px]:mt-1">{caption}</p>
        ) : null}
      </div>
      <div className="grid min-w-0 gap-4 text-base text-(--text-secondary)">
        {children}
      </div>
    </section>
  );
}

/** Staff's Markdown at this page's body size. */
export const OVERVIEW_PROSE =
  "max-w-[60ch] [&>div]:text-base! [&>div]:leading-relaxed!";
