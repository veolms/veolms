/**
 * Text, emoji and stickers as small pictures, drawn by the page with its
 * own fonts, so what is sent is what was on screen (a worker may not have
 * the same fonts).
 */
import {
  contextOf,
  fontOf,
  LINE_HEIGHT,
  readableOn,
  roundedBox,
  textBox,
  textPadding,
  isBitmapLayer,
  type BitmapLayer,
  type EmojiLayer,
  type ImageEdits,
  type TextLayer,
} from "@veolms/image-editor";

const EMOJI_FONT =
  '"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';
/** A layer's picture is never larger than this a side. */
const MAX_SIDE = 2048;
/** Letters are measured at this size, so a text's lines never change. */
const MEASURE_SIZE = 100;

let measuring: CanvasRenderingContext2D | null = null;

/** How wide a line of this text is, in the picture's pixels. */
export function measureLine(
  layer: Pick<TextLayer, "font" | "size">,
): (line: string) => number {
  measuring ??= document.createElement("canvas").getContext("2d");
  const context = measuring;
  if (!context) return (line) => line.length * layer.size * 0.6;
  return (line) => {
    context.font = fontOf(layer.font, MEASURE_SIZE);
    return (context.measureText(line).width * layer.size) / MEASURE_SIZE;
  };
}

/** The layer with the box its text takes. */
export function fitText(layer: TextLayer): TextLayer {
  const { width, height } = textBox(layer, measureLine(layer));
  return { ...layer, width, height };
}

function drawText(
  context: CanvasRenderingContext2D,
  layer: TextLayer,
  scale: number,
) {
  const { lines } = textBox(layer, measureLine(layer));
  const padding = textPadding(layer.background, layer.size);
  context.setTransform(scale, 0, 0, scale, 0, 0);
  let ink = layer.color;
  if (layer.background !== "none") {
    context.save();
    context.translate(layer.width / 2, layer.height / 2);
    context.beginPath();
    roundedBox(context, layer.width, layer.height, layer.size * 0.32);
    if (layer.background === "solid") {
      context.fillStyle = layer.color;
      ink = readableOn(layer.color);
    } else {
      context.globalAlpha = 0.55;
      context.fillStyle = readableOn(layer.color);
    }
    context.fill();
    context.restore();
  }
  context.font = fontOf(layer.font, layer.size);
  context.textBaseline = "middle";
  context.textAlign = layer.align;
  context.fillStyle = ink;
  const x =
    layer.align === "left"
      ? padding.x
      : layer.align === "right"
        ? layer.width - padding.x
        : layer.width / 2;
  lines.forEach((line, i) => {
    context.fillText(line, x, padding.y + (i + 0.5) * layer.size * LINE_HEIGHT);
  });
}

function drawEmoji(
  context: CanvasRenderingContext2D,
  layer: EmojiLayer,
  width: number,
  height: number,
) {
  // As large as fits: how much of its line an emoji fills differs by font.
  context.font = `100px ${EMOJI_FONT}`;
  context.textAlign = "left";
  context.textBaseline = "alphabetic";
  const box = context.measureText(layer.emoji);
  const left = box.actualBoundingBoxLeft;
  const glyphWidth = Math.max(1, left + box.actualBoundingBoxRight);
  const glyphHeight = Math.max(
    1,
    box.actualBoundingBoxAscent + box.actualBoundingBoxDescent,
  );
  const size =
    100 * Math.min((width * 0.96) / glyphWidth, (height * 0.96) / glyphHeight);
  context.font = `${size}px ${EMOJI_FONT}`;
  const scale = size / 100;
  context.fillText(
    layer.emoji,
    (width - glyphWidth * scale) / 2 + left * scale,
    (height - glyphHeight * scale) / 2 + box.actualBoundingBoxAscent * scale,
  );
}

const stickerImages = new Map<string, Promise<HTMLImageElement>>();

function stickerImage(src: string): Promise<HTMLImageElement> {
  let loading = stickerImages.get(src);
  if (!loading) {
    loading = new Promise((resolve, reject) => {
      const image = new Image();
      // Without this its pixels could not be sent.
      image.crossOrigin = "anonymous";
      image.onload = () => resolve(image);
      image.onerror = () => {
        stickerImages.delete(src);
        reject(new Error("This sticker could not be loaded."));
      };
      image.src = src;
    });
    stickerImages.set(src, loading);
  }
  return loading;
}

