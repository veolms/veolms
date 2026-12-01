/** Draws an edited picture off the page, so the chat stays smooth. */
import { renderEdited, type RenderJob } from "./renderEdited";

export interface WorkerRequest {
  id: number;
  job: RenderJob;
  bitmaps: [string, ImageBitmap][];
}

export type WorkerAnswer =
  | { id: number; blob: Blob; width: number; height: number }
  | { id: number; error: string };

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
  postMessage: (answer: WorkerAnswer) => void;
};

scope.onmessage = (event) => {
  const { id, job, bitmaps } = event.data;
  renderEdited(job, new Map(bitmaps), {
    makeCanvas: (width, height) => new OffscreenCanvas(width, height),
    decode: async (file, source) => {
      const image = await createImageBitmap(file, {
        imageOrientation: "from-image",
      });
      // A browser that ignored the orientation gives the picture on its side.
      if (
        Math.abs(image.width / image.height - source.width / source.height) >
        0.01
      ) {
        image.close();
        throw new Error("Read on its side.");
      }
      return { image, release: () => image.close() };
    },
    encode: (canvas, type, quality) =>
      (canvas as OffscreenCanvas).convertToBlob({ type, quality }),
    acceptFlat: false,
  })
    .then((result) => scope.postMessage({ id, ...result }))
    .catch((error: unknown) => scope.postMessage({ id, error: String(error) }))
    .finally(() => {
      for (const [, bitmap] of bitmaps) bitmap.close();
    });
};
