// In the light themes the canvas alone is almost the colour of the list.
const barClass =
  "bg-[color-mix(in_srgb,var(--text)_7%,var(--canvas))] [:root[data-theme=dark]_&]:bg-(--canvas)";

export function CouponsTableLoadingRows() {
  return (
    <div aria-busy="true" aria-label="Loading coupons" className="grid">
      {[1, 2, 3, 4, 5].map((item) => (
        <div
          key={item}
          className="flex items-center gap-4.5 border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)] px-5.5 py-4 last:border-b-0 group-data-compact/coupons:gap-3 group-data-compact/coupons:px-3.5"
        >
          <span
            className={`h-10 w-19 shrink-0 animate-pulse rounded-[10px] ${barClass}`}
          />
          <span className="grid flex-1 gap-2">
            <span className={`h-3.5 w-28 animate-pulse rounded ${barClass}`} />
            <span
              className={`h-3 w-full max-w-72 animate-pulse rounded ${barClass}`}
            />
          </span>
        </div>
      ))}
    </div>
  );
}
