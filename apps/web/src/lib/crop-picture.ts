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
 * A drawn picture as a file: WebP when the browser can write it, else JPEG.
 * Safari cannot write WebP and quietly gives a PNG instead, so the file is
 * named and typed by what it really is (uploads check the bytes).
 */
export async function pictureCanvasToFile(
  canvas: HTMLCanvasElement,
  context: CanvasRenderingContext2D,
  fileName: string,
  quality: number,
): Promise<File> {
  let blob = await canvasToBlob(canvas, "image/webp", quality);
  if (blob?.type !== "image/webp") {
    // JPEG has no see-through pixels: paint them white, not black.
    context.globalCompositeOperation = "destination-over";
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    blob = await canvasToBlob(canvas, "image/jpeg", quality);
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

/**
 * The part of a picture the person framed, as a new file in the frame's own
 * shape, at most `maxWidth` wide (never larger than the part's own pixels).
 * With `background`, see-through parts are filled with that colour.
 */
export async function cropPictureToFile(
  imageUrl: string,
  area: PictureCropArea,
  maxWidth: number,
  fileName: string,
  background?: string,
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
  if (background) {
    context.fillStyle = background;
    context.fillRect(0, 0, width, height);
  }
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

  return pictureCanvasToFile(canvas, context, fileName, 0.9);
}
