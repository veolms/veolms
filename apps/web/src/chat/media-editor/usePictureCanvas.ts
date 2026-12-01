import {
  contextOf,
  createGlLook,
  drawColoursFrom,
  drawFrame,
  drawLayers,
  freeCanvas,
  lookOf,
  type Adjustments,
  type Frame,
  type GlLook,
  type ImageEdits,
  type Size,
} from "@veolms/image-editor";
import { useCallback, useEffect, useLayoutEffect, useRef } from "react";

import { LayerPainter } from "./layerBitmaps";
import type { Preview } from "./previewImage";

/** The screen's canvas is never larger than this many pixels. */
const MAX_PIXELS = 4_200_000;

function makeCanvas(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

/**
 * Draws the picture with its edits on a canvas of `box` CSS pixels. The
 * picture with its colours is kept, so moving a layer or drawing a line
 * draws only what is on top of it again, at most once a frame.
 */
export function usePictureCanvas({
  source,
  edits,
  preview,
  box,
  without,
}: {
  source: Size;
  edits: ImageEdits;
  preview: Preview | null;
  box: Size;
  /** A layer left out (the text being typed). */
  without: string | null;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const work = useRef<{
    /** The picture turned and cut; then with its colours. */
    framed: HTMLCanvasElement | null;
    base: HTMLCanvasElement | null;
    /** The graphics card holds `framed` as it is. */
    onCard: boolean;
    key: {
      frame: Frame;
      adjust: Adjustments;
      preview: Preview;
      width: number;
      height: number;
    } | null;
    gl: GlLook | null | undefined;
    glCanvas: HTMLCanvasElement | null;
    painter: LayerPainter;
    frame: number;
  }>(null);
  work.current ??= {
    framed: null,
    base: null,
    onCard: false,
    key: null,
    gl: undefined,
    glCanvas: null,
    painter: new LayerPainter(),
    frame: 0,
  };
  const latest = useRef({ source, edits, preview, box, without });
  latest.current = { source, edits, preview, box, without };

  // Asked for again by a sticker that has loaded.
  const again = useRef(() => {});
  const draw = useCallback(() => {
    const state = work.current!;
    state.frame = 0;
    const canvas = canvasRef.current;
    const now = latest.current;
    if (!canvas || !now.preview || now.box.width < 1 || now.box.height < 1) {
      return;
    }
    const density = Math.min(
      2,
      window.devicePixelRatio || 1,
      Math.sqrt(MAX_PIXELS / (now.box.width * now.box.height)),
    );
    const width = Math.max(1, Math.round(now.box.width * density));
    const height = Math.max(1, Math.round(now.box.height * density));
    if (lookOf(now.edits.adjust) && state.gl === undefined) {
      state.glCanvas = makeCanvas(1, 1);
      state.gl = createGlLook(state.glCanvas, false);
    }
    const options = {
      source: now.source,
      edits: now.edits,
      width,
      height,
      makeCanvas,
      gl: state.gl ?? null,
      without: now.without,
    };
    const key = state.key;
    const framedIsCurrent =
      key !== null &&
      state.framed !== null &&
      key.frame === now.edits.frame &&
      key.preview === now.preview &&
      key.width === width &&
      key.height === height;
    if (!framedIsCurrent || !state.base || key.adjust !== now.edits.adjust) {
      state.framed ??= makeCanvas(width, height);
      state.base ??= makeCanvas(width, height);
      for (const canvas of [state.framed, state.base]) {
        if (canvas.width !== width) canvas.width = width;
        if (canvas.height !== height) canvas.height = height;
      }
      if (!framedIsCurrent) {
        drawFrame(contextOf(state.framed), now.preview, options);
        state.onCard = false;
      }
      drawColoursFrom(
        contextOf(state.base),
        state.framed,
        options,
        state.onCard,
      );
      state.onCard ||= lookOf(now.edits.adjust) !== null && options.gl !== null;
      state.key = {
        frame: now.edits.frame,
        adjust: now.edits.adjust,
        preview: now.preview,
        width,
        height,
      };
    }
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    const context = contextOf(canvas);
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.globalCompositeOperation = "copy";
    context.drawImage(state.base, 0, 0);
    context.globalCompositeOperation = "source-over";
    const cropWidth =
      now.edits.frame.crop?.width ??
      (now.edits.frame.turns % 2 === 0 ? now.source.width : now.source.height);
    const bitmaps = state.painter.bitmaps(now.edits, width / cropWidth, () =>
      again.current(),
    );
    drawLayers(context, bitmaps, options);
    canvas.dataset.drawn = "true";
  }, []);

  const request = useCallback(() => {
    const state = work.current!;
    if (state.frame === 0) state.frame = requestAnimationFrame(draw);
  }, [draw]);

  useLayoutEffect(() => {
    again.current = request;
    // The first time at once, so the picture under it doesn't blink.
    if (canvasRef.current && !canvasRef.current.dataset.drawn) draw();
    else request();
  }, [draw, request, source, edits, preview, box.width, box.height, without]);

  useEffect(
    () => () => {
      const state = work.current!;
      cancelAnimationFrame(state.frame);
      state.frame = 0;
      freeCanvas(state.framed);
      freeCanvas(state.base);
      state.framed = null;
      state.base = null;
      state.onCard = false;
      state.key = null;
      state.gl?.dispose();
      state.gl = undefined;
      state.glCanvas = null;
      state.painter.dispose();
    },
    [],
  );

  return canvasRef;
}
