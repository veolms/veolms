import { CaretDownIcon as CaretDown } from "@phosphor-icons/react/CaretDown";
import { DotsThreeIcon as DotsThree } from "@phosphor-icons/react/DotsThree";
import { ListBulletsIcon as ListBullets } from "@phosphor-icons/react/ListBullets";
import {
  useEffect,
  type CSSProperties,
  type ReactNode,
  type Ref,
  type RefObject,
} from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { CODE_TONES, FOCUS_RING } from "../../coding-practice/shared/ui";
import {
  announcePageBar,
  PAGE_BAR_PROPS,
} from "../../learning/player/mobileNavigationFollow";
import { cn } from "../../lib/utils";
import { Segments } from "../shared/bits";
import "../shared/challenge.css";
import type { SolvePlan } from "./useSolvePlan";

export const ICON_BUTTON = `grid size-11 shrink-0 cursor-pointer place-items-center rounded-[10px] border-0 bg-transparent text-(--text) hover:bg-[color-mix(in_srgb,var(--text)_8%,transparent)] ${FOCUS_RING}`;

/** Leaves out on a phone, where one part of the screen shows at a time. */
export const NOT_ON_PHONE = "@max-[47.5rem]:hidden";

const CARD =
  "flex min-h-0 min-w-0 flex-col overflow-hidden rounded-[18px] bg-(--main-surface) shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--text)_9%,transparent)] @max-[47.5rem]:h-full @max-[47.5rem]:rounded-none @max-[47.5rem]:border-t @max-[47.5rem]:border-[color-mix(in_srgb,var(--text)_10%,transparent)] @max-[47.5rem]:shadow-none";

/**
 * The solving screen's frame: a slim row on top, the problem's card and the
 * code's card side by side, and on a phone one of them over a dock.
 */
