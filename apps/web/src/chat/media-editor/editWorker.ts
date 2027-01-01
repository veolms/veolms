/**
 * Reads and draws pictures off the page, so the chat stays smooth: the
 * screen-size copy a photo is edited on, and the edited photo that is sent.
 */
import type { Size } from "@veolms/image-editor";

import { renderEdited, type RenderJob } from "./renderEdited";

export type WorkerRequest = { id: number } & (
  | { kind: "render"; job: RenderJob; bitmaps: [string, ImageBitmap][] }
  | { kind: "read"; file: Blob; source: Size; width: number; height: number }
);

export type WorkerAnswer = { id: number } & (
  | { blob: Blob; width: number; height: number }
  | { bitmap: ImageBitmap }
  | { error: string }
);

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
  postMessage: (answer: WorkerAnswer, transfer?: Transferable[]) => void;
};

/** The picture upright, made smaller while it is read when asked. */
async function read(
  file: Blob,
  source: Size,
  size: Size | null,
): Promise<ImageBitmap> {
  const image = await createImageBitmap(file, {
    imageOrientation: "from-image",
    ...(size
      ? {
          resizeWidth: size.width,
          resizeHeight: size.height,
          resizeQuality: "high" as const,
        }
      : {}),
  });
  const expected = size ?? source;
  // A browser that ignored the orientation, or the size, gives another one.
  if (image.width !== expected.width || image.height !== expected.height) {
    image.close();
    throw new Error("Read at another size.");
  }
  return image;
}

async function answer(request: WorkerRequest): Promise<WorkerAnswer> {
  const { id } = request;
  if (request.kind === "read") {
    const { file, source, width, height } = request;
    const whole = width === source.width && height === source.height;
    return {
      id,
      bitmap: await read(file, source, whole ? null : { width, height }),
    };
  }
  const result = await renderEdited(
    request.job,
    new Map<string, CanvasImageSource>(request.bitmaps),
    {
      makeCanvas: (width, height) => new OffscreenCanvas(width, height),
      decode: async (file, source, scale) => {
        // Read at twice the size it is drawn at when that is far smaller:
        // as good, and a quarter of the memory or less.
        const image = await read(
          file,
          source,
          scale < 0.4
            ? {
                width: Math.round(source.width * scale * 2),
                height: Math.round(source.height * scale * 2),
              }
            : null,
        );
        return { image, release: () => image.close() };
      },
      encode: (canvas, type, quality) =>
        (canvas as OffscreenCanvas).convertToBlob({ type, quality }),
      acceptFlat: false,
    },
  );
  return { id, ...result };
}

scope.onmessage = (event) => {
  const request = event.data;
  answer(request)
    .then((done) =>
      scope.postMessage(done, "bitmap" in done ? [done.bitmap] : []),
    )
    .catch((error: unknown) =>
      scope.postMessage({ id: request.id, error: String(error) }),
    )
    .finally(() => {
      if (request.kind !== "render") return;
      for (const [, bitmap] of request.bitmaps) bitmap.close();
    });
};
