import type { OfferCelebration } from "@veolms/contracts";

import { prefersReducedMotion } from "../../components/likeFeedback";

/**
 * Plays a link's celebration and returns what stops it. The drawing code is
 * fetched only when something will move. It also stops by itself on a hidden
 * tab and on a press of a pay button.
 */
export function playCelebration(
  effect: OfferCelebration,
  { origin }: { origin?: HTMLElement | null } = {},
): () => void {
  if (
    effect === "none" ||
    prefersReducedMotion() ||
    document.visibilityState !== "visible"
  ) {
    return () => undefined;
  }

  const { pathname } = window.location;
  let stopped = false;
  let stopEffect: (() => void) | undefined;
  const stop = () => {
    stopped = true;
    stopEffect?.();
    stopEffect = undefined;
    document.removeEventListener("pointerdown", onPress, true);
    document.removeEventListener("click", onPress, true);
    document.removeEventListener("visibilitychange", onHidden);
  };
  const onPress = (event: Event) => {
    if ((event.target as Element).closest?.("[data-pay-action]")) stop();
  };
  const onHidden = () => {
    if (document.visibilityState !== "visible") stop();
  };
  document.addEventListener("pointerdown", onPress, true);
  // A press from the keyboard has no pointer.
  document.addEventListener("click", onPress, true);
  document.addEventListener("visibilitychange", onHidden);

  import("./effects")
    .then(({ runEffect }) => {
      if (stopped || window.location.pathname !== pathname) return stop();
      stopEffect = runEffect(effect, origin ?? null, stop);
    })
    .catch(stop);

  return stop;
}
