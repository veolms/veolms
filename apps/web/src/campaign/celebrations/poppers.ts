import { between, clamp01, type Tone } from "./palette";
import { starPath } from "./shapes";
import type { Box, Scene, SceneSetup } from "./stage";

/*
 * A burst from behind the card and a spray from each side: a fast start that
 * the air soon stops, then a slow tumbling float down. Under a bar only the
 * sprays play, from the left and right of the courses, clear of the sidebar.
 */

const DURATION = 3;
/** Back to front: how long a piece's long side is, in pixels. */
const DEPTHS = [
  { share: 0.3, min: 6, max: 8, alpha: 0.86, speed: 0.75 },
  { share: 0.45, min: 9, max: 13, alpha: 0.96, speed: 1 },
  { share: 0.25, min: 14, max: 20, alpha: 1, speed: 1.2 },
];
/** The long side of the drawn shapes, before they are scaled. */
const UNIT = 13;
/** The part of all pieces that are streamers, none of them in the back. */
const CURLS = 0.08;

interface Piece {
  path: Path2D;
  curl: boolean;
  front: string;
  back: string;
  sheen: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Seconds for the air to take most of its speed. */
  drag: number;
  fall: number;
  delay: number;
  scale: number;
  alpha: number;
  angle: number;
  spin: number;
  flip: number;
  flipSpeed: number;
  sway: number;
  swayRate: number;
  fadeFrom: number;
}

/** One loose curl, thin at both ends, `thick` units at its middle. */
function curlPath(thick: number): Path2D {
  const path = new Path2D();
  const parts = 24;
  const edge = (i: number, side: number) => {
    const along = i / parts;
    const x = Math.sin(along * Math.PI * 2 * 1.2) * 5;
    const half = (thick / 2) * Math.sin(along * Math.PI) ** 0.6;
    path.lineTo(x + side * half, along * 32 - 16);
  };
  for (let i = 0; i <= parts; i += 1) edge(i, 1);
  for (let i = parts; i >= 0; i -= 1) edge(i, -1);
  path.closePath();
  return path;
}

function shapePaths() {
  // A rectangle of 13 by 8 with soft corners.
  const card = new Path2D();
  card.moveTo(0, -6.5);
  card.arcTo(4, -6.5, 4, 6.5, 2.6);
  card.arcTo(4, 6.5, -4, 6.5, 2.6);
  card.arcTo(-4, 6.5, -4, -6.5, 2.6);
  card.arcTo(-4, -6.5, 4, -6.5, 2.6);
  card.closePath();
  const dot = new Path2D();
  dot.arc(0, 0, 5, 0, Math.PI * 2);
  const star = new Path2D();
  star.addPath(starPath(), new DOMMatrix([7.5, 0, 0, 7.5, 0, 0]));
  return { card, dot, star };
}

/** A point just inside the card's edge; `at` goes from 0 to 1 round it. */
function edgePoint({ x, y, width, height }: Box, at: number) {
  let along = at * 2 * (width + height);
  if (along < width) return [x + along, y + 4] as const;
  along -= width;
  if (along < height) return [x + width - 4, y + along] as const;
  along -= height;
  if (along < width) return [x + width - along, y + height - 4] as const;
  return [x + 4, y + height - (along - width)] as const;
}

/** An even, unclumped run of numbers from 0 to 1. */
const spread = (index: number, step: number) => (index * step + 0.5) % 1;