/** What the layer looks like, whatever its size on the picture. */
function looksKey(layer: BitmapLayer): string {
  if (layer.kind === "emoji") return layer.emoji;
  if (layer.kind === "sticker") return layer.src;
  const wrap = (layer.wrap / layer.size).toFixed(2);
  return [
    layer.text,
    layer.font,
    layer.align,
    layer.color,
    layer.background,
    wrap,
  ].join(" ");
}

function paintNow(
  layer: BitmapLayer,
  scale: number,
  sticker: HTMLImageElement | null,
): HTMLCanvasElement {
  const fit = Math.min(
    scale,
    MAX_SIDE / Math.max(1, layer.width),
    MAX_SIDE / Math.max(1, layer.height),
  );
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.ceil(layer.width * fit));
  canvas.height = Math.max(1, Math.ceil(layer.height * fit));
  const context = contextOf(canvas) as CanvasRenderingContext2D;
  if (layer.kind === "text") {
    drawText(context, layer, canvas.width / layer.width);
  } else if (layer.kind === "emoji") {
    drawEmoji(context, layer, canvas.width, canvas.height);
  } else if (sticker) {
    context.imageSmoothingQuality = "high";
    context.drawImage(sticker, 0, 0, canvas.width, canvas.height);
  }
  return canvas;
}

async function paint(
  layer: BitmapLayer,
  scale: number,
): Promise<HTMLCanvasElement> {
  const sticker =
    layer.kind === "sticker" ? await stickerImage(layer.src) : null;
  return paintNow(layer, scale, sticker);
}

/** The pictures of one edited picture's layers, kept while it is edited. */
export class LayerPainter {
  private kept = new Map<
    string,
    { looks: string; scale: number; canvas: HTMLCanvasElement }
  >();

  /**
   * The layers' pictures for drawing at `scale`; those not ready yet are
   * painted and `onReady` is called.
   */
  bitmaps(
    edits: ImageEdits,
    scale: number,
    onReady: () => void,
  ): Map<string, HTMLCanvasElement> {
    const ready = new Map<string, HTMLCanvasElement>();
    for (const layer of edits.layers) {
      if (!isBitmapLayer(layer)) continue;
      const looks = looksKey(layer);
      const had = this.kept.get(layer.id);
      if (had && had.looks === looks) ready.set(layer.id, had.canvas);
      // Painted again when it looks different, or is shown much larger or
      // smaller than it was painted (not on every step of a pinch).
      const wanted = scale * layer.width;
      const painted = had ? had.canvas.width : 0;
      if (
        had &&
        had.looks === looks &&
        (painted >= MAX_SIDE * 0.95 ||
          (painted >= wanted * 0.85 && painted <= wanted * 2.2))
      ) {
        continue;
      }
      if (layer.kind === "sticker") {
        void paint(layer, scale)
          .then((canvas) => {
            this.keep(layer.id, looks, scale, canvas);
            onReady();
          })
          .catch(() => {});
      } else {
        const canvas = paintNow(layer, scale, null);
        this.keep(layer.id, looks, scale, canvas);
        ready.set(layer.id, canvas);
      }
    }
    return ready;
  }

  private keep(
    id: string,
    looks: string,
    scale: number,
    canvas: HTMLCanvasElement,
  ) {
    const old = this.kept.get(id);
    if (old) {
      old.canvas.width = 0;
      old.canvas.height = 0;
    }
    this.kept.set(id, { looks, scale, canvas });
  }

  dispose() {
    for (const { canvas } of this.kept.values()) {
      canvas.width = 0;
      canvas.height = 0;
    }
    this.kept.clear();
  }
}

/** Every layer's picture at `scale`, for the copy that is sent. */
export async function paintLayers(
  edits: ImageEdits,
  scale: number,
): Promise<Map<string, HTMLCanvasElement>> {
  const painted = new Map<string, HTMLCanvasElement>();
  for (const layer of edits.layers) {
    if (isBitmapLayer(layer)) painted.set(layer.id, await paint(layer, scale));
  }
  return painted;
}
