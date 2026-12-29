import { waitForCourseThumbnailCdnUrl } from "../courses/courseMedia";
import { mediaService } from "../services/media";

export interface CoverValue {
  coverMediaId: string | null;
  coverUrl: string | null;
}

/** A file that cannot be the picture; its message is for the person. */
export class CoverFileError extends Error {}

const MAX_BYTES = 8 * 1024 * 1024;

/**
 * Uploads a picture the way course banners are (presigned upload, then the
 * processed CDN image), so it is served from the same place at the same sizes.
 */
export async function uploadCover(file: File): Promise<CoverValue> {
  if (!file.type.startsWith("image/"))
    throw new CoverFileError("Choose an image file (JPG, PNG or WebP).");
  if (file.size > MAX_BYTES)
    throw new CoverFileError("Keep the image under 8 MB.");
  const presigned = await mediaService.presignMediaUpload({
    filename: file.name,
    contentType: file.type,
    fileSize: file.size,
    type: "image",
    visibility: "public",
  });
  await mediaService.uploadFileToPresignedUrl(presigned.uploadUrl, file);
  await mediaService.confirmUpload(presigned.mediaAssetId);
  return {
    coverMediaId: presigned.mediaAssetId,
    coverUrl: await waitForCourseThumbnailCdnUrl(presigned.mediaAssetId),
  };
}
