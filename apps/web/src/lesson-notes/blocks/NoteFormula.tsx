import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { drawNoteFormula } from "./drawNoteFormula";

type Draw = typeof drawNoteFormula;

// Kept once loaded: a formula typed in the editor then redraws before paint.
let loaded: Draw | null = null;

async function loadDraw() {
  loaded = (await import("./drawNoteFormula")).drawNoteFormula;
  return loaded;
}

/**
 * A formula drawn from its LaTeX. `children` (the source) show until temml
 * is in, on the server, and when it cannot load or draw this formula.
 */
export function NoteFormula({
  latex,
  display = false,
  children,
}: {
  latex: string;
  display?: boolean;
  children: ReactNode;
}) {
  const boxRef = useRef<HTMLSpanElement>(null);
  const [drawn, setDrawn] = useState(false);

  useLayoutEffect(() => {
    let stale = false;
    const draw = (render: Draw) => {
      const box = boxRef.current;
      if (stale || !box) return;
      try {
        render(latex, box, display);
        setDrawn(true);
      } catch {
        setDrawn(false);
      }
    };
    if (loaded) draw(loaded);
    else void loadDraw().then(draw, () => {});
    return () => {
      stale = true;
    };
  }, [latex, display]);

  const Wrapper = display ? "div" : "span";
  return (
    <Wrapper className={display ? "min-w-0" : undefined}>
      {/* Its own scroll box: a wide formula never scrolls the page. Not
          selectable, so a copy takes the source below, not loose symbols. */}
      <span
        ref={boxRef}
        className={
          drawn
            ? `note-formula max-w-full overflow-x-auto overflow-y-hidden select-none [scrollbar-width:thin] ${display ? "flex py-1" : "inline-block py-0.5 [baseline-source:first]"}`
            : "hidden"
        }
      />
      {drawn ? (
        <span aria-hidden className="text-[0px]">
          {latex}
        </span>
      ) : (
        children
      )}
    </Wrapper>
  );
}
