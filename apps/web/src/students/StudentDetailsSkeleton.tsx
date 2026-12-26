export function StudentDetailsSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true">
      {["h-24", "h-40", "h-32"].map((height) => (
        <div
          key={height}
          className={`${height} animate-pulse rounded-2xl bg-(--hover)`}
        />
      ))}
    </div>
  );
}
