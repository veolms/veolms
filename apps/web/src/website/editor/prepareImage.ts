/** The longest side a picture is uploaded at (PRD FR-19). */
const MAX_EDGE = 2560;

export interface PreparedImage {
  file: File;
  width: number;
  height: number;
}

function loadImage(file: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("This picture couldn't be read."));
    };
    image.src = url;
  });
}

function canvasBlob(
  canvas: HTMLCanvasElement,
  type: string,
  quality: number,
): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

/**
 * A picture ready to upload: a big photo is made at most 2,560 pixels on
 * its longest side (WebP where the browser can, else JPEG), so a phone
 * photo of 8 MB becomes well under 1 MB. GIFs and SVGs, and pictures
 * already small enough, go as they are. Its size is measured either way.
 */
export async function prepareImage(file: File): Promise<PreparedImage> {
  const image = await loadImage(file);
  const width = image.naturalWidth || 1;
  const height = image.naturalHeight || 1;
  const keep =
    file.type === "image/gif" ||
    file.type === "image/svg+xml" ||
    Math.max(width, height) <= MAX_EDGE;
  if (keep) return { file, width, height };
  const scale = MAX_EDGE / Math.max(width, height);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
  let type = "image/webp";
  let blob = await canvasBlob(canvas, type, 0.85);
  if (!blob || blob.type !== type) {
    type = "image/jpeg";
    blob = await canvasBlob(canvas, type, 0.86);
  }
  if (!blob) return { file, width, height };
  const name = `${file.name.replace(/\.[^.]+$/u, "")}.${type === "image/webp" ? "webp" : "jpg"}`;
  return {
    file: new File([blob], name, { type }),
    width: canvas.width,
    height: canvas.height,
  };
}
