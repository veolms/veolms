import { resumePaneClasses } from "./learnerHeroLayout";

/**
 * The light of the hero's glow (see `phoneBackdropClasses`), which comes
 * from the top right corner, falling on the card: its top right edge
 * catches it as a soft rim, and a faint wash of it lies just inside. Both
 * are in the theme's accent, kept very soft, and fainter by day.
 */
const cornerLightClasses = [
  "[--glow:var(--accent)] supports-[color:oklch(from_white_l_c_h)]:[--glow:oklab(from_var(--accent)_max(l,0.7)_a_b)]",
  "before:pointer-events-none before:absolute before:inset-0 before:rounded-[inherit] before:bg-[radial-gradient(70%_90%_at_100%_0%,color-mix(in_srgb,var(--glow)_8%,transparent),transparent_70%)]",
  "after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:p-px after:bg-[radial-gradient(55%_75%_at_100%_0%,color-mix(in_srgb,var(--glow)_32%,transparent),color-mix(in_srgb,var(--glow)_10%,transparent)_45%,transparent_75%)] after:[mask:linear-gradient(#000_0_0)_content-box_exclude,linear-gradient(#000_0_0)]",
  // It follows the lamp, as the glow does (see `phoneBackdropClasses`).
  "before:transition-opacity before:duration-300 after:transition-opacity after:duration-300 motion-reduce:before:transition-none motion-reduce:after:transition-none",
  "[[data-lamp=off]_&]:before:opacity-0 [[data-lamp=off]_&]:after:opacity-0",
  "[:root[data-theme=light]_&]:[--glow:var(--accent)] [:root[data-theme=light]_&]:before:opacity-0 [:root[data-theme=light]_&]:after:opacity-0 [:root[data-theme=light]_[data-lamp=on]_&]:before:opacity-60 [:root[data-theme=light]_[data-lamp=on]_&]:after:opacity-50",
].join(" ");

/**
 * The goal card's own room. It is drawn on the same frosted surface as the
 * course's card under it, and stands in for the laptop's screen, which a
 * phone does not show (see `pictureBandClasses`).
 */
export const goalCardClasses = `${resumePaneClasses} ${cornerLightClasses} w-full p-4 sm:hidden`;

const pulse = "animate-pulse motion-reduce:animate-none";
const placeholder = `${pulse} block rounded-md bg-current/14`;

export function LearnerGoalCardSkeleton() {
  return (
    <div aria-hidden="true" className={goalCardClasses}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <span className={`${placeholder} mt-0.5 h-4 w-28`} />
          <span className={`${placeholder} mt-3.5 h-10 w-40`} />
        </div>
        <span className={`${placeholder} size-12 rounded-2xl`} />
      </div>
      <span className={`${placeholder} mt-4 h-2.5 rounded-full`} />
      <div className="mt-4 flex h-5 items-center gap-4">
        <span className={`${placeholder} h-3.5 w-20`} />
        <span className={`${placeholder} h-3.5 w-22`} />
        <span className={`${placeholder} h-3.5 w-26`} />
      </div>
    </div>
  );
}
