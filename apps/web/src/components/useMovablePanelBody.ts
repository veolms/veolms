import { useCallback, useState } from "react";

import type { SidePanelVariant } from "./useSidePanelVariant";

/** Where the keyboard and the scrolling are in an element about to be moved. */
function readPlace(element: HTMLElement) {
  const active = document.activeElement;
  return {
    focused:
      active instanceof HTMLElement && element.contains(active) ? active : null,
    scrolled: [...element.querySelectorAll("*")]
      .filter((box) => box.scrollTop || box.scrollLeft)
      .map((box) => ({ box, top: box.scrollTop, left: box.scrollLeft })),
  };
}

/**
 * One element for what a `SidePanel` holds, moved into whichever frame is
 * shown: the content is drawn into it through a portal and stays mounted, so
 * a turned phone or a narrowed window keeps what was typed.
 *
 * `dock` is the ref of the place for it in a frame. `element` is null until it
 * is on the page, so that the content can take the focus and measure itself
 * as it appears (the phone's sheet arrives a moment after its frame).
 */
export function useMovablePanelBody(frame: SidePanelVariant, open: boolean) {
  const [element] = useState(() => {
    if (typeof document === "undefined") return null;
    const holder = document.createElement("div");
    holder.className = "contents";
    return holder;
  });

  // Read while the old frame is still on the page: an element that is taken
  // out loses its focus and its scrolling.
  const [drawn, setDrawn] = useState<{
    frame: SidePanelVariant;
    place: ReturnType<typeof readPlace> | null;
  }>({ frame, place: null });
  if (drawn.frame !== frame)
    setDrawn({ frame, place: element && readPlace(element) });

  const [docked, setDocked] = useState(false);
  if (!open && docked) setDocked(false);

  const dock = useCallback(
    (slot: HTMLElement | null) => {
      if (!slot || !element) return;
      if (element.parentNode !== slot) slot.append(element);
      for (const { box, top, left } of drawn.place?.scrolled ?? [])
        box.scrollTo({ top, left, behavior: "instant" });
      const focused = drawn.place?.focused;
      if (focused && element.contains(focused))
        focused.focus({ preventScroll: true });
      setDocked(true);
    },
    [element, drawn],
  );

  return { element: docked ? element : null, dock };
}
