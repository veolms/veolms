/** Undefined until first needed, null where this browser cannot use one. */
let worker: Worker | null | undefined;
/** For each picture the worker has not answered: has the page pack it. */
const waiting = new Set<() => void>();

function pictureWorker(): Worker | null {
  if (worker !== undefined) return worker;
  // Safari can from 16.4.
  if (
    typeof OffscreenCanvas === "undefined" ||
    !("convertToBlob" in OffscreenCanvas.prototype)
  ) {
    return (worker = null);
  }
  try {
    worker = new Worker(new URL("./ambientPictureWorker.ts", import.meta.url), {
      type: "module",
    });
  } catch {
    return (worker = null);
  }
  // It could not start (its file is gone after a release): the page packs
  // the pictures, those it was already given included.
  worker.onerror = () => {
    worker = null;
    for (const packByPage of waiting) packByPage();
    waiting.clear();
  };
  return worker;
}

/**
 * What is drawn in `canvas` now, as a PNG file; null when it may not be read.
 *
 * Packed in a worker: with a graphics card, `toDataURL` and `toBlob` both
 * hold up the page until the card hands the picture back (a few tenths of a
 * second or more on a slow computer, 2026-12-27), and Chrome's `toBlob` then
 * waits for the page to be idle, over a second while a video plays.
 *
 * Leave `canvas` as it is until the answer is there.
 */
export async function ambientPicture(
  canvas: HTMLCanvasElement,
): Promise<Blob | null> {
  const packer = pictureWorker();
  const picture = packer && (await createImageBitmap(canvas));
  return new Promise((resolve) => {
    const packByPage = () => canvas.toBlob(resolve);
    // Asked again: the worker may have failed while the picture was copied.
    if (!picture || worker !== packer) {
      packByPage();
      return;
    }
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = (event: MessageEvent<Blob | null>) => {
      port1.close();
      waiting.delete(packByPage);
      resolve(event.data);
    };
    packer.postMessage(picture, [picture, port2]);
    waiting.add(packByPage);
  });
}
