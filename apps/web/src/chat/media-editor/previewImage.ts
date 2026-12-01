/**
 * The picture being edited, at screen size: read once from the original and
 * kept for the few pictures last shown (a phone can't hold ten).
 */
import { contextOf, freeCanvas, type Size } from "@veolms/image-editor";
import { useEffect, useState } from "react";

export type Preview = ImageBitmap | HTMLCanvasElement;

const KEPT = 3;
const kept = new Map<string, Promise<Preview>>();

function previewEdge(): number {
  const screen = Math.max(window.innerWidth, window.innerHeight);
  const density = Math.min(2, window.devicePixelRatio || 1);
  return Math.min(2048, Math.max(1024, Math.round(screen * density)));
}

async function read(file: Blob, source: Size): Promise<Preview> {
  const scale = Math.min(
    1,
    previewEdge() / Math.max(source.width, source.height),
  );
  const width = Math.max(1, Math.round(source.width * scale));
  const height = Math.max(1, Math.round(source.height * scale));
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file, {
        imageOrientation: "from-image",
        ...(scale < 1
          ? {
              resizeWidth: width,
              resizeHeight: height,
              resizeQuality: "high",
            }
          : {}),
      });
      if (bitmap.width === width && bitmap.height === height) return bitmap;
      bitmap.close();
    } catch {
      // Options this browser doesn't know: read as a picture below.
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = contextOf(canvas);
    context.imageSmoothingQuality = "high";
    context.drawImage(image, 0, 0, width, height);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function release(preview: Preview) {
  if (preview instanceof HTMLCanvasElement) freeCanvas(preview);
  else preview.close();
}

export function loadPreview(
  localId: string,
  file: Blob,
  source: Size,
): Promise<Preview> {
  const had = kept.get(localId);
  if (had) {
    // Shown again: the last to go.
    kept.delete(localId);
    kept.set(localId, had);
    return had;
  }
  const loading = read(file, source);
  kept.set(localId, loading);
  loading.catch(() => kept.delete(localId));
  while (kept.size > KEPT) {
    const [oldest, promise] = kept.entries().next().value!;
    kept.delete(oldest);
    // A moment later: it may still be drawn from.
    void promise
      .then((preview) => setTimeout(() => release(preview), 2_000))
      .catch(() => {});
  }
  return loading;
}

/** Everything let go (the screen closed). */
export function forgetPreviews() {
  for (const promise of kept.values()) {
    void promise
      .then((preview) => setTimeout(() => release(preview), 2_000))
      .catch(() => {});
  }
  kept.clear();
}

/** The picture at screen size, once it is `wanted`. */
export function usePreview(
  localId: string,
  file: Blob,
  source: Size,
  wanted: boolean,
): { preview: Preview | null; failed: boolean } {
  const [state, setState] = useState<{
    localId: string;
    preview: Preview | null;
    failed: boolean;
  }>({ localId, preview: null, failed: false });
  const { width, height } = source;
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    loadPreview(localId, file, { width, height })
      .then((preview) => {
        if (live) setState({ localId, preview, failed: false });
      })
      .catch(() => {
        if (live) setState({ localId, preview: null, failed: true });
      });
    return () => {
      live = false;
    };
  }, [localId, file, width, height, wanted]);
  const current = state.localId === localId && wanted;
  return {
    preview: current ? state.preview : null,
    failed: current && state.failed,
  };
}
