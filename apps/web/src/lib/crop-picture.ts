/** A part of a picture, in the picture's own pixels (react-easy-crop's). */
export interface PictureCropArea {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function loadImage(source: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.decoding = "async";
    image.onload = () => resolve(image);
    image.onerror = () =>
      reject(new Error("The selected picture could not be read."));
    image.src = source;
  });
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  type: string,
  quality: number,
): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

/**
 * The part of a picture the person framed, as a new file in the frame's own
 * shape, at most `maxWidth` wide (never larger than the part's own pixels).
 * WebP when the browser can write it, else JPEG.
 */
export async function cropPictureToFile(
  imageUrl: string,
  area: PictureCropArea,
  maxWidth: number,
  fileName: string,
): Promise<File> {
  if (!(area.width >= 1 && area.height >= 1)) {
    throw new Error(
      "That part of the picture is too small. Zoom out a little.",
    );
  }
  const image = await loadImage(imageUrl);
  const width = Math.max(1, Math.round(Math.min(maxWidth, area.width)));
  const height = Math.max(1, Math.round((width * area.height) / area.width));

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("This browser could not prepare the picture.");
  }
  context.imageSmoothingQuality = "high";
  context.drawImage(
    image,
    area.x,
    area.y,
    area.width,
    area.height,
    0,
    0,
    width,
    height,
  );

  let blob = await canvasToBlob(canvas, "image/webp", 0.9);
  if (blob?.type !== "image/webp") {
    // JPEG has no see-through pixels: paint them white, not black.
    context.globalCompositeOperation = "destination-over";
    context.fillStyle = "#fff";
    context.fillRect(0, 0, width, height);
    blob = await canvasToBlob(canvas, "image/jpeg", 0.9);
  }
  if (!blob) throw new Error("This browser could not prepare the picture.");

  const extension = blob.type === "image/webp" ? "webp" : "jpg";
  // The upload refuses a name over 255 characters, extension included.
  const base =
    fileName
      .replace(/\.[^./]+$/, "")
      .trim()
      .slice(0, 255 - extension.length - 1) || "picture";
  return new File([blob], `${base}.${extension}`, { type: blob.type });
}
