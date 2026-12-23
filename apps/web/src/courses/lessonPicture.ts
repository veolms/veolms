import { mediaService } from "../services/media";
import {
  getCourseThumbnailCdnUrl,
  type CourseThumbnailWidth,
} from "./courseMedia";

/**
 * The picture shown for a lesson: the one staff chose, else the frame the
 * transcoder grabbed from its video, else `fallback` (the course picture,
 * or nothing). A lesson's chosen picture is a public image, stored like the
 * course picture, so it is read from the same CDN copies.
 */
export function lessonPictureUrl({
  thumbnailMediaId,
  videoMediaId,
  fallback,
  width = 1280,
}: {
  thumbnailMediaId?: string | null;
  /** The lesson's video, when it is a video lesson. */
  videoMediaId?: string | null;
  fallback?: string;
  width?: CourseThumbnailWidth;
}): string | undefined {
  return (
    getCourseThumbnailCdnUrl(thumbnailMediaId, width) ??
    (videoMediaId
      ? mediaService.getVideoThumbnailUrl(videoMediaId, width)
      : fallback)
  );
}
