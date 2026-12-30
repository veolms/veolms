import type { Icon, IconWeight } from "@phosphor-icons/react";

export interface StatBox {
  label: string;
  /** Left out while it loads: a dash. */
  value: string | number | undefined;
  icon: Icon;
  /** "fill" unless the box says otherwise. */
  weight?: IconWeight;
  /** The icon's colour. */
  color: string;
}

/**
 * The numbers on top of a list (Students, Tasks). A phone has one box cut in
 * four; from 640px of the surrounding `@container`, all in one row (two to five).
 */
export function StatBoxes({ stats }: { stats: readonly StatBox[] }) {
  return (
    <dl
      className={`m-0 mb-4 grid grid-cols-2 gap-px overflow-hidden rounded-2xl bg-[color-mix(in_srgb,var(--text)_8%,transparent)] @min-[640px]:gap-3 @min-[640px]:overflow-visible @min-[640px]:rounded-none @min-[640px]:bg-transparent ${stats.length === 5 ? "@min-[640px]:grid-cols-5" : stats.length === 4 ? "@min-[640px]:grid-cols-4" : stats.length === 2 ? "@min-[640px]:grid-cols-2" : "@min-[640px]:grid-cols-3"}`}
    >
      {stats.map(
        ({ label, value, icon: StatIcon, weight = "fill", color }, index) => (
          <div
            key={label}
            className={`grid grid-cols-[auto_minmax(0,1fr)] content-center items-center gap-x-2 bg-(--card-surface) px-3.5 py-3 @min-[640px]:h-18 @min-[640px]:gap-x-2.5 @min-[640px]:rounded-2xl @min-[640px]:px-3 ${stats.length !== 1 && stats.length % 2 === 1 && index === stats.length - 1 ? "col-span-2 @min-[640px]:col-span-1" : ""}`}
          >
            <span
              aria-hidden="true"
              style={{ color }}
              className="grid place-items-center @min-[640px]:row-span-2 @min-[640px]:size-9 @min-[640px]:rounded-full @min-[640px]:bg-(--surface-strong)"
            >
              <StatIcon size={18} weight={weight} />
            </span>
            <dt
              className={`min-w-0 text-xs/4 font-medium text-(--muted) ${stats.length === 5 ? "" : "@min-[640px]:whitespace-nowrap"}`}
            >
              {label}
            </dt>
            <dd className="col-span-2 m-0 mt-1 text-[1.35rem]/7 font-bold tracking-[-0.03em] text-(--text) @min-[640px]:col-span-1 @min-[640px]:mt-0">
              {value === undefined ? (
                <span className="opacity-40">–</span>
              ) : (
                value.toLocaleString()
              )}
            </dd>
          </div>
        ),
      )}
    </dl>
  );
}
