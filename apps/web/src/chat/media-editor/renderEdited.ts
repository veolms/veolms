/**
 * A picture with its edits, drawn once at full quality. Runs in a worker
 * (editWorker.ts) and, where there is none, in the page (editedMedia.ts):
 * nothing here needs a document.
 */
import {
  contextOf,
  createGlLook,
  cropRect,
  drawColours,
  drawFrame,
  drawLayers,
  freeCanvas,
  lookOf,
  outputSize,
  type AnyCanvas,
  type ImageEdits,
  type LayerBitmaps,
  type MakeCanvas,
  type Size,
} from "@veolms/image-editor";

export interface RenderJob {
  file: Blob;
  /** The picture's size as shown (its EXIF orientation applied). */
  source: Size;
  edits: ImageEdits;
  /** The result's longest side, at most. */
  edge: number;
  /** The result's pixels, at most (a phone's canvas limit). */
  area: number;
  /** "smallest": WebP where there is one. "png": for the clipboard. */
  format: "smallest" | "png" | "keep";
  webp: number;
  jpeg: number;
}

export interface Rendered {
  blob: Blob;
  width: number;
  height: number;
}

/** Nothing was drawn: the caller tries another way of reading the file. */
export class BlankPictureError extends Error {}

export interface RenderTools {
  makeCanvas: MakeCanvas;
  /** `scale`: the size it will be drawn at (a big one is read smaller). */
  decode: (
    file: Blob,
    source: Size,
    scale: number,
  ) => Promise<{ image: CanvasImageSource; release: () => void }>;
  encode: (
    canvas: AnyCanvas,
    type: string,
    quality: number,
  ) => Promise<Blob | null>;
  /** The last way of reading the file: a flat result is the real one. */
  acceptFlat: boolean;
}

/** The size the result is drawn at. */
export function renderSize(
  job: Pick<RenderJob, "source" | "edits" | "edge" | "area">,
): Size {
  const size = outputSize(job.source, job.edits.frame, job.edge);
  const pixels = size.width * size.height;
  if (pixels <= job.area) return size;
  const scale = Math.sqrt(job.area / pixels);
  return {
    width: Math.max(1, Math.floor(size.width * scale)),
    height: Math.max(1, Math.floor(size.height * scale)),
  };
}

export async function renderEdited(
  job: RenderJob,
  bitmaps: LayerBitmaps,
  tools: RenderTools,
): Promise<Rendered> {
  const { width, height } = renderSize(job);
  const scale = width / cropRect(job.source, job.edits.frame).width;
  const decoded = await tools.decode(job.file, job.source, scale);
  const canvas = tools.makeCanvas(width, height);
  const look = lookOf(job.edits.adjust);
  const glCanvas = look ? tools.makeCanvas(1, 1) : null;
  const gl = glCanvas ? createGlLook(glCanvas, true) : null;
  try {
    // In the page's own memory: nothing is held twice (and it is read back
    // to be encoded anyway).
    const context = contextOf(canvas, { willReadFrequently: true });
    const options = {
      source: job.source,
      edits: job.edits,
      width,
      height,
      makeCanvas: tools.makeCanvas,
      gl,
    };
    drawFrame(context, decoded.image, options);
    // A 48 MP photo takes 200 MB: let go before anything else is made.
    decoded.release();
    drawColours(context, options);
    // A picture of one flat colour may be one that did not draw (Android
    // Chrome, 21 Nov 2026). Looked at before the layers hide it.
    if (!tools.acceptFlat && isFlat(canvas, tools.makeCanvas)) {
      throw new BlankPictureError("The picture came out blank.");
    }
    drawLayers(context, bitmaps, options);
    const blob = await encodeCanvas(canvas, job, tools.encode);
    return { blob, width, height };
  } finally {
    decoded.release();
    gl?.dispose();
    freeCanvas(canvas);
  }
}

async function encodeCanvas(
  canvas: AnyCanvas,
  job: Pick<RenderJob, "format" | "file" | "webp" | "jpeg">,
  encode: RenderTools["encode"],
): Promise<Blob> {
  const tryType = async (type: string, quality: number) => {
    const blob = await encode(canvas, type, quality);
    return blob && blob.type === type ? blob : null;
  };
  let blob: Blob | null = null;
  if (job.format === "png") {
    blob = await tryType("image/png", 1);
  } else if (job.format === "smallest") {
    blob = await tryType("image/webp", job.webp);
  } else if (job.file.type === "image/webp") {
    blob = await tryType("image/webp", job.webp);
  } else if (job.file.type === "image/png") {
    blob = await tryType("image/png", 1);
  }
  // No WebP from a canvas (Safari). JPEG has no transparency: a picture
  // that has some stays PNG.
  blob ??= hasTransparency(canvas)
    ? await tryType("image/png", 1)
    : await tryType("image/jpeg", job.jpeg);
  blob ??= await tryType("image/png", 1);
  if (!blob) throw new Error("This photo could not be prepared.");
  return blob;
}

/** Any pixel not solid, read a strip at a time. */
export function hasTransparency(canvas: AnyCanvas): boolean {
  const context = contextOf(canvas);
  const rows = 256;
  for (let top = 0; top < canvas.height; top += rows) {
    const { data } = context.getImageData(
      0,
      top,
      canvas.width,
      Math.min(rows, canvas.height - top),
    );
    for (let i = 3; i < data.length; i += 4) {
      if (data[i]! < 250) return true;
    }
  }
  return false;
}

/** One flat colour, looked at 16 × 16. */
function isFlat(canvas: AnyCanvas, makeCanvas: MakeCanvas): boolean {
  const probe = makeCanvas(16, 16);
  const context = contextOf(probe, { willReadFrequently: true });
  context.drawImage(canvas, 0, 0, 16, 16);
  const { data } = context.getImageData(0, 0, 16, 16);
  freeCanvas(probe);
  for (let i = 4; i < data.length; i += 1) {
    if (Math.abs(data[i]! - data[i % 4]!) > 6) return false;
  }
  return true;
}
