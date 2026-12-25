import type { OfferCelebration } from "@veolms/contracts";

/*
 * The moving part of a celebration: small, short, silent and never in the
 * way of a tap. `onDone` is called when it has played out.
 */

type Effect = Exclude<OfferCelebration, "none">;

/** Read on light and dark alike, beside the academy's accent. */
const FESTIVE_COLOURS = ["#f59e0b", "#ec4899", "#14b8a6"];
const GRAVITY = 1600;

interface Piece {
  x: number;
  y: number;
  vx: number;
  vy: number;
  width: number;
  height: number;
  angle: number;
  spin: number;
  colour: string;
}

const between = (min: number, max: number) => min + Math.random() * (max - min);

function isWeakDevice(): boolean {
  const { hardwareConcurrency, deviceMemory } = navigator as Navigator & {
    deviceMemory?: number;
  };
  return hardwareConcurrency <= 4 || (deviceMemory ?? 8) <= 2;
}

function readColours(): string[] {
  const accent = getComputedStyle(document.body)
    .getPropertyValue("--accent")
    .trim();
  return accent ? [accent, ...FESTIVE_COLOURS] : FESTIVE_COLOURS;
}

const pick = (colours: string[], index: number) =>
  colours[index % colours.length]!;

/** Under dialogs, unless it is played from inside one (the staff preview). */
const layerFor = (origin: HTMLElement | null) =>
  origin?.closest("dialog, [role='dialog']") ? "1300" : "49";

function makePoppers(count: number, width: number, height: number): Piece[] {
  const colours = readColours();
  return Array.from({ length: count * 2 }, (_, index) => {
    const side = index < count ? 1 : -1;
    return {
      x: side === 1 ? 0 : width,
      y: height * 0.85,
      vx: side * between(0.1, 0.75) * width,
      vy: -Math.sqrt(2 * GRAVITY * height * between(0.25, 0.65)),
      width: between(5, 9),
      height: between(8, 13),
      angle: between(0, Math.PI),
      spin: between(-10, 10),
      colour: pick(colours, index),
    };
  });
}

function makeRibbons(count: number, width: number, height: number): Piece[] {
  const colours = readColours();
  return Array.from({ length: count }, (_, index) => ({
    x: between(0, width),
    y: between(-height * 0.2, -20),
    vx: between(-20, 20),
    vy: between(0.3, 0.45) * height,
    width: 4,
    height: between(16, 26),
    angle: between(-0.6, 0.6),
    spin: between(-2, 2),
    colour: pick(colours, index),
  }));
}

function runCanvas(
  effect: "poppers" | "ribbons",
  origin: HTMLElement | null,
  onDone: () => void,
): (() => void) | undefined {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  if (!context) return undefined;
  const width = window.innerWidth;
  const height = window.innerHeight;
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = width * ratio;
  canvas.height = height * ratio;
  canvas.setAttribute("aria-hidden", "true");
  canvas.className = "pointer-events-none fixed inset-0 h-full w-full";
  canvas.style.zIndex = layerFor(origin);
  context.scale(ratio, ratio);
  document.body.append(canvas);

  const ribbons = effect === "ribbons";
  const share = isWeakDevice() ? 0.5 : 1;
  const pieces = ribbons
    ? makeRibbons(36 * share, width, height)
    : makePoppers(Math.round(35 * share), width, height);
  const duration = ribbons ? 2.2 : 1.8;
  const { pathname } = window.location;
  let start: number | undefined;
  let last = 0;
  let frame = 0;

  const draw = (now: number) => {
    start ??= now;
    const time = (now - start) / 1000;
    if (time >= duration || window.location.pathname !== pathname) {
      onDone();
      return;
    }
    const step = Math.min(time - last, 0.05);
    last = time;
    context.clearRect(0, 0, width, height);
    const fade = Math.min(1, (duration - time) / 0.4);
    for (const piece of pieces) {
      if (!ribbons) piece.vy += GRAVITY * step;
      piece.x +=
        (piece.vx + (ribbons ? Math.sin(time * 4 + piece.angle) * 30 : 0)) *
        step;
      piece.y += piece.vy * step;
      piece.angle += piece.spin * step;
      // Ribbons are gone before the lower third, where the buy bar is.
      const low = ribbons
        ? Math.max(0, Math.min(1, (height * 0.66 - piece.y) / (height * 0.2)))
        : 1;
      context.save();
      context.globalAlpha = fade * low;
      context.fillStyle = piece.colour;
      context.translate(piece.x, piece.y);
      context.rotate(piece.angle);
      context.fillRect(
        -piece.width / 2,
        -piece.height / 2,
        piece.width,
        piece.height,
      );
      context.restore();
    }
    frame = window.requestAnimationFrame(draw);
  };
  frame = window.requestAnimationFrame(draw);

  return () => {
    window.cancelAnimationFrame(frame);
    canvas.remove();
  };
}

/** The card pops in and a few sparks leave its edge. */
function runSparkles(
  origin: HTMLElement | null,
  onDone: () => void,
): () => void {
  const colours = readColours();
  const box = origin?.getBoundingClientRect() ?? {
    left: window.innerWidth / 2 - 100,
    top: 100,
    width: 200,
    height: 80,
  };
  const count = isWeakDevice() ? 7 : 14;
  const animations: Animation[] = [];
  const sparks: HTMLElement[] = [];
  if (origin) {
    animations.push(
      origin.animate(
        { transform: ["scale(0.92)", "scale(1.03)", "scale(1)"] },
        { duration: 420, easing: "ease-out" },
      ),
    );
  }
  for (let index = 0; index < count; index += 1) {
    const angle = (index / count) * Math.PI * 2;
    const x = Math.cos(angle);
    const y = Math.sin(angle);
    // Where this direction leaves the card's rectangle.
    const reach = Math.min(
      box.width / 2 / Math.abs(x || 0.001),
      box.height / 2 / Math.abs(y || 0.001),
    );
    const spark = document.createElement("span");
    spark.setAttribute("aria-hidden", "true");
    spark.className = "pointer-events-none fixed size-1.5 rounded-full";
    spark.style.left = `${box.left + box.width / 2 + x * reach}px`;
    spark.style.top = `${box.top + box.height / 2 + y * reach}px`;
    spark.style.background = pick(colours, index);
    spark.style.zIndex = layerFor(origin);
    document.body.append(spark);
    sparks.push(spark);
    animations.push(
      spark.animate(
        [
          { transform: "translate(-50%, -50%) scale(0)", opacity: 1 },
          {
            transform: `translate(calc(-50% + ${x * 22}px), calc(-50% + ${y * 22}px)) scale(1)`,
            opacity: 1,
            offset: 0.5,
          },
          {
            transform: `translate(calc(-50% + ${x * 34}px), calc(-50% + ${y * 34}px)) scale(0)`,
            opacity: 0,
          },
        ],
        { duration: 800, delay: 180, easing: "ease-out", fill: "both" },
      ),
    );
  }
  const timer = window.setTimeout(onDone, 1000);
  return () => {
    window.clearTimeout(timer);
    for (const animation of animations) animation.cancel();
    for (const spark of sparks) spark.remove();
  };
}

export function runEffect(
  effect: Effect,
  origin: HTMLElement | null,
  onDone: () => void,
): (() => void) | undefined {
  return effect === "sparkles"
    ? runSparkles(origin, onDone)
    : runCanvas(effect, origin, onDone);
}
