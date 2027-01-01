import { useLayoutEffect, useState } from "react";

/**
 * Tailwind's `2xl` container width (42rem): a column narrower than this
 * gets the phone layout, whatever the window's width (the same switch
 * point the Video card on the Edit lesson page uses).
 */
export const NARROW_COLUMN_PX = 672;

/**
 * Whether an element's own width is under `below` pixels. With the
 * parts list and a settings panel open, a laptop's work column is as narrow
 * as a phone. Use it where the phone layout swaps components (a classes-only
 * change can use `@max-2xl:` on a `@container` instead). Pass `ref` to the
 * element; false until it is measured. A `below` that is a function is read at
 * every measure, for a limit that follows the page; pass a stable one.
 */
export function useNarrowColumn(
  below: number | (() => number) = NARROW_COLUMN_PX,
) {
  const [element, ref] = useState<HTMLElement | null>(null);
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    if (!element) return;
    const measure = () => {
      // A part that is not shown (`hidden`) is 0 wide: keep what it was.
      const width = element.clientWidth;
      if (width)
        setNarrow(width < (typeof below === "function" ? below() : below));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [element, below]);
  return { ref, narrow };
}
