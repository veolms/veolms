import { PAUSED_WHILE_SCROLLING } from "../lib/page-scrolling";
import { burstSize, FireworkBurst } from "./FireworkBurst";
import "./diwali.css";

export { DiwaliDiyaRow as Row } from "./DiwaliDiyaRow";

/** A rocket's trail climbs to the burst, which then opens and fades. */
function Firework({
  left,
  top,
  size,
  trail,
  color,
  delay,
}: {
  left: string;
  top: string;
  size: number;
  trail: number;
  color: string;
  delay: string;
}) {
  return (
    <span className="absolute size-0" style={{ left, top }}>
      <span
        style={{ height: trail, animationDelay: delay }}
        className={`absolute top-0 -left-px w-0.5 animate-[diwali-rocket_8.4s_cubic-bezier(.3,.6,.4,1)_infinite] [:root[data-lesson-playing]_&]:hidden rounded-full bg-[linear-gradient(to_bottom,#FFF1CF_0,rgb(255_196_110/0.55)_10px,transparent_44px)] opacity-0 motion-reduce:hidden ${PAUSED_WHILE_SCROLLING}`}
      />
      <FireworkBurst
        style={{ ...burstSize(size), animationDelay: delay, color }}
        className={`absolute -translate-1/2 animate-[diwali-burst_8.4s_cubic-bezier(.15,.7,.3,1)_infinite] [:root[data-lesson-playing]_&]:hidden overflow-visible opacity-0 motion-reduce:hidden ${PAUSED_WHILE_SCROLLING}`}
      />
    </span>
  );
}

const stars: readonly [left: string, top: string, delay: string][] = [
  ["14%", "13%", "0s"],
  ["86%", "24%", ".9s"],
  ["58%", "6.5%", "1.7s"],
  ["36%", "29%", ".9s"],
  ["92%", "44%", "0s"],
  ["6%", "39%", "1.7s"],
];

/** Diwali's sky: twinkling stars and four fireworks, one after another. */
export function Sky() {
  return (
    <div className="absolute inset-x-0 top-0 -bottom-12 mask-[linear-gradient(to_top,black_0%,black_63%,transparent)]">
      {stars.map(([left, top, delay]) => (
        <span
          key={`${left}${top}`}
          style={{ left, top, animationDelay: delay }}
          className={`absolute size-0.5 animate-[diwali-twinkle_2.8s_ease-in-out_infinite] rounded-full bg-[#fff3d6] motion-reduce:animate-none [:root[data-rendering=software]_&]:animate-none [:root[data-lesson-playing]_&]:animate-none [:root[data-theme=light]_&]:bg-[#d79a3a] ${PAUSED_WHILE_SCROLLING}`}
        />
      ))}
      <Firework
        left="28%"
        top="27.6%"
        size={74}
        trail={150}
        color="#FFD27A"
        delay="0s"
      />
      <Firework
        left="74%"
        top="18%"
        size={86}
        trail={180}
        color="#FF9FB0"
        delay="2.8s"
      />
      <Firework
        left="60%"
        top="45.5%"
        size={56}
        trail={120}
        color="#FFF1D0"
        delay="5.2s"
      />
      <Firework
        left="18%"
        top="52%"
        size={48}
        trail={100}
        color="#B9C2FF"
        delay="6.8s"
      />
    </div>
  );
}
