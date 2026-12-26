import { between, clamp01, type Tone } from "./palette";
import { starPath } from "./shapes";
import { traceBox, type Box, type Scene, type SceneSetup } from "./stage";

/*
 * Light around the card: a glow that breathes once along its edge, stars
 * that twinkle in turn, and fine dust drifting away.
 */

const DURATION = 1.8;

/** A point just outside the card: how far round its edge, and how far out. */
interface Spot {
  round: number;
  out: number;
  tone: Tone;
  halo: HTMLCanvasElement;
  size: number;
  from: number;
  life: number;
}

function haloFor(colour: string): HTMLCanvasElement {
  const halo = document.createElement("canvas");
  halo.width = halo.height = 64;
  const context = halo.getContext("2d");
  if (context) {
    context.fillStyle = colour;
    context.fillRect(0, 0, 64, 64);
    const soft = context.createRadialGradient(32, 32, 0, 32, 32, 32);
    soft.addColorStop(0, "rgba(0,0,0,0.55)");
    soft.addColorStop(0.45, "rgba(0,0,0,0.16)");
    soft.addColorStop(1, "rgba(0,0,0,0)");
    context.globalCompositeOperation = "destination-in";
    context.fillStyle = soft;
    context.fillRect(0, 0, 64, 64);
  }
  return halo;
}

/** Where `round` (0 to 1) lies on the card's edge, pushed `out` from it. */
function place(card: Box, round: number, out: number, point: [number, number]) {
  const { x, y, width, height } = card;
  let along = round * 2 * (width + height);
  if (along < width) {
    point[0] = x + along;
    point[1] = y - out;
    return;
  }
  along -= width;
  if (along < height) {
    point[0] = x + width + out;
    point[1] = y + along;
    return;
  }
  along -= height;
  if (along < width) {
    point[0] = x + width - along;
    point[1] = y + height + out;
    return;
  }
  point[0] = x - out;
  point[1] = y + height - (along - width);
}

export function createSparkles({
  card,
  ratio,
  palette,
  share,
  fromSides,
}: SceneSetup): Scene {
  const { accent, gold, pink, violet, aqua } = palette;
  const tones = [gold, accent, gold, pink, violet, gold, aqua, accent];
  const halos = tones.map((tone) => haloFor(tone.front));
  const star = starPath();
  // Round a card; under a bar, only along its lower edge.
  const lower = card.width / (2 * (card.width + card.height));
  const around = (at: number) => (fromSides ? 0.5 + at * lower : at);
  const count = Math.round(22 * share);
  const stars: Spot[] = Array.from({ length: count }, (_, index) => ({
    round: around((index + between(0.1, 0.9)) / count),
    out: between(5, fromSides ? 90 : 34),
    tone: tones[index % tones.length]!,
    halo: halos[index % tones.length]!,
    // A few large ones among many small.
    size: index % 4 === 0 ? between(18, 25) : between(8, 14),
    from: ((index * 9) % count) * (0.85 / count) + between(-0.12, 0.08),
    life: between(0.65, 0.95),
  }));
  const dust: Spot[] = Array.from(
    { length: Math.round(56 * share) },
    (_, index) => ({
      round: around(Math.random()),
      out: between(16, fromSides ? 130 : 62),
      tone: tones[index % tones.length]!,
      halo: halos[index % tones.length]!,
      size: between(1.1, 2.6),
      from: between(0, 0.6),
      life: between(0.7, 1.2),
    }),
  );
  const point: [number, number] = [0, 0];

  return {
    duration: DURATION,
    draw(context, time) {
      // One breath of accent and gold; the card itself is cut out.
      const breath = Math.sin(Math.PI * clamp01(time / 1.65));
      // Each leans its own way, so the two do not mix into a muddy edge.
      for (const [tone, blur, strength, lean] of [
        [accent, 40, 0.9, 1],
        [gold, 30, 0.8, -1],
      ] as const) {
        context.globalAlpha = breath * strength;
        context.shadowColor = context.fillStyle = tone.front;
        context.shadowBlur = blur * ratio;
        context.shadowOffsetX = -12 * lean * ratio;
        context.shadowOffsetY = 7 * lean * ratio;
        context.beginPath();
        traceBox(context, card, card.radius);
        context.fill();
      }
      context.shadowOffsetX = context.shadowOffsetY = 0;
      context.shadowBlur = 0;
      context.shadowColor = "transparent";

      for (const speck of dust) {
        const part = (time - speck.from) / speck.life;
        if (part <= 0 || part >= 1) continue;
        const eased = 1 - (1 - part) ** 2;
        place(card, speck.round, 2 + speck.out * eased, point);
        context.globalAlpha = Math.sin(Math.PI * part) * 0.9;
        context.fillStyle = speck.tone.front;
        context.beginPath();
        context.arc(point[0], point[1] + 10 * part * part, speck.size, 0, 7);
        context.fill();
      }

      for (const spark of stars) {
        const part = (time - spark.from) / spark.life;
        if (part <= 0 || part >= 1) continue;
        const grow = Math.sin(Math.PI * part) ** 0.7;
        const size = spark.size * grow;
        place(card, spark.round, spark.out + 6 * part, point);
        const [x, y] = point;
        context.globalAlpha = grow;
        context.drawImage(
          spark.halo,
          x - size * 1.8,
          y - size * 1.8,
          size * 3.6,
          size * 3.6,
        );
        context.save();
        context.translate(x, y);
        context.rotate((part - 0.5) * 1.1);
        context.scale(size, size);
        context.fillStyle = spark.tone.front;
        context.fill(star);
        context.scale(0.45, 0.45);
        context.fillStyle = "#fff";
        context.fill(star);
        context.restore();
      }
    },
  };
}
