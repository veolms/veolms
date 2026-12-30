/** Packs a picture of the glow into a PNG file, away from the page's thread. */
self.onmessage = async (event: MessageEvent<ImageBitmap>) => {
  const [port] = event.ports;
  try {
    const picture = event.data;
    const canvas = new OffscreenCanvas(picture.width, picture.height);
    const context = canvas.getContext("2d", { willReadFrequently: true })!;
    context.drawImage(picture, 0, 0);
    picture.close();
    port?.postMessage(await canvas.convertToBlob());
  } catch {
    port?.postMessage(null);
  }
};
