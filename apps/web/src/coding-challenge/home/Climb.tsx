import { CrownIcon as Crown } from "@phosphor-icons/react/Crown";
import { FlagCheckeredIcon as FlagCheckered } from "@phosphor-icons/react/FlagCheckered";
import { UserCircleIcon as UserCircle } from "@phosphor-icons/react/UserCircle";
import type { CSSProperties, ReactNode, Ref } from "react";
import veoUrl from "../../assets/veo/veo.webp";
import { ResponsiveAvatar } from "../../components/ResponsiveAvatar";
import { cn } from "../../lib/utils";
import { useAuthStore } from "../../store/auth.store";
import { challengeIcon, Glyph } from "../shared/ChallengeIcon";
import type { Stage } from "./challengeModel";

/** The dark area on top of the page, with Veo behind it. */
export function StageArea({
  ref,
  className,
  label,
  children,
}: {
  /** With it the area can take the focus. */
  ref?: Ref<HTMLElement>;
  className?: string;
  label?: string;
  children: ReactNode;
}) {
  return (
    <section
      ref={ref}
      tabIndex={ref ? -1 : undefined}
      aria-label={label}
      className={cn(
        "challenge-stage outline-none border-b border-[color-mix(in_srgb,var(--text)_12%,transparent)] px-5.5 pt-4.5 pb-5 @max-[37.5rem]:px-3 @max-[37.5rem]:py-3.5",
        className,
      )}
    >
      {children}
    </section>
  );
}

export function StagePill({ children }: { children: ReactNode }) {
  return (
    <span className="flex items-center gap-2 rounded-full bg-(--main-surface) px-3.25 py-1.75 text-sm font-semibold whitespace-nowrap text-(--text-secondary) [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-(--muted)">
      {children}
    </span>
  );
}

function Face() {
  const user = useAuthStore((state) => state.user);
  const ring =
    "mb-2.25 size-18.5 rounded-full object-cover shadow-[0_0_0_3px_var(--main-surface),0_0_0_5px_#f3d27a] @max-[37.5rem]:size-14.5";
  return user?.avatarDataUrl ? (
    <ResponsiveAvatar
      src={user.avatarDataUrl}
      sizes="74px"
      alt="You are here"
      width={74}
      height={74}
      className={ring}
    />
  ) : (
    <span
      role="img"
      aria-label="You are here"
      className={cn(ring, "grid place-items-center bg-(--surface)")}
    >
      <UserCircle size={48} weight="fill" aria-hidden="true" />
    </span>
  );
}

const stepWords = (section: Stage["sections"][number], stage: Stage) =>
  section.state === "done"
    ? stage.basics || section.finish
      ? "Done"
      : "Working"
    : section.state === "now"
      ? stage.basics || section.finish
        ? `${section.passed} of ${section.total}`
        : "Building now"
      : section.finish
        ? section.days.replace(/^Days \d+ to /, "Day ")
        : section.days;

