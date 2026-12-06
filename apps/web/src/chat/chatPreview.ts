import { CHAT_PREVIEW_WIDTH, type ChatPreviewMime } from "@veolms/contracts";

/** The bubble picture: a small image the sender's browser makes. */
export interface ChatPreview {
  blob: Blob;
  mimeType: ChatPreviewMime;
}

interface PreviewSource {
  kind: "image" | "video" | "audio" | "file";
  mimeType: string;
  blob: Blob;
}

/** A video's still, or a PDF's page: long enough, then give up. */
const MEDIA_TIMEOUT_MS = 15_000;
/** A bigger PDF is not drawn here: its card shows the kind's icon. */
const PDF_MAX_BYTES = 25 * 1024 * 1024;
/** The bubble's tallest and widest shape (MessageAttachments' ratio). */
const MAX_RATIO = 1.6;
const MIN_RATIO = 0.6;

/**
 * The canvas: `CHAT_PREVIEW_WIDTH` wide (never enlarged), shaped like the
 * bubble. Cropping to that shape keeps a very tall or wide file's preview
 * small (and matches how the bubble shows it).
 */
function canvasShape(width: number, height: number) {
  const ratio = Math.min(MAX_RATIO, Math.max(MIN_RATIO, height / width));
  const canvasWidth = Math.min(
    CHAT_PREVIEW_WIDTH,
    Math.max(1, Math.round(width)),
  );
  return {
    width: canvasWidth,
    height: Math.max(1, Math.round(canvasWidth * ratio)),
  };
}

/** Draws `source` as `object-cover` would: fill the canvas, crop the rest. */
function drawCover(
  context: CanvasRenderingContext2D,
  source: CanvasImageSource,
  sourceWidth: number,
  sourceHeight: number,
  targetWidth: number,
  targetHeight: number,
) {
  const sourceRatio = sourceWidth / sourceHeight;
  const targetRatio = targetWidth / targetHeight;
  let cropWidth = sourceWidth;
  let cropHeight = sourceHeight;
  let sourceX = 0;
  let sourceY = 0;
  if (sourceRatio > targetRatio) {
    cropWidth = sourceHeight * targetRatio;
    sourceX = (sourceWidth - cropWidth) / 2;
  } else {
    cropHeight = sourceWidth / targetRatio;
    sourceY = (sourceHeight - cropHeight) / 2;
  }
  context.drawImage(
    source,
    sourceX,
    sourceY,
    cropWidth,
    cropHeight,
    0,
    0,
    targetWidth,
    targetHeight,
  );
}

function toBlob(
  canvas: HTMLCanvasElement,
  type: string,
  quality: number,
): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

/** WebP when the browser can, JPEG otherwise (all modern browsers can). */
async function encode(canvas: HTMLCanvasElement): Promise<ChatPreview | null> {
  if (canvas.width === 0 || canvas.height === 0) return null;
  const webp = await toBlob(canvas, "image/webp", 0.8);
  if (webp) return { blob: webp, mimeType: "image/webp" };
  const jpeg = await toBlob(canvas, "image/jpeg", 0.82);
  return jpeg ? { blob: jpeg, mimeType: "image/jpeg" } : null;
}

function canvasFor(width: number, height: number) {
  const size = canvasShape(width, height);
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  return canvas;
}

async function imagePreview(blob: Blob): Promise<ChatPreview | null> {
  let bitmap: ImageBitmap | null = null;
  let url: string | null = null;
  let image: HTMLImageElement | null = null;
  try {
    if (typeof createImageBitmap === "function") {
      try {
        bitmap = await createImageBitmap(blob, {
          imageOrientation: "from-image",
        });
      } catch {
        bitmap = null;
      }
    }
    if (!bitmap) {
      url = URL.createObjectURL(blob);
      image = new Image();
      image.src = url;
      await image.decode();
    }
    const width = bitmap?.width ?? image?.naturalWidth ?? 0;
    const height = bitmap?.height ?? image?.naturalHeight ?? 0;
    if (!width || !height) return null;
    const canvas = canvasFor(width, height);
    const context = canvas.getContext("2d");
    if (!context) return null;
    // A GIF: its first frame, as the bubble shows it.
    drawCover(
      context,
      (bitmap ?? image)!,
      width,
      height,
      canvas.width,
      canvas.height,
    );
    return await encode(canvas);
  } finally {
    bitmap?.close();
    if (url) URL.revokeObjectURL(url);
  }
}

function waitFor(
  target: EventTarget,
  event: string,
  timeout: number,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("Media timed out"));
    }, timeout);
    const cleanup = () => {
      clearTimeout(timer);
      target.removeEventListener(event, onEvent);
      target.removeEventListener("error", onError);
    };
    const onEvent = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error("Media could not be read"));
    };
    target.addEventListener(event, onEvent);
    target.addEventListener("error", onError);
  });
}

async function videoPreview(blob: Blob): Promise<ChatPreview | null> {
  const url = URL.createObjectURL(blob);
  const video = document.createElement("video");
  video.preload = "auto";
  video.muted = true;
  video.playsInline = true;
  video.src = url;
  try {
    if (video.readyState < 2) {
      await waitFor(video, "loadeddata", MEDIA_TIMEOUT_MS);
    }
    // The same still the chat used to draw from the video itself.
    const duration = Number.isFinite(video.duration) ? video.duration : 0;
    const at = Math.min(0.1, duration / 2);
    if (at > 0) {
      video.currentTime = at;
      await waitFor(video, "seeked", MEDIA_TIMEOUT_MS);
    }
    const canvas = canvasFor(video.videoWidth, video.videoHeight);
    const context = canvas.getContext("2d");
    if (!context) return null;
    drawCover(
      context,
      video,
      video.videoWidth,
      video.videoHeight,
      canvas.width,
      canvas.height,
    );
    return await encode(canvas);
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}

async function pdfPreview(blob: Blob): Promise<ChatPreview | null> {
  if (blob.size > PDF_MAX_BYTES) return null;
  // pdf.js is loaded only when a PDF is sent with a preview to make.
  const { drawPdfFirstPage } = await import("./PdfFirstPage");
  const data = new Uint8Array(await blob.arrayBuffer());
  const { image } = await drawPdfFirstPage(data, {
    crop: true,
    width: CHAT_PREVIEW_WIDTH,
  });
  const jpeg = await (await fetch(image)).blob();
  return jpeg.size > 0 ? { blob: jpeg, mimeType: "image/jpeg" } : null;
}

/**
 * Makes a file's bubble picture in this browser: a photo at up to 576 px,
 * a video's first still, or a PDF's first page. Null when it cannot be made
 * (the chat then shows the kind's icon).
 */
export async function createChatPreview(
  source: PreviewSource,
): Promise<ChatPreview | null> {
  try {
    if (source.kind === "image") return await imagePreview(source.blob);
    if (source.kind === "video") return await videoPreview(source.blob);
    if (source.kind === "file" && source.mimeType === "application/pdf") {
      return await pdfPreview(source.blob);
    }
    return null;
  } catch {
    return null;
  }
}
