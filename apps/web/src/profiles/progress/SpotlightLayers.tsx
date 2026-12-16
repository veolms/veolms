import type { RefObject } from "react";

import "./card-spotlight.css";

/**
 * The two decorative layers a spotlight card needs: the soft light under the
 * content and the rim that picks up the pointer. Both are filled from the
 * `--mouse-x`/`--mouse-y` properties the pointer hook writes.
 */
export function SpotlightLayers({
  spotlightRef,
  borderRef,
}: {
  spotlightRef: RefObject<HTMLDivElement | null>;
  borderRef: RefObject<HTMLDivElement | null>;
}) {
  return (
    <>
      <div ref={spotlightRef} className="card-spotlight" aria-hidden="true" />
      <div
        ref={borderRef}
        className="card-spotlight-border"
        aria-hidden="true"
      />
    </>
  );
}
