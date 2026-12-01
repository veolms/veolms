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

import type { WorkerAnswer, WorkerRequest } from "./editWorker";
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

let worker: Worker | null = null;
let workerBroken = false;
let lastId = 0;
const waiting = new Map<
  number,
  { resolve: (result: Rendered) => void; reject: (error: Error) => void }
>();

function workerAvailable(): boolean {
  return (
    !workerBroken &&
    typeof Worker !== "undefined" &&
    typeof OffscreenCanvas !== "undefined" &&
    "convertToBlob" in OffscreenCanvas.prototype &&
    typeof createImageBitmap === "function"
  );
}

function failWaiting() {
  for (const { reject } of waiting.values()) {
    reject(new Error("The worker stopped."));
  }
  waiting.clear();
  worker?.terminate();
  worker = null;
}

function startWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL("./editWorker.ts", import.meta.url), {
    type: "module",
  });
  worker.onmessage = (event: MessageEvent<WorkerAnswer>) => {
    const answer = event.data;
    const asked = waiting.get(answer.id);
    waiting.delete(answer.id);
    if (!asked) return;
    if ("error" in answer) asked.reject(new Error(answer.error));
    else asked.resolve(answer);
  };
  // It could not start (an old browser, a blocked script): the page draws.
  worker.onerror = () => {
    workerBroken = true;
    failWaiting();
  };
  return worker;
}

async function renderInWorker(
  job: RenderJob,
  canvases: Map<string, HTMLCanvasElement>,
): Promise<Rendered> {
  const bitmaps: [string, ImageBitmap][] = [];
  for (const [id, canvas] of canvases) {
    bitmaps.push([id, await createImageBitmap(canvas)]);
  }
  const id = (lastId += 1);
  const request: WorkerRequest = { id, job, bitmaps };
  return new Promise<Rendered>((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    startWorker().postMessage(
      request,
      bitmaps.map(([, bitmap]) => bitmap),
    );
  });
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
