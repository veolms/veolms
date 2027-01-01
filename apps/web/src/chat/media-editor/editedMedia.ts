/**
 * An edited photo as a file: for sending, for the clipboard, for saving and
 * for its small preview. Drawn in a worker where the browser has what it
 * takes, otherwise in the page.
 */
import {
  cropRect,
  freeCanvas,
  type AnyCanvas,
  type ImageEdits,
  type LayerBitmaps,
  type Size,
} from "@veolms/image-editor";

import { renderInWorker, workerAvailable } from "./editWorkerClient";
import { paintLayers } from "./layerBitmaps";
import {
  renderEdited,
  renderSize,
  type Rendered,
  type RenderJob,
} from "./renderEdited";

/** Safari on iPhones refuses a canvas of more pixels (4096 × 4096). */
const SAFE_AREA = 4096 * 4096;
/** Saved copies on a computer: a 48 MP photo stays 48 MP. */
const LARGE_AREA = 64_000_000;

function isApplePhone(): boolean {
  return (
    /iP(hone|ad|od)/.test(navigator.userAgent) ||
    (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent))
  );
}

export interface EditedFormat {
  edge: number;
  format: RenderJob["format"];
  webp?: number;
  jpeg?: number;
}

function makePageCanvas(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function encodePageCanvas(canvas: AnyCanvas, type: string, quality: number) {
  return new Promise<Blob | null>((resolve) =>
    (canvas as HTMLCanvasElement).toBlob(resolve, type, quality),
  );
}

function renderInPage(
  job: RenderJob,
  bitmaps: LayerBitmaps,
): Promise<Rendered> {
  return renderEdited(job, bitmaps, {
    makeCanvas: makePageCanvas,
    decode: async (file) => {
      // The address is kept until the picture is drawn (Android Chrome may
      // only decode it then).
      const url = URL.createObjectURL(file);
      const image = new Image();
      image.src = url;
      try {
        await image.decode();
      } catch {
        URL.revokeObjectURL(url);
        throw new Error("This photo could not be read.");
      }
      return { image, release: () => URL.revokeObjectURL(url) };
    },
    encode: encodePageCanvas,
    acceptFlat: true,
  });
}

/** A small picture of the result, from the copy already on screen. */
export async function renderSmall(
  picture: CanvasImageSource,
  source: Size,
  edits: ImageEdits,
  edge: number,
): Promise<Blob> {
  const job: RenderJob = {
    file: new Blob(),
    source,
    edits,
    edge,
    area: SAFE_AREA,
    format: "smallest",
    webp: 0.86,
    jpeg: 0.88,
  };
  const { width } = renderSize(job);
  const bitmaps = await paintLayers(
    edits,
    width / cropRect(source, edits.frame).width,
  );
  try {
    const { blob } = await renderEdited(job, bitmaps, {
      makeCanvas: makePageCanvas,
      decode: () => Promise.resolve({ image: picture, release: () => {} }),
      encode: encodePageCanvas,
      acceptFlat: true,
    });
    return blob;
  } finally {
    for (const canvas of bitmaps.values()) freeCanvas(canvas);
  }
}

/** The photo with its edits, drawn from the original in one go. */
export async function renderEditedPhoto(
  file: Blob,
  source: Size,
  edits: ImageEdits,
  format: EditedFormat,
): Promise<Rendered> {
  const job: RenderJob = {
    file,
    source,
    edits,
    edge: format.edge,
    area: isApplePhone() ? SAFE_AREA : LARGE_AREA,
    format: format.format,
    webp: format.webp ?? 0.95,
    jpeg: format.jpeg ?? 0.95,
  };
  const size = renderSize(job);
  const scale = size.width / cropRect(source, edits.frame).width;
  const canvases = await paintLayers(edits, scale);
  try {
    if (workerAvailable()) {
      try {
        return await renderInWorker(job, canvases);
      } catch {
        // Drawn in the page instead, another way of reading the file too.
      }
    }
    return await renderInPage(job, canvases);
  } finally {
    for (const canvas of canvases.values()) freeCanvas(canvas);
  }
}

/** "photo.jpg" as "photo-edited.webp", after the file it became. */
export function editedName(name: string, type: string): string {
  const extension =
    type === "image/webp" ? ".webp" : type === "image/png" ? ".png" : ".jpg";
  return `${name.replace(/\.[^.]+$/, "")}-edited${extension}`;
}

/** Saves a file to the device, as a download link would. */
export function saveFile(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.rel = "noopener";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
