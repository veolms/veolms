import { useLayoutEffect, useRef, type ReactNode } from "react";

import { FLIGHT_MS } from "./flyingMessage.store";

/** A message for later leaves the chat: it rises, stays a moment, and goes. */
export function FlyAway({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const flight = ref.current?.animate(
      [
        { opacity: 0, transform: "translateY(26px)" },
        { offset: 0.22, opacity: 1, transform: "none" },
        {
          offset: 0.62,
          opacity: 1,
          transform: "none",
          easing: "cubic-bezier(.5,0,.9,.4)",
        },
        { opacity: 0, transform: "translate(14px,-54px) scale(.9)" },
      ],
      {
        duration: FLIGHT_MS,
        easing: "cubic-bezier(.5,0,.75,0)",
        fill: "forwards",
      },
    );
    return () => flight?.cancel();
  }, []);
  return (
    <div ref={ref} aria-hidden="true" inert className="origin-bottom-right">
      {children}
    </div>
  );
}
