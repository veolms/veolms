/** What "View: Increase Current View Size" adds per press in VS Code (px). */
const STEP = 60;
const MOST_STEPS = 5;

/** How many times to press "Increase Current View Size" so a panel `height` px tall holds a page that needs `need` px. */
export const growSteps = (height: number, need: number): number =>
  Math.min(MOST_STEPS, Math.max(0, Math.ceil((need - height) / STEP)));

/** A panel under 40 px is hidden or still being laid out: not a reading to act on. */
export const isReading = (height: number): boolean => height >= 40;
