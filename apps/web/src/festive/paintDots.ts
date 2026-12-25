/** Where a dot is in its tile, in per cent, and its radius in px. */
export type Dot = readonly [x: number, y: number, radius: number];

/**
 * Dots in `color` as one background image, so a whole layer of snow or
 * stars is a single element however many it holds.
 */
export const paintDots = (dots: readonly Dot[], color: string) =>
  dots
    .map(
      ([x, y, radius]) =>
        `radial-gradient(circle at ${x}% ${y}%, ${color} ${radius}px, transparent ${radius + 0.7}px)`,
    )
    .join(",");
