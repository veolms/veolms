import { useEffect, useRef, useState } from "react";

import { useEmbedMode } from "../../shell/embedMode";

/**
 * True once the block is within about a screen of the viewport. Inside the
 * editor's panel it is true at once: the frame's viewport never reports it.
 */
export function useNearViewport() {
  const ref = useRef<HTMLDivElement>(null);
  const [seenNear, setNear] = useState(false);
  const embedded = useEmbedMode();
  const near = seenNear || embedded;
  useEffect(() => {
    const element = ref.current;
    if (!element || near) return;
    if (typeof IntersectionObserver === "undefined") {
      setNear(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setNear(true);
          observer.disconnect();
        }
      },
      { rootMargin: "600px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [near]);
  return { ref, near };
}
