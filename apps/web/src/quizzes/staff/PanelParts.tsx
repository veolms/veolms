import type { ReactNode } from "react";

/** A grey group of the side panel. */
export const panelCardClasses =
  "overflow-clip rounded-[14px] bg-(--surface-strong)";
export const panelLineClasses =
  "border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)]";

/** Facts two beside each other: the name at the left, the value at the right. */
export function Pairs({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="m-0 grid grid-cols-2">
      {items.map(([name, value], index) => (
        <div
          key={name}
          className={`flex min-h-11 min-w-0 items-center justify-between gap-2 px-3.5 whitespace-nowrap max-[350px]:px-2.5 ${panelLineClasses} ${index % 2 ? "border-l" : ""} ${index < 2 ? "first-of-type:border-t-0 [&:nth-child(2)]:border-t-0 in-data-[ruled]:border-t!" : ""}`}
        >
          <dt className="text-[0.8125rem] text-(--muted)">{name}</dt>
          <dd className="m-0 flex items-center gap-1.5 text-sm font-semibold text-(--text)">
            {value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function Nothing({ children }: { children: ReactNode }) {
  return <p className="m-0 text-sm/5.5 text-(--muted)">{children}</p>;
}

export function Failed({
  children,
  onRetry,
}: {
  children: ReactNode;
  onRetry: () => void;
}) {
  return (
    <p role="alert" className="m-0 text-sm text-(--muted)">
      {children}{" "}
      <button
        type="button"
        onClick={onRetry}
        className="min-h-10 cursor-pointer border-0 bg-transparent p-0 text-sm! font-semibold! text-(--accent-ink,var(--accent)) hover:underline"
      >
        Try again
      </button>
    </p>
  );
}

export function Loading() {
  return (
    <div aria-busy="true" aria-label="Loading" className="grid gap-3">
      {[0, 1, 2].map((row) => (
        <span
          key={row}
          className="block h-14 rounded-[14px] bg-(--surface-strong)"
        />
      ))}
    </div>
  );
}
