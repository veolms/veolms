import type { OfferCelebration } from "@veolms/contracts";

import { isWeakDevice, readPalette } from "./palette";
import { createPoppers } from "./poppers";
import { createRibbons } from "./ribbons";
import { createSparkles } from "./sparkles";
import { createStage, type Scene, type SceneSetup } from "./stage";

/*
 * The moving part of a celebration: short, silent and never in the way of a
 * tap. `onDone` is called when it has played out.
 */

type Effect = Exclude<OfferCelebration, "none">;

const SCENES: Record<Effect, (setup: SceneSetup) => Scene> = {
  poppers: createPoppers,
  ribbons: createRibbons,
  sparkles: createSparkles,
};

export function runEffect(
  effect: Effect,
  origin: HTMLElement | null,
  onDone: () => void,
  from: "card" | "sides" = "card",
): (() => void) | undefined {
  const stage = createStage(origin);
  if (!stage) return undefined;
  const scene = SCENES[effect]({
    width: stage.width,
    height: stage.height,
    card: stage.card,
    ratio: stage.ratio,
    palette: readPalette(),
    share: isWeakDevice() ? 0.5 : 1,
    phone: stage.width < 640,
    fromSides: from === "sides",
  });
  // The card gives a small pop with its sparkles.
  const pop =
    effect === "sparkles" && from === "card"
      ? origin?.animate(
          { transform: ["scale(0.92)", "scale(1.03)", "scale(1)"] },
          { duration: 420, easing: "ease-out" },
        )
      : undefined;
  const { pathname } = window.location;
  let start: number | undefined;
  let last = 0;
  let frame = 0;

  const draw = (now: number) => {
    start ??= now;
    const time = (now - start) / 1000;
    if (time >= scene.duration || window.location.pathname !== pathname) {
      onDone();
      return;
    }
    const step = Math.min(time - last, 0.05);
    last = time;
    stage.frame((context) => scene.draw(context, time, step));
    frame = window.requestAnimationFrame(draw);
  };
  frame = window.requestAnimationFrame(draw);

  return () => {
    window.cancelAnimationFrame(frame);
    pop?.cancel();
    stage.remove();
  };
}
