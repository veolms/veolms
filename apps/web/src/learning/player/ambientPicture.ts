/** Undefined until first needed, null where this browser cannot use one. */
let worker: Worker | null | undefined;

function pictureWorker(): Worker | null {
  if (worker !== undefined) return worker;
  // Safari can from 16.4.
  if (
    typeof OffscreenCanvas === "undefined" ||
    !("convertToBlob" in OffscreenCanvas.prototype)
  ) {
    return (worker = null);
  }
  worker = new Worker(new URL("./ambientPictureWorker.ts", import.meta.url), {
    type: "module",
  });
  // It could not start: the pictures after this one are packed by the page.
  worker.onerror = () => {
    worker = null;
  };
  return worker;
}

/**
 * What is drawn in `canvas` now, as a PNG file; null when it may not be read.
 *
 * Packed in a worker: with a graphics card, `toDataURL` and `toBlob` both
 * hold up the page until the card hands the picture back (a few tenths of a
 * second or more on a slow computer, 2026-12-27), and Chrome's `toBlob` then waits for the
 * page to be idle, over a second while a video plays.
 */
export async function ambientPicture(
  canvas: HTMLCanvasElement,
): Promise<Blob | null> {
  const packer = pictureWorker();
  if (!packer) return new Promise((resolve) => canvas.toBlob(resolve));
  const picture = await createImageBitmap(canvas);
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = (event: MessageEvent<Blob | null>) => {
      port1.close();
      resolve(event.data);
    };
    packer.postMessage(picture, [picture, port2]);
  });
}
