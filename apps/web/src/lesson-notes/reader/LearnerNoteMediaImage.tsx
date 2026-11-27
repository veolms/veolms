import { createContext, useContext, useState } from "react";
import { useLearnerNoteMediaLink } from "../../services/lesson-notes";
import type { NoteMediaImageProps } from "../blocks";

/** Which lesson's notes the pictures belong to. */
export const LearnerNoteMediaContext = createContext<{
  courseId: string | undefined;
  lessonId: string | undefined;
}>({ courseId: undefined, lessonId: undefined });

/**
 * A picture of the learner's notes, from a short-lived address the notes'
 * media route gives (only for pictures in that lesson's published notes).
 * The space it will take is held while the address is fetched.
 */
export function LearnerNoteMediaImage({
  mediaId,
  alt,
  className = "",
}: NoteMediaImageProps) {
  const { courseId, lessonId } = useContext(LearnerNoteMediaContext);
  const link = useLearnerNoteMediaLink(courseId, lessonId, mediaId);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const url = link.data?.url;

  if (!url || link.isError) {
    return (
      <span
        role="img"
        aria-label={alt}
        aria-busy={link.isPending || undefined}
        className={`aspect-video bg-(--note-default-bg) ${link.isPending ? "motion-safe:animate-pulse" : ""} ${className}`}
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
      onError={() => {
        // The address may have run out while the page stayed open: ask for
        // a new one, once per address.
        if (failedUrl === url) return;
        setFailedUrl(url);
        void link.refetch();
      }}
    />
  );
}
