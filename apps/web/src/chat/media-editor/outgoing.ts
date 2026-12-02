/** Picked files with their edits, as the sending queue takes them. */
import {
  hasEdits,
  hasVideoEdits,
  outputSize,
  clipRange,
  type ImageEdits,
} from "@veolms/image-editor";

import type { OutgoingFile } from "../../services/chat";
import { chatMediaEdits } from "../../store/chatMediaEdits.store";
import { PHOTO_QUALITY, type SendQuality } from "../mediaQuality";
import { renderEditedPhoto } from "./editedMedia";
import { makeEditedPreview } from "./useImageEdits";
import { renderEditedVideo } from "./videoEdits";

/** The file's edits; a text left empty is none. */
function editsOf(file: OutgoingFile): ImageEdits | null {
  const edits = chatMediaEdits.get(file.localId).image?.present ?? null;
  if (!edits) return null;
  const layers = edits.layers.filter(
    (layer) => layer.kind !== "text" || layer.text.trim() !== "",
  );
  const kept =
    layers.length === edits.layers.length ? edits : { ...edits, layers };
  return hasEdits(kept) ? kept : null;
}

function previewIsCurrent(file: OutgoingFile): boolean {
  const { image, previewOf } = chatMediaEdits.get(file.localId);
  return !hasEdits(image?.present) || previewOf === image?.present;
}

/** Whether every edited photo's small picture shows its last edit. */
export function previewsReady(files: readonly OutgoingFile[]): boolean {
  return files.every(previewIsCurrent);
}

/** Longest a Send waits for the small pictures (the full ones come after). */
const PREVIEW_WAIT_MS = 1_200;

export async function finishPreviews(files: readonly OutgoingFile[]) {
  await Promise.race([
    Promise.all(
      files
        .filter((file) => !previewIsCurrent(file))
        .map((file) => makeEditedPreview(file)),
    ),
    new Promise((resolve) => setTimeout(resolve, PREVIEW_WAIT_MS)),
  ]);
}

/** The files as they go into the queue; their edits are taken over. */
export function takeEdited(
  files: readonly OutgoingFile[],
  quality: SendQuality,
): OutgoingFile[] {
  return files.map((file) => {
    const state = chatMediaEdits.get(file.localId);
    const edits = file.kind === "image" ? editsOf(file) : null;
    const video = state.video?.present ?? null;
    if (edits && file.width && file.height) {
      const size = outputSize(
        { width: file.width, height: file.height },
        edits.frame,
        PHOTO_QUALITY[quality].edge,
      );
      const preview = state.previewUrl;
      chatMediaEdits.forget(file.localId, true);
      if (preview && file.previewUrl) {
        // Still on screen for a moment.
        const original = file.previewUrl;
        setTimeout(() => URL.revokeObjectURL(original), 5_000);
      }
      return {
        ...file,
        edits,
        source: { width: file.width, height: file.height },
        width: size.width,
        height: size.height,
        previewUrl: preview ?? file.previewUrl,
      };
    }
    chatMediaEdits.forget(file.localId);
    if (file.kind === "video" && video && hasVideoEdits(video)) {
      const seconds = (file.durationMs ?? 0) / 1000;
      return {
        ...file,
        videoEdits: video,
        durationMs: Math.round(clipRange(video, seconds).length * 1000),
      };
    }
    return file;
  });
}

type Prepared = Pick<
  OutgoingFile,
  "file" | "mimeType" | "name" | "width" | "height" | "durationMs"
>;

function withExtension(name: string, type: string): string {
  const extension =
    type === "image/webp" ? ".webp" : type === "image/png" ? ".png" : ".jpg";
  return name.replace(/\.[^.]+$/, "") + extension;
}

/**
 * The edited copy that is sent. It throws rather than let the file go
 * unedited: what was blurred, covered or cut away must never be sent.
 */
export async function prepareEdited(
  file: OutgoingFile,
  quality: SendQuality,
  onProgress: (fraction: number) => void,
): Promise<Prepared> {
  const original = file.original ?? file.file;
  if (file.edits && file.source) {
    const settings = PHOTO_QUALITY[quality];
    const result = await renderEditedPhoto(original, file.source, file.edits, {
      edge: settings.edge,
      format: "smallest",
      webp: settings.webp,
      jpeg: settings.jpeg,
    });
    return {
      file: result.blob,
      mimeType: result.blob.type,
      name: withExtension(file.name, result.blob.type),
      width: result.width,
      height: result.height,
    };
  }
  if (file.videoEdits) {
    return renderEditedVideo(
      original,
      file.name,
      file.videoEdits,
      quality,
      onProgress,
    );
  }
  throw new Error("Nothing to prepare.");
}