export function SolveFrame<View extends string>({
  label,
  panelRef,
  gridRef,
  gridStyle,
  height,
  typing = false,
  plan,
  onBack,
  timer,
  menu,
  headExtra,
  onList,
  notice,
  left,
  right,
  divider,
  only = null,
  view,
  views,
  onView,
  runs,
  children,
}: {
  label: string;
  panelRef: RefObject<HTMLElement | null>;
  gridRef?: Ref<HTMLDivElement>;
  gridStyle?: CSSProperties;
  height?: number;
  /** A phone's keyboard is up: only the code and what goes with it. */
  typing?: boolean;
  plan: SolvePlan | null;
  onBack: () => void;
  timer?: ReactNode;
  menu?: ReactNode;
  headExtra?: ReactNode;
  onList?: () => void;
  notice?: ReactNode;
  left: ReactNode;
  right: ReactNode;
  /** Between the cards; without it they keep their sizes. */
  divider?: ReactNode;
  /** One card has the whole screen. */
  only?: "left" | "right" | null;
  view: View;
  /** The phone's parts; the first is the left card. */
  views: { id: View; label: string }[];
  onView: (view: View) => void;
  /** Run and Submit, for the phone's dock. */
  runs?: ReactNode;
  children?: ReactNode;
}) {
  const showsLeft = view === views[0]?.id;
  // The small video moves off Run and Submit, and back down without them.
  useEffect(() => {
    announcePageBar();
    return announcePageBar;
  }, [typing]);
  return (
    <section
      ref={panelRef}
      aria-label={label}
      className={cn(
        "challenge @container relative flex w-full min-w-0 flex-col bg-(--canvas) text-(--text)",
        CODE_TONES,
        !typing && "h-full",
      )}
      style={typing && height ? { height } : undefined}
    >
      {typing ? null : (
        <header className="relative z-20 flex h-15 shrink-0 items-center gap-2 px-3 @max-[47.5rem]:h-13.5 @max-[47.5rem]:gap-0.5 @max-[47.5rem]:px-1.5">
          <button
            type="button"
            aria-label="Leave this problem"
            onClick={onBack}
            className={ICON_BUTTON}
          >
            <CaretDown size={20} weight="bold" aria-hidden="true" />
          </button>
          <div className="flex min-w-0 flex-1 items-center gap-3 text-[0.9375rem] font-semibold whitespace-nowrap text-(--text-secondary) @max-[47.5rem]:text-sm">
            {plan ? (
              <>
                <span className={NOT_ON_PHONE}>
                  <Segments states={plan.states} />
                </span>
                <span className="truncate">
                  {plan.label.place}{" "}
                  {plan.label.noun ? (
                    <span className={NOT_ON_PHONE}>{plan.label.noun} </span>
                  ) : null}
                  {plan.label.count}
                </span>
              </>
            ) : null}
          </div>
          {headExtra}
          {timer}
          {menu ? (
            <DropdownMenu>
              <DropdownMenuTrigger
                aria-label="More"
                title="More"
                className={cn(
                  ICON_BUTTON,
                  "data-popup-open:bg-[color-mix(in_srgb,var(--text)_8%,transparent)]",
                )}
              >
                <DotsThree size={24} weight="bold" aria-hidden="true" />
              </DropdownMenuTrigger>
              {/* In the page: the menu's own layer lies under this one. */}
              <DropdownMenuContent
                aria-label="More"
                className="min-w-58 [&_[role=menuitem]]:min-h-11"
                portalContainer={panelRef}
              >
                {menu}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
          {onList ? (
            <button
              type="button"
              onClick={onList}
              className={cn(
                "flex min-h-11 cursor-pointer items-center gap-2.25 rounded-[10px] border-0 bg-(--surface) px-4 text-sm! font-semibold! text-(--text) hover:bg-(--selected) @max-[47.5rem]:w-11 @max-[47.5rem]:justify-center @max-[47.5rem]:bg-transparent @max-[47.5rem]:p-0",
                FOCUS_RING,
              )}
            >
              <ListBullets
                aria-hidden="true"
                className="size-4.75 @max-[47.5rem]:size-5.5"
              />
              <span className="@max-[47.5rem]:sr-only">Problems</span>
            </button>
          ) : null}
        </header>
      )}
      {notice}
      <main
        ref={gridRef}
        style={{ "--problem-w": "42%", ...gridStyle } as CSSProperties}
        className={cn(
          "grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)] px-3 pb-3 @max-[47.5rem]:p-0",
          only
            ? ""
            : "@min-[47.5rem]:grid-cols-[minmax(0,var(--problem-w))_12px_minmax(0,1fr)]",
        )}
      >
        <div
          className={cn(
            CARD,
            only === "right" && "@min-[47.5rem]:hidden",
            (!showsLeft || typing) && "@max-[47.5rem]:hidden",
          )}
        >
          {left}
        </div>
        {only ? null : (
          <div className={cn("grid", NOT_ON_PHONE)}>{divider}</div>
        )}
        <div
          className={cn(
            CARD,
            only === "left" && "@min-[47.5rem]:hidden",
            showsLeft && !typing && "@max-[47.5rem]:hidden",
          )}
        >
          {right}
        </div>
      </main>
      {typing ? null : (
        <nav
          {...PAGE_BAR_PROPS}
          aria-label="Parts of this screen"
          className="flex shrink-0 items-center gap-1 border-t border-[color-mix(in_srgb,var(--text)_12%,transparent)] bg-(--main-surface) px-2.5 py-2 @min-[47.5rem]:hidden"
        >
          {views.map((one) => (
            <button
              key={one.id}
              type="button"
              aria-current={view === one.id ? "true" : undefined}
              onClick={() => onView(one.id)}
              className={cn(
                "min-h-11 cursor-pointer rounded-[9px] border-0 px-2.25 text-sm! font-semibold!",
                FOCUS_RING,
                view === one.id
                  ? "bg-(--selected) text-(--text)"
                  : "bg-transparent text-(--soft)",
              )}
            >
              {one.label}
            </button>
          ))}
          <div className="ml-auto flex items-center gap-1.5">{runs}</div>
        </nav>
      )}
      {children}
    </section>
  );
}
