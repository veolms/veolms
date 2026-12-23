import type { ReactNode } from "react";

import { cn } from "../../lib/utils";
import { surfaceClass } from "../../workshops/workshopHelpers";
import { formatCount } from "../marketingHelpers";
import { CardHeader, dividerClass } from "../marketingUi";

export interface Figure {
  label: string;
  value: string;
  /** Beside it: "42%", "of 120". */
  detail?: string;
}

export const percentOf = (part: number, whole: number) =>
  whole ? `${Math.round((part / whole) * 100)}%` : "";

export const orderCount = (orders: number) =>
  `${formatCount(orders)} ${orders === 1 ? "order" : "orders"}`;

/** What came of a campaign: how far it is, its numbers, and what failed. */
export function ResultsCard({
  description,
  progress,
  figures,
  problems,
  children,
}: {
  description: string;
  /** While it is going out. */
  progress: { done: number; total: number } | null;
  figures: readonly Figure[];
  /** Why some people were not sent it. */
  problems: readonly { label: string; count: number }[];
  /** Beside the title. */
  children?: ReactNode;
}) {
  return (
    <section aria-label="Results" className={cn(surfaceClass, "min-w-0")}>
      <CardHeader title="Results" description={description}>
        {children}
      </CardHeader>
      {progress && progress.total > 0 ? (
        <div className="grid gap-1 px-4 pt-4 sm:px-7">
          <progress
            value={progress.done}
            max={progress.total}
            aria-label="Sending progress"
            className="h-2 w-full accent-(--accent)"
          />
          <p className="m-0 text-[12px] text-(--muted)">
            {progress.done
              ? `${formatCount(progress.done)} of ${formatCount(progress.total)} done`
              : "Starts within a minute."}
          </p>
        </div>
      ) : null}
      <dl className="m-0 grid grid-cols-2 gap-3 p-4 sm:grid-cols-4 sm:px-7">
        {figures.map(({ label, value, detail }) => (
          <div
            key={label}
            className={cn(
              "min-w-0 rounded-xl border bg-[color-mix(in_srgb,var(--canvas)_40%,var(--surface))] px-4 py-3",
              dividerClass,
            )}
          >
            <dt className="text-[12px] font-medium text-(--muted)">{label}</dt>
            <dd className="m-0 mt-0.5 flex flex-wrap items-baseline gap-x-1.5 text-xl font-bold tracking-tight text-(--text)">
              {value}
              {detail ? (
                <span className="text-xs font-medium tracking-normal text-(--muted)">
                  {detail}
                </span>
              ) : null}
            </dd>
          </div>
        ))}
      </dl>
      {problems.length ? (
        <div className="px-4 pb-4 sm:px-7 sm:pb-6">
          <h3 className="m-0 text-[13px] font-semibold text-(--text)">
            Why some weren’t sent
          </h3>
          <ul className="m-0 mt-1 grid list-none gap-1 p-0 text-[13px] text-(--muted)">
            {problems.map(({ label, count }) => (
              <li key={label} className="flex justify-between gap-3">
                <span className="min-w-0">{label}</span>
                <span className="font-semibold text-(--text)">
                  {formatCount(count)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
