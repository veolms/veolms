/** An iPhone or iPad; an iPad's browser says it is a Mac. */
export const isAppleTouch = () =>
  /iPhone|iPad|iPod/u.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
