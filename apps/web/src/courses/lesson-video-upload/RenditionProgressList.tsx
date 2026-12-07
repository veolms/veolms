import {
  renditionProgressSchema,
  type RenditionProgress,
  type RenditionStatus,
} from "@veolms/contracts";

const renditionListSchema = renditionProgressSchema.array();

/**
 * The per-quality rows a progress event carries when the built-in media
 * worker encodes the video (`renditions`), or null when it has none: the
 * other processing methods report one percentage only.
 */
export function readRenditionProgress(
  payload: unknown,
): RenditionProgress[] | null {
  if (!payload || typeof payload !== "object" || !("renditions" in payload)) {
    return null;
  }
  const parsed = renditionListSchema.safeParse(payload.renditions);
  return parsed.success && parsed.data.length > 0 ? parsed.data : null;
}

const STATUS_WORDS: Record<RenditionStatus, string> = {
  pending: "Waiting",
  processing: "Processing",
  ready: "Ready",
  failed: "Failed",
  not_applicable: "Skipped",
};

const STATUS_TONES: Record<RenditionStatus, string> = {
  pending: "text-(--muted)",
  processing: "text-(--accent)",
  ready: "text-(--success)",
  failed: "text-rose-500",
  not_applicable: "text-(--muted)",
};

/** One line per quality: 1080p Ready, 720p Processing, … */
export function RenditionProgressList({
  renditions,
}: {
  renditions: readonly RenditionProgress[];
}) {
  return (
    <ul
      aria-label="Qualities"
      className="m-0 grid list-none gap-1 p-0 text-[0.78rem] sm:grid-cols-2"
    >
      {renditions.map((rendition) => (
        <li
          key={rendition.quality}
          className="flex items-center justify-between gap-3 rounded-lg bg-[color-mix(in_srgb,var(--text)_5%,transparent)] px-2.5 py-1.5"
        >
          <span className="font-semibold text-(--text)">
            {rendition.quality}
          </span>
          <span className={`font-medium ${STATUS_TONES[rendition.status]}`}>
            {STATUS_WORDS[rendition.status]}
          </span>
        </li>
      ))}
    </ul>
  );
}