export function createPoppers({
  width,
  height,
  card,
  ratio,
  palette,
  share,
  phone,
  fromSides,
}: SceneSetup): Scene {
  const count = Math.round((phone ? 120 : 240) * share);
  const paths = shapePaths();
  // Well inside the page, or they seem to come out of the sidebar.
  const inset = phone ? 18 : 44;
  const centreX = card.x + card.width / 2;
  const centreY = card.y + card.height / 2;
  const pieces: Piece[] = [];
  let index = 0;
  let burst = 0;
  let spray = 0;
  let large = 0;
  DEPTHS.forEach((depth, layer) => {
    const inLayer = Math.round(count * depth.share);
    for (let n = 0; n < inLayer; n += 1, index += 1) {
      const tone: Tone = palette.all[index % palette.all.length]!;
      const fromCard = !fromSides && index % 4 !== 3;
      // Streamers only where they are large enough to read as one.
      let curl = false;
      if (layer > 0) {
        const part = CURLS / (1 - DEPTHS[0]!.share);
        curl = Math.floor((large + 1) * part) > Math.floor(large * part);
        large += 1;
      }
      const kind = (index * 7) % 20;
      const shape = kind < 11 ? "card" : kind < 16 ? "dot" : "star";
      let x: number;
      let y: number;
      let toX: number;
      let toY: number;
      let drag = between(0.24, 0.5);
      if (fromCard) {
        [x, y] = edgePoint(card, spread(burst, 0.618034));
        if (burst % 9 < 4) {
          // Quick and short: the bright ring round the card.
          const reach = between(24, 150);
          toX = x + ((x - centreX) / (card.width / 2)) * reach;
          const up = y < centreY ? 0.45 : 1;
          toY = y + ((y - centreY) / (card.height / 2)) * reach * up;
          drag = between(0.11, 0.2);
        } else {
          toX = spread(burst, 0.414214) * width;
          toY = spread(burst, 0.732051) * height * 0.5;
        }
        burst += 1;
      } else if (fromSides) {
        const side = spray % 2 === 0 ? 1 : -1;
        const inward = 0.04 + spread(spray >> 1, 0.618034) * 0.5;
        x = side === 1 ? inset : width - inset;
        y = height * between(0.56, 0.62);
        toX = side === 1 ? inward * width : width - inward * width;
        toX = Math.min(Math.max(toX, inset), width - inset);
        toY = height * (0.1 + spread(spray >> 1, 0.754878) * 0.48);
        spray += 1;
      } else {
        const side = spray % 2 === 0 ? 1 : -1;
        const inward = 0.03 + spread(spray >> 1, 0.618034) * 0.55;
        x = side === 1 ? -8 : width + 8;
        y = height * between(0.3, 0.5);
        toX = side === 1 ? inward * width : width - inward * width;
        toY = height * (0.06 + spread(spray >> 1, 0.754878) * 0.44);
        spray += 1;
      }
      const long = between(depth.min, depth.max);
      const curlScale = between(34, 56) / 32;
      pieces.push({
        path: curl ? curlPath(between(4, 5) / curlScale) : paths[shape],
        curl,
        front: tone.front,
        // Some turn to a light tint instead of a shade.
        back: index % 3 === 0 ? tone.glint : tone.back,
        sheen: layer > 0 && !curl && shape !== "star",
        x,
        y,
        vx: (toX - x) / drag,
        vy: (toY - y) / drag,
        drag,
        fall: between(90, 170) * depth.speed,
        delay: fromCard ? between(0, 0.03) : between(0, 0.14),
        scale: curl ? curlScale : long / UNIT,
        alpha: depth.alpha,
        angle: between(0, Math.PI * 2),
        spin: curl ? between(-2, 2) : between(-4, 4),
        flip: between(0, Math.PI * 2),
        flipSpeed: between(4, 11),
        sway: between(14, 46),
        swayRate: between(2, 4.2),
        fadeFrom: between(DURATION - 0.9, DURATION - 0.45),
      });
    }
  });

  // Light from the upper left; it turns with each piece.
  let light: CanvasGradient | undefined;

  return {
    duration: DURATION,
    draw(context, time, step) {
      if (!light) {
        light = context.createLinearGradient(-4, -6, 3, 5);
        light.addColorStop(0, "rgba(255,255,255,0.55)");
        light.addColorStop(0.55, "rgba(255,255,255,0.08)");
        light.addColorStop(1, "rgba(255,255,255,0)");
      }
      for (const piece of pieces) {
        const age = time - piece.delay;
        if (age <= 0) continue;
        const keep = Math.exp(-step / piece.drag);
        piece.vx *= keep;
        piece.vy = piece.fall + (piece.vy - piece.fall) * keep;
        const floating = clamp01((age - 0.3) / 0.6);
        const wave = age * piece.swayRate + piece.flip;
        piece.x += (piece.vx + Math.sin(wave) * piece.sway * floating) * step;
        if (fromSides) {
          piece.x = Math.min(Math.max(piece.x, inset), width - inset);
        }
        piece.y += piece.vy * step;
        piece.angle += piece.spin * step;
        const turn = Math.cos(piece.flip + age * piece.flipSpeed);
        const alpha =
          piece.alpha *
          clamp01((DURATION - time) / (DURATION - piece.fadeFrom)) *
          clamp01((height * 0.9 - piece.y) / (height * 0.18));
        if (alpha <= 0) continue;
        // A streamer only leans; the rest turn over.
        const squash = piece.curl
          ? 1
          : Math.sign(turn || 1) * Math.max(Math.abs(turn), 0.3);
        // From nothing at the sides, where no edge hides the start.
        const size =
          piece.scale * ratio * (fromSides ? clamp01(age / 0.12) : 1);
        const cos = Math.cos(piece.angle) * size;
        const sin = Math.sin(piece.angle) * size;
        context.setTransform(
          cos,
          sin,
          -sin * squash,
          cos * squash,
          piece.x * ratio,
          piece.y * ratio,
        );
        context.globalAlpha = alpha;
        context.fillStyle = turn < 0 ? piece.back : piece.front;
        context.fill(piece.path);
        if (piece.sheen) {
          context.fillStyle = light;
          context.fill(piece.path);
        }
      }
    },
  };
}
