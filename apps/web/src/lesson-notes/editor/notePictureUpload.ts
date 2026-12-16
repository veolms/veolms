import { MEDIA_MAX_SIZES, type NoteTimelinePicture } from "@veolms/contracts";
import { mediaService } from "../../services/media";
import { isSvgFile, svgPictureNode } from "./svgPictures";

/** The picture types that can be uploaded by hand besides SVG. */
export const RASTER_PICTURE_TYPES = [
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
] as const;

const RASTER_EXTENSION = /\.(png|jpe?g|gif|webp)$/i;
const ALT_MAX_LENGTH = 500;

export const UPLOADING_PICTURE_MESSAGE = "Uploading picture…";

/** What a file input accepts for a picture: the raster types and SVG. */
export const PICTURE_FILE_ACCEPT = [
  ...RASTER_PICTURE_TYPES,
  ".svg",
  "image/svg+xml",
].join(",");

/** Whether a file is a PNG, JPEG, GIF or WebP picture. */
export function isRasterPicture(file: File): boolean {
  return (
    (RASTER_PICTURE_TYPES as readonly string[]).includes(file.type) ||
    (file.type === "" && RASTER_EXTENSION.test(file.name))
  );
}

/** A file's name without its extension, as the picture's description. */
export function pictureAltOf(file: File): string {
  return file.name.replace(/\.[^.]+$/, "").slice(0, ALT_MAX_LENGTH);
}

/**
 * Uploads a picture as protected media: presign, PUT to the storage address,
 * then confirm. Nothing is uploaded for a file over the size limit.
 */
export async function uploadNotePicture(
  file: File,
  signal: AbortSignal,
): Promise<{ mediaId: string } | { problem: string }> {
  if (file.size > MEDIA_MAX_SIZES.image) {
    return { problem: `${file.name} is larger than 10 MB.` };
  }
  try {
    const presigned = await mediaService.presignMediaUpload({
      filename: file.name,
      contentType: file.type,
      fileSize: file.size,
      type: "image",
      visibility: "protected",
    });
    await mediaService.uploadFileToPresignedUrl(
      presigned.uploadUrl,
      file,
      undefined,
      signal,
    );
    await mediaService.confirmUpload(presigned.mediaAssetId);
    return { mediaId: presigned.mediaAssetId };
  } catch {
    return {
      problem: `${file.name} could not be uploaded. Try adding it again.`,
    };
  }
}

/**
 * A chosen file as a picture for a slot: an SVG is read, any other picture
 * is uploaded. What is wrong with it comes back as a problem.
 */
export async function notePictureFromFile(
  file: File,
  upload: typeof uploadNotePicture,
  signal: AbortSignal,
): Promise<NoteTimelinePicture | { problem: string }> {
  const alt = pictureAltOf(file);
  if (isSvgFile(file)) {
    const result = await svgPictureNode(file);
    if ("problem" in result) return result;
    return { svg: result.node.attrs?.svg as string, alt };
  }
  if (!isRasterPicture(file)) {
    return {
      problem: `${file.name} is not a PNG, JPEG, GIF, WebP or SVG picture.`,
    };
  }
  const uploaded = await upload(file, signal);
  return "problem" in uploaded ? uploaded : { mediaId: uploaded.mediaId, alt };
}
