import { VideoConferenceIcon as VideoConference } from "@phosphor-icons/react/VideoConference";

export function WorkshopsListLoadingRows() {
  return (
    <div className="grid gap-2.5 px-3 py-3 sm:gap-3 sm:px-7 sm:py-5">
      {[1, 2, 3].map((item) => (
        <div
          key={item}
          className="h-24 animate-pulse rounded-xl bg-(--canvas) sm:h-20"
        />
      ))}
    </div>
  );
}

export function CoverThumb({
  coverUrl,
  title,
  className = "sm:w-28",
}: {
  coverUrl: string | null;
  title: string;
  /** The width beside its text; full width above it. */
  className?: string;
}) {
  return coverUrl ? (
    <img
      src={coverUrl}
      alt=""
      loading="lazy"
      className={`aspect-video w-full rounded-lg object-cover ${className}`}
    />
  ) : (
    <div
      aria-hidden="true"
      className={`flex aspect-video w-full items-center justify-center rounded-lg bg-(--accent)/10 text-(--accent-ink,var(--accent)) ${className}`}
      title={title}
    >
      <VideoConference size={24} weight="duotone" />
    </div>
  );
}
