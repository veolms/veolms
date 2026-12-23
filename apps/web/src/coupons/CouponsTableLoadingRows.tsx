export function CouponsTableLoadingRows() {
  return (
    <div aria-busy="true" aria-label="Loading coupons" className="grid">
      {[1, 2, 3, 4, 5].map((item) => (
        <div
          key={item}
          className="flex items-center gap-3.5 border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)] px-3 py-2.75 last:border-b-0 sm:px-5"
        >
          <span className="h-10 w-19 shrink-0 animate-pulse rounded-[10px] bg-(--canvas)" />
          <span className="grid flex-1 gap-2">
            <span className="h-3.5 w-28 animate-pulse rounded bg-(--canvas)" />
            <span className="h-3 w-full max-w-72 animate-pulse rounded bg-(--canvas)" />
          </span>
        </div>
      ))}
    </div>
  );
}