/** The stage's parts as steps; the learner stands on the one being built. */
export function Climb({
  stage,
  heading,
  pill,
  last,
  onStep,
  foot,
}: {
  stage: Stage;
  heading: string;
  pill: ReactNode;
  /** This stage ends at the crown. */
  last: boolean;
  onStep: (sectionId: string) => void;
  foot: ReactNode;
}) {
  return (
    <StageArea label={stage.title}>
      <img
        src={veoUrl}
        alt=""
        aria-hidden="true"
        className="challenge-veo pointer-events-none absolute top-4.5 left-1/2 w-50 max-w-none -ml-25 opacity-9 mask-[linear-gradient(#000_55%,transparent_92%)] @max-[37.5rem]:top-4 @max-[37.5rem]:-ml-15 @max-[37.5rem]:w-30"
      />
      <div className="relative z-1 flex items-center justify-between gap-3">
        <h1
          id="challenge-home-title"
          className="text-[1.0625rem] font-bold @max-[37.5rem]:text-[0.9375rem]"
        >
          {heading}
        </h1>
        {pill}
      </div>
      <ol className="relative z-1 mx-auto mt-5 flex max-w-260 list-none items-end gap-2.5 p-0 @max-[43.75rem]:gap-1.75 @max-[37.5rem]:-mx-3 @max-[37.5rem]:mt-0 @max-[37.5rem]:overflow-x-auto @max-[37.5rem]:overflow-y-hidden @max-[37.5rem]:px-3 @max-[37.5rem]:pt-3.5 @max-[37.5rem]:[scrollbar-width:none]">
        {stage.sections.map((section, index) => {
          const now = section.state === "now";
          const done = section.state === "done";
          const icon = section.finish
            ? FlagCheckered
            : challengeIcon(section.icon);
          const words = stepWords(section, stage);
          const share = Math.max(0.12, section.passed / section.total);
          // The step is 54px high, and 24px more for each one before it.
          const iconFits = share * (54 + index * 24) > 40;
          return (
            <li
              key={section.id}
              ref={now ? centreOnPhone : undefined}
              style={{ "--i": index } as CSSProperties}
              className={cn(
                "grid min-w-0 flex-1 justify-items-center gap-0.75 text-center @max-[37.5rem]:flex-[0_0_6.5rem]",
                done
                  ? "challenge-done"
                  : now
                    ? "challenge-now"
                    : "challenge-wait",
              )}
            >
              {now ? (
                <Face />
              ) : last && index === stage.sections.length - 1 ? (
                <Crown
                  size={34}
                  weight="fill"
                  aria-hidden="true"
                  className="challenge-crown text-[#8fd8f5] drop-shadow-[0_2px_3px_rgb(0_0_0/0.35)]"
                />
              ) : null}
              <b
                className={cn(
                  "text-[0.9375rem] leading-tight @max-[43.75rem]:text-sm",
                  done
                    ? "text-[#8fe8c6]"
                    : now
                      ? "text-[#f6d57e]"
                      : "text-(--soft)",
                )}
              >
                {section.name}
              </b>
              <small className="mb-2 text-[0.8125rem] leading-[1.35] text-(--soft)">
                {words}
              </small>
              <button
                type="button"
                onClick={() => onStep(section.id)}
                aria-label={`${section.name}: ${words}. Show its problems`}
                className="challenge-block h-[calc(54px+var(--i)*24px)] cursor-pointer border-0 hover:brightness-108 focus-visible:outline-2 focus-visible:-outline-offset-3 focus-visible:outline-(--accent) @max-[37.5rem]:h-[calc(48px+var(--i)*17px)] [&_svg]:relative [&_svg]:size-8.5 @max-[37.5rem]:[&_svg]:size-7"
              >
                {now ? (
                  <>
                    <span
                      className="challenge-fill"
                      style={{ height: `${share * 100}%` }}
                    >
                      {iconFits ? <Glyph icon={icon} /> : null}
                    </span>
                    {iconFits ? null : (
                      <Glyph icon={icon} className="text-(--gold)" />
                    )}
                  </>
                ) : (
                  <Glyph
                    icon={icon}
                    className={done ? "top-1.25" : undefined}
                  />
                )}
              </button>
            </li>
          );
        })}
      </ol>
      <div
        aria-hidden="true"
        className="mx-auto mt-2 mb-3.5 h-px max-w-260 bg-[linear-gradient(90deg,transparent,color-mix(in_srgb,#8fd8f5_30%,transparent),transparent)]"
      />
      <div className="flex justify-end">{foot}</div>
    </StageArea>
  );
}

/** On a phone the steps scroll sideways: the learner's own is in view. */
function centreOnPhone(step: HTMLLIElement | null) {
  const row = step?.parentElement;
  if (row && row.scrollWidth > row.clientWidth)
    row.scrollLeft = step.offsetLeft - (row.clientWidth - step.clientWidth) / 2;
}
