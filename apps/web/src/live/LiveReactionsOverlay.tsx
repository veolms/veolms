import { useEffect, useRef } from "react";

import type {
  LiveReactionEvent,
  LiveRoomController,
} from "./liveRoomController";

/** One reaction rising from the bottom left, with who sent it. */
function FloatingReaction({
  reaction,
  lane,
}: {
  reaction: LiveReactionEvent;
  lane: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    // Plays once; reduced motion fades in place instead of rising.
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const sway = (lane % 2 === 0 ? 1 : -1) * 14;
    const animation = element.animate(
      still
        ? [{ opacity: 0 }, { opacity: 1, offset: 0.1 }, { opacity: 0 }]
        : [
            { transform: "translate(0, 0) scale(0.4)", opacity: 0 },
            {
              transform: `translate(${sway / 2}px, -8vh) scale(1.2)`,
              opacity: 1,
              offset: 0.08,
            },
            {
              transform: `translate(${sway}px, -18vh) scale(1)`,
              opacity: 1,
              offset: 0.18,
            },
            {
              transform: `translate(${-sway}px, -46vh) scale(1)`,
              opacity: 1,
              offset: 0.75,
            },
            { transform: "translate(0, -58vh) scale(0.9)", opacity: 0 },
          ],
      { duration: 3_800, easing: "ease-out", fill: "forwards" },
    );
    return () => animation.cancel();
  }, [lane]);
  return (
    <div
      ref={ref}
      className="absolute bottom-0 flex flex-col items-center gap-1 opacity-0"
      style={{ left: `${lane * 68}px` }}
    >
      <span className="text-[44px] leading-none drop-shadow-[0_4px_10px_rgb(0_0_0/0.35)] sm:text-[56px]">
        {reaction.emoji}
      </span>
      <span className="max-w-32 truncate rounded-full bg-[#202124]/85 px-2.5 py-1 text-xs font-semibold text-white shadow-sm">
        {reaction.name}
      </span>
    </div>
  );
}

/** The reactions layer over the stage; it never takes clicks. */
export function LiveReactionsOverlay({
  controller,
}: {
  controller: LiveRoomController;
}) {
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute bottom-4 left-4 z-20 h-0 w-72"
    >
      {controller.reactions.map((reaction, index) => (
        <FloatingReaction
          key={reaction.id}
          reaction={reaction}
          lane={index % 4}
        />
      ))}
    </div>
  );
}
