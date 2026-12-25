import type { Icon } from "@phosphor-icons/react";
import { CaretDownIcon as CaretDown } from "@phosphor-icons/react/CaretDown";
import { CaretRightIcon as CaretRight } from "@phosphor-icons/react/CaretRight";
import { SkipBackIcon as SkipBack } from "@phosphor-icons/react/SkipBack";
import { SkipForwardIcon as SkipForward } from "@phosphor-icons/react/SkipForward";
import { useEffect, useRef, type ReactNode } from "react";
import { Link, useLocation } from "react-router";
import { cn } from "../../lib/utils";
import { StageArea } from "./Climb";

const FOCUS =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)";
const PILL =
  "flex min-h-11 items-center gap-1.5 rounded-full border-0 bg-(--button-helper) px-4 text-sm! font-semibold! text-(--text)";

/** Opens the list where it is a sheet. */
export function ProblemsButton({ onOpen }: { onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn(PILL, "cursor-pointer lg:hidden", FOCUS)}
    >
      Problems
      <CaretRight size={14} weight="bold" aria-hidden="true" />
    </button>
  );
}

/** What was opened, in the Climb's place, with the ones before and after. */
export function Watch({
  top,
  previous,
  next,
  onClose,
  onList,
  children,
  video = false,
}: {
  top: string;
  /** Addresses; null at the ends, left out where there is no order. */
  previous?: string | null;
  next?: string | null;
  onClose: () => void;
  onList: () => void;
  children: ReactNode;
  video?: boolean;
}) {
  const { pathname } = useLocation();
  const area = useRef<HTMLElement>(null);
  // What was opened takes the focus, not a button in it: Enter is then the
  // key of its main button, whatever the learner opened it with.
  useEffect(() => {
    if (!area.current?.contains(document.activeElement))
      area.current?.focus({ preventScroll: true });
  }, [pathname]);
  return (
    <StageArea
      ref={area}
      label={top}
      className={cn(
        "grid min-h-110 grid-rows-[auto_minmax(0,1fr)_auto] gap-3 @max-[37.5rem]:min-h-100",
        video && "min-h-0!",
      )}
    >
      <div className="grid min-h-11 grid-cols-[2.75rem_minmax(0,1fr)_2.75rem] items-center">
        <button
          type="button"
          aria-label="Back to the challenge home"
          onClick={onClose}
          className={cn(
            "grid size-11 cursor-pointer place-items-center rounded-lg border-0 bg-transparent text-(--text) hover:bg-[color-mix(in_srgb,var(--text)_8%,transparent)]",
            FOCUS,
          )}
        >
          <CaretDown size={20} weight="bold" aria-hidden="true" />
        </button>
        <p className="text-center text-sm font-semibold text-(--text-secondary)">
          {top}
        </p>
      </div>
      <div
        className={
          video
            ? "mx-auto my-1.5 w-full max-w-120 rounded-[14px] shadow-[0_12px_30px_rgb(0_0_0/0.45)]"
            : "mx-auto grid max-w-160 content-center justify-items-center gap-2.5 text-center"
        }
      >
        {children}
      </div>
      <div className="flex min-h-11 items-center justify-between gap-3">
        {previous === undefined && next === undefined ? (
          <span />
        ) : (
          <nav
            aria-label="Previous and next"
            className="flex overflow-hidden rounded-full bg-(--button-helper)"
          >
            <Step to={previous} label="Previous" icon={SkipBack} />
            <Step to={next} label="Next" icon={SkipForward} />
          </nav>
        )}
        <ProblemsButton onOpen={onList} />
      </div>
    </StageArea>
  );
}

function Step({
  to,
  label,
  icon: Mark,
}: {
  to?: string | null;
  label: string;
  icon: Icon;
}) {
  const look =
    "grid h-11 w-13 place-items-center text-(--text) focus-visible:outline-2 focus-visible:-outline-offset-3 focus-visible:outline-(--accent)";
  return to ? (
    <Link
      to={to}
      replace
      state={{ fromClimb: true }}
      aria-label={label}
      className={cn(
        look,
        "hover:bg-[color-mix(in_srgb,var(--text)_8%,transparent)]",
      )}
    >
      <Mark size={18} weight="fill" aria-hidden="true" />
    </Link>
  ) : (
    <span
      role="link"
      aria-disabled="true"
      aria-label={label}
      className={cn(look, "opacity-35")}
    >
      <Mark size={18} weight="fill" aria-hidden="true" />
    </span>
  );
}

export const WATCH_TITLE =
  "text-[2rem] leading-tight font-bold tracking-[-0.025em] text-balance @max-[37.5rem]:text-[1.5625rem]";
export const WATCH_META = "text-sm font-semibold text-(--text-secondary)";
