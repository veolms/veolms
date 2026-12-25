import { between, clamp01, type Tone } from "./palette";
import type { Scene, SceneSetup } from "./stage";

/*
 * Satin streamers that unfurl from the top edge. A wave travels down each,
 * and its width follows a twist, so front and back show in turn.
 */

const DURATION = 3;
const PARTS = 30;

interface Ribbon {
  tone: Tone;
  x: number;
  drift: number;
  delay: number;
  length: number;
  width: number;
  amplitude: number;
  phase: number;
  twist: number;
  reach: number;
  alpha: number;
}

/** Which shade of the satin the part starting at `i` shows. */
function shadeOf(turns: Float32Array, i: number) {
  const turn = (turns[i]! + turns[i + 1]!) / 2;
  return turn < 0
    ? Math.round((1 + turn) * 2)
    : 2 + Math.round(turn * turn * 3);
}

export function createRibbons({
  width,
  height,
  palette,
  share,
  phone,
}: SceneSetup): Scene {
  const count = Math.max(4, Math.round((phone ? 8 : 18) * share));
  // A wider screen has room for longer and broader ones.
  const long = phone ? 1 : 1.33;
  const broad = phone ? 1 : 1.2;
  // Clear of the edges, each in its own lane.
  const margin = phone ? 24 : 40;
  const lane = (width - margin * 2) / count;
  const ribbons: Ribbon[] = Array.from({ length: count }, (_, index) => {
    const far = index % 3 === 0;
    return {
      tone: palette.all[index % palette.all.length]!,
      x: margin + (index + between(0.38, 0.62)) * lane,
      drift: between(-4, 4),
      // Spread out in time, neighbours not together.
      delay: ((index * 5) % count) * (0.5 / count) + between(0, 0.1),
      length: between(110, 190) * (far ? 0.85 : 1) * long,
      width: between(11, 15) * (far ? 0.65 : 1) * broad,
      amplitude: between(9, 15),
      phase: between(0, Math.PI * 2),
      twist: between(0.034, 0.05) / long,
      reach: between(0.3, 0.46) * height,
      alpha: far ? 0.7 : 1,
    };
  }).sort((a, b) => a.width - b.width);

  // The two edges and the twist at every point, used again for each ribbon.
  const leftX = new Float32Array(PARTS + 1);
  const leftY = new Float32Array(PARTS + 1);
  const rightX = new Float32Array(PARTS + 1);
  const rightY = new Float32Array(PARTS + 1);
  const turns = new Float32Array(PARTS + 1);

  return {
    duration: DURATION,
    draw(context, time) {
      context.lineCap = "round";
      for (const ribbon of ribbons) {
        const age = time - ribbon.delay;
        if (age <= 0) continue;
        // Out quickly, then a gentle fall.
        const head =
          ribbon.reach * (1 - Math.exp(-age / 0.6)) + age * height * 0.07;
        // The head is the lowest point: gone before the buy bar.
        const alpha =
          ribbon.alpha *
          clamp01((height * 0.65 - head) / (height * 0.16)) *
          clamp01((DURATION - time) / 0.7);
        if (alpha <= 0) continue;
        const centre =
          ribbon.x +
          ribbon.drift * age +
          Math.sin(age * 1.7 + ribbon.phase) * 5;
        let lastX = 0;
        let lastY = 0;
        for (let i = 0; i <= PARTS; i += 1) {
          const along = (i / PARTS) * ribbon.length;
          const wave = ribbon.phase + along * 0.047 - age * 5.2;
          const x =
            centre +
            Math.sin(wave) * ribbon.amplitude * (0.35 + (0.65 * i) / PARTS);
          const y = head - along * 0.94 + Math.cos(wave) * 5;
          const slopeX =
            i === 0 ? Math.cos(wave) * ribbon.amplitude * 0.016 : x - lastX;
          const slopeY = i === 0 ? -1 : y - lastY;
          const long = Math.hypot(slopeX, slopeY) || 1;
          const turn = Math.cos(
            ribbon.phase + along * ribbon.twist - age * 3.4,
          );
          const ends = Math.min(1, 0.25 + i / 4, 0.12 + (PARTS - i) / 6);
          const half =
            (ribbon.width / 2) * ends * Math.max(0.12, Math.abs(turn));
          const side = turn < 0 ? -1 : 1;
          leftX[i] = x + (slopeY / long) * half * side;
          leftY[i] = y - (slopeX / long) * half * side;
          rightX[i] = x - (slopeY / long) * half * side;
          rightY[i] = y + (slopeX / long) * half * side;
          turns[i] = turn;
          lastX = x;
          lastY = y;
        }
        context.globalAlpha = alpha;
        // Neighbours of one shade are filled as one shape, without seams.
        let from = 0;
        for (let i = 1; i <= PARTS; i += 1) {
          const shade = shadeOf(turns, from);
          if (i < PARTS && shadeOf(turns, i) === shade) continue;
          context.fillStyle = ribbon.tone.ramp[shade]!;
          context.beginPath();
          context.moveTo(leftX[from]!, leftY[from]!);
          for (let j = from + 1; j <= i; j += 1) {
            context.lineTo(leftX[j]!, leftY[j]!);
          }
          for (let j = i; j >= from; j -= 1) {
            context.lineTo(rightX[j]!, rightY[j]!);
          }
          context.closePath();
          context.fill();
          from = i;
        }
        // The soft line of light along the satin.
        context.globalAlpha = alpha * 0.5;
        context.strokeStyle = "#fff";
        context.lineWidth = ribbon.width * 0.14;
        context.beginPath();
        let drawing = false;
        for (let i = 2; i < PARTS - 2; i += 1) {
          if (turns[i]! < 0.55) {
            drawing = false;
            continue;
          }
          const x = leftX[i]! * 0.7 + rightX[i]! * 0.3;
          const y = leftY[i]! * 0.7 + rightY[i]! * 0.3;
          if (drawing) context.lineTo(x, y);
          else context.moveTo(x, y);
          drawing = true;
        }
        context.stroke();
      }
    },
  };
}
