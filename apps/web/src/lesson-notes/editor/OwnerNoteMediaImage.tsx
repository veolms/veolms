import { useMediaDelivery } from "../../services/media";
import type { NoteMediaImageProps } from "../blocks";

/**
 * A stored picture in the owner's notes, before or after publishing: its
 * address comes from the media route owners preview their files with.
 */
export function OwnerNoteMediaImage({
  mediaId,
  alt,
  className = "",
}: NoteMediaImageProps) {
  const delivery = useMediaDelivery(mediaId);
  const url = delivery.data?.url;
  if (!url) {
    return (
      <span
        role="img"
        aria-label={alt}
        aria-busy={delivery.isPending || undefined}
        className={`block aspect-video bg-(--note-default-bg) ${delivery.isPending ? "motion-safe:animate-pulse" : ""} ${className}`}
      />
    );
  }
  return (
    <img
      src={url}
      alt={alt}
      loading="lazy"
      decoding="async"
      className={className}
    />
  );
}
