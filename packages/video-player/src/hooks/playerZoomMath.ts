export const MIN_PLAYER_ZOOM = 1;
export const MAX_PLAYER_ZOOM = 10;

export interface PlayerZoomGeometry {
  containerHeight: number;
  containerWidth: number;
  mediaHeight: number;
  mediaWidth: number;
}

export interface PlayerPan {
  x: number;
  y: number;
}

export function clampPlayerZoom(scale: number): number {
  return Math.min(MAX_PLAYER_ZOOM, Math.max(MIN_PLAYER_ZOOM, scale));
}

export function getPlayerZoomGeometry(
  containerWidth: number,
  containerHeight: number,
  videoWidth: number,
  videoHeight: number,
): PlayerZoomGeometry {
  const safeContainerWidth = Math.max(1, containerWidth);
  const safeContainerHeight = Math.max(1, containerHeight);
  const videoRatio =
    videoWidth > 0 && videoHeight > 0
      ? videoWidth / videoHeight
      : safeContainerWidth / safeContainerHeight;
  const containerRatio = safeContainerWidth / safeContainerHeight;

  if (videoRatio >= containerRatio) {
    return {
      containerHeight: safeContainerHeight,
      containerWidth: safeContainerWidth,
      mediaHeight: safeContainerWidth / videoRatio,
      mediaWidth: safeContainerWidth,
    };
  }

  return {
    containerHeight: safeContainerHeight,
    containerWidth: safeContainerWidth,
    mediaHeight: safeContainerHeight,
    mediaWidth: safeContainerHeight * videoRatio,
  };
}

export function getPlayerFillZoom(geometry: PlayerZoomGeometry): number {
  return clampPlayerZoom(
    Math.max(
      geometry.containerWidth / geometry.mediaWidth,
      geometry.containerHeight / geometry.mediaHeight,
    ),
  );
}

/** A pinch let go this close to the fill zoom snaps to it. */
const FILL_SNAP_DISTANCE = 0.06;
/** A pinch counts as one once the fingers have changed the zoom this much. */
const PINCH_SCALE_DELTA = 0.02;

/**
 * Where a zoom gesture let go at `scale` comes to rest, having begun at
 * `startScale`: at the fill zoom, at the original size, or (null) where it
 * is. As YouTube's app does, a pinch out from below the fill zoom fills the
 * player, however far it went, and a pinch in below it goes back to the
 * original size. The picture never rests between those two.
 *
 * The snap to fill never reaches the original size: where the picture fills
 * the player at only a little over it (1.04x), a pinch all the way in still
 * goes back to Original.
 */
export function getPlayerZoomRest(
  startScale: number,
  scale: number,
  fillScale: number,
): "fill" | "original" | null {
  const atOriginal = scale <= 1.01;
  // A picture that already fills the player has one size to rest at.
  if (fillScale <= 1.01) return atOriginal ? "original" : null;
  const out = scale >= startScale + PINCH_SCALE_DELTA;
  const inward = scale <= startScale - PINCH_SCALE_DELTA;
  if (atOriginal && !out) return "original";
  if (out && startScale < fillScale - 0.01) return "fill";
  const snapDistance = Math.min(FILL_SNAP_DISTANCE, (fillScale - 1) / 2);
  if ((out || inward) && Math.abs(scale - fillScale) <= snapDistance) {
    return "fill";
  }
  if (atOriginal || (inward && scale < fillScale)) return "original";
  if (scale >= fillScale - 0.01) return null;
  // Between the two, and hardly moved: back to where it came from.
  return startScale < fillScale - 0.01 ? "original" : "fill";
}

export function clampPlayerPan(
  pan: PlayerPan,
  scale: number,
  geometry: PlayerZoomGeometry,
): PlayerPan {
  if (scale <= MIN_PLAYER_ZOOM) return { x: 0, y: 0 };
  const maxX = Math.max(
    0,
    (geometry.mediaWidth * scale - geometry.containerWidth) / 2,
  );
  const maxY = Math.max(
    0,
    (geometry.mediaHeight * scale - geometry.containerHeight) / 2,
  );
  return {
    x: Math.min(maxX, Math.max(-maxX, pan.x)),
    y: Math.min(maxY, Math.max(-maxY, pan.y)),
  };
}
