import { CaretDownIcon as CaretDown } from "@phosphor-icons/react/CaretDown";
import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { ClockIcon as Clock } from "@phosphor-icons/react/Clock";
import { FlagCheckeredIcon as FlagCheckered } from "@phosphor-icons/react/FlagCheckered";
import { LockSimpleIcon as Lock } from "@phosphor-icons/react/LockSimple";
import { LockSimpleOpenIcon as LockOpen } from "@phosphor-icons/react/LockSimpleOpen";
import { PlayIcon as Play } from "@phosphor-icons/react/Play";
import { XIcon as X } from "@phosphor-icons/react/X";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { Link, type LinkProps } from "react-router";
import { showOriginalThumbnail } from "../../courses/courseMedia";
import {
  LESSON_CARD_ACTIVE_SURFACE,
  LESSON_CARD_HOVER_SURFACE,
  LESSON_CARD_REST_SURFACE,
} from "../../learning/lessonCardSurfaces";
import { cn } from "../../lib/utils";
import { Facts, Meter } from "../shared/bits";
import { challengeIcon, Glyph, HUE_CLASS } from "../shared/ChallengeIcon";
import {
  nowRow,
  placeOf,
  type ChallengeModel,
  type ListRow,
  type Stage,
  type StageSection,
} from "./challengeModel";

/** Where a row leads, and whether it takes the open one's place in history. */
export type RowLink = (row: ListRow) => Pick<LinkProps, "to" | "state">;

type PickHandler = (
  event: MouseEvent<HTMLAnchorElement>,
  link: ReturnType<RowLink>,
) => void;

/** Asks the list to open a section and bring it into view. */
export interface Reveal {
  sectionId: string;
  /** Changes with each request, so the same section can be asked for again. */
  nonce: number;
}

const FOCUS =
  "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--accent)";

/** Every problem of the three stages; the only way to find one. */
export function ProblemList({
  model,
  shown,
  onShow,
  activeId,
  rowLink,
  onPick,
  onClose,
  reveal,
  thumbnail,
  replace = false,
}: {
  model: ChallengeModel;
  /** The stage on show. */
  shown: number;
  onShow: (stage: number) => void;
  /** The row that is open in the middle or being solved. */
  activeId: string | null;
  rowLink: RowLink;
  /** A sheet closes before a row is followed. */
  onPick?: PickHandler;
  /** Set where the list is a sheet. */
  onClose?: () => void;
  reveal?: Reveal | null;
  /** The first course's picture. */
  thumbnail?: string | null;
  replace?: boolean;
}) {
  const { stages, current } = model;
  const [noPicture, setNoPicture] = useState<string>();
  const stage = stages[shown];
  const now = nowRow(model);
  const scroller = useRef<HTMLDivElement>(null);
  const activePlace = placeOf(model, activeId);
  const nowPlace = placeOf(model, now?.id ?? null);

  // What the learner opened or closed; until then the place that matters.
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const keyOf = (stageIndex: number, sectionId: string) =>
    `${stages[stageIndex]?.key}:${sectionId}`;
  const isOpen = (sectionId: string) =>
    toggled[keyOf(shown, sectionId)] ??
    ([activePlace, nowPlace].some(
      (place) => place?.stage === shown && place.sectionId === sectionId,
    ) ||
      // With nothing of the learner's in this stage yet, its first part.
      (!stage?.done &&
        nowPlace?.stage !== shown &&
        activePlace?.stage !== shown &&
        stage?.sections[0]?.id === sectionId));
  const setOpen = (stageIndex: number, sectionId: string, open: boolean) =>
    setToggled((old) => ({ ...old, [keyOf(stageIndex, sectionId)]: open }));

  /** After the section has opened. */
  const bring = (selector: string, block: "center" | "top", focus = false) =>
    requestAnimationFrame(() => {
      const box = scroller.current;
      const row = box?.querySelector<HTMLElement>(selector);
      if (!box || !row) return;
      const top =
        row.getBoundingClientRect().top - box.getBoundingClientRect().top;
      box.scrollTop +=
        block === "top"
          ? top
          : top - (box.clientHeight - row.clientHeight) / 2 + 20;
      if (focus) row.focus({ preventScroll: true });
    });

  // The open row, or the next problem, is in view from the start and when
  // another one opens or the stage changes.
  const landing = activePlace?.stage === shown ? activeId : null;
  const landingSection = activePlace?.sectionId;
  useEffect(() => {
    if (landing && landingSection) setOpen(shown, landingSection, true);
    if (scroller.current && !landing) scroller.current.scrollTop = 0;
    bring(landing ? "[aria-current=true]" : "[data-state=now]", "center");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- on a new row or stage only
  }, [landing, landingSection, shown]);

  useEffect(() => {
    if (!reveal) return;
    setOpen(shown, reveal.sectionId, true);
    bring(`[data-section="${CSS.escape(reveal.sectionId)}"]`, "top", true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- on a new request only
  }, [reveal]);

  if (!stage) return null;

  const jump = () => {
    if (!nowPlace) return;
    onShow(nowPlace.stage);
    setOpen(nowPlace.stage, nowPlace.sectionId, true);
    bring("[data-state=now]", "center", true);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[color-mix(in_srgb,var(--surface)_45%,var(--main-surface))] text-(--text)">
      <div className="grid gap-2.75 px-4 pt-4 pb-3">
        <div className="flex items-center gap-2">
          <StageSwitch
            stages={stages}
            shown={shown}
            onShow={onShow}
            current={current}
          />
          {onClose ? (
            <button
              type="button"
              aria-label="Close"
              onClick={onClose}
              className={cn(
                "grid size-11 shrink-0 cursor-pointer place-items-center rounded-lg border-0 bg-transparent text-(--text)",
                FOCUS,
              )}
            >
              <X size={18} aria-hidden="true" />
            </button>
          ) : null}
        </div>
        <div className="flex items-center gap-3">
          {stage.basics && thumbnail && noPicture !== thumbnail ? (
            <img
              src={thumbnail}
              alt=""
              className="h-10.5 w-18 shrink-0 rounded-lg object-cover"
              onError={(event) => {
                if (!showOriginalThumbnail(event.currentTarget))
                  setNoPicture(thumbnail);
              }}
            />
          ) : (
            <MiniClimb lit={shown === current} />
          )}
          <div className="min-w-0">
            <h2 className="text-[1.0625rem] font-semibold tracking-[-0.015em]">
              {stage.title}
            </h2>
            <Facts
              facts={stage.facts}
              className="text-[0.8125rem] text-(--soft)"
            />
          </div>
        </div>
        <p className="flex items-center gap-2.5 text-[0.8125rem] font-semibold text-(--soft)">
          <Meter
            share={stage.passed / stage.total}
            label={`${stage.passed} of ${stage.total} solved`}
            className="h-1 flex-1"
          />
          <span aria-hidden="true">
            {stage.passed} of {stage.total}
          </span>
        </p>
        {now ? (
          <button
            type="button"
            onClick={jump}
            className={cn(
              "flex min-h-9 w-full cursor-pointer items-center gap-2 rounded-[9px] border-0 bg-[color-mix(in_srgb,var(--text)_6%,transparent)] px-2.75 text-left text-[0.8125rem]! text-(--soft) hover:bg-[color-mix(in_srgb,var(--text)_10%,transparent)]",
              FOCUS,
            )}
          >
            <b className="shrink-0 whitespace-nowrap text-(--gold)">
              Up next{shown === current ? "" : ` in ${stages[current]!.tab}`}
            </b>
            <span className="truncate">{now.next}</span>
          </button>
        ) : null}
      </div>
      <div
        ref={scroller}
        className="min-h-0 flex-1 overflow-y-auto [mask-image:linear-gradient(#000_calc(100%-26px),transparent)] pb-5 [scrollbar-width:none]"
      >
        {stage.sections.length === 0 ? (
          <p className="px-4 py-6 text-sm text-(--soft)">
            Nothing is open here right now.
          </p>
        ) : null}
        {stage.sections.map((section) => (
          <Section
            key={section.id}
            section={section}
            open={isOpen(section.id)}
            onToggle={() => setOpen(shown, section.id, !isOpen(section.id))}
            activeId={activeId}
            rowLink={rowLink}
            onPick={onPick}
            replace={replace}
          />
        ))}
      </div>
    </div>
  );
}

function StageSwitch({
  stages,
  shown,
  onShow,
  current,
}: {
  stages: Stage[];
  shown: number;
  onShow: (stage: number) => void;
  current: number;
}) {
  if (stages.length < 2) return <span className="flex-1" />;
  return (
    <div
      role="group"
      aria-label="Stages"
      className="flex min-w-0 flex-1 gap-0.75 rounded-[11px] bg-[color-mix(in_srgb,var(--text)_6%,transparent)] p-0.75"
    >
      {stages.map((stage, index) => (
        <button
          key={stage.key}
          type="button"
          aria-pressed={shown === index}
          onClick={() => onShow(index)}
          className={cn(
            "flex min-h-9.5 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-[9px] border-0 bg-transparent px-1 text-[0.8125rem]! font-semibold! whitespace-nowrap text-(--soft) hover:text-(--text) @max-[37.5rem]:min-h-11",
            FOCUS,
            shown === index && `${LESSON_CARD_ACTIVE_SURFACE} text-(--text)`,
          )}
        >
          {stage.done ? (
            <CheckCircle
              size={15}
              weight="fill"
              className="text-(--pass)"
              aria-label="Done:"
            />
          ) : stage.ready ? (
            <LockOpen
              size={15}
              weight="fill"
              className="text-(--gold)"
              aria-label="Ready to start:"
            />
          ) : stage.closed && index !== current ? (
            <Lock size={15} weight="fill" aria-label="Locked:" />
          ) : null}
          {stage.tab}
        </button>
      ))}
    </div>
  );
}

/** The Climb, very small. */
function MiniClimb({ lit }: { lit: boolean }) {
  const step = "w-3.75 rounded-t-[3px]";
  const rest = "bg-[color-mix(in_srgb,var(--muted)_45%,#1b222d)]";
  return (
    <span
      aria-hidden="true"
      className="flex h-10.5 w-18 shrink-0 items-end justify-center gap-0.75 overflow-hidden rounded-lg bg-[#1b222d]"
    >
      <i
        className={cn(
          step,
          "h-3.75",
          lit ? "bg-[linear-gradient(#d6fff0_0_3px,#2fae86_3px)]" : rest,
        )}
      />
      <i
        className={cn(
          step,
          "h-5.75",
          lit ? "bg-[linear-gradient(#fbe7a6_0_3px,#c8983a_3px)]" : rest,
        )}
      />
      <i className={cn(step, "h-7.75", rest)} />
    </span>
  );
}

function Section({
  section,
  open,
  onToggle,
  activeId,
  rowLink,
  onPick,
  replace,
}: {
  section: StageSection;
  open: boolean;
  onToggle: () => void;
  activeId: string | null;
  rowLink: RowLink;
  onPick?: PickHandler;
  replace: boolean;
}) {
  return (
    <section>
      <h3 className="contents">
        <button
          type="button"
          data-section={section.id}
          aria-expanded={open}
          onClick={onToggle}
          className={cn(
            "grid min-h-17.5 w-full cursor-pointer grid-cols-[24px_minmax(0,1fr)_auto_28px] items-center gap-3 border-0 border-t border-solid border-[color-mix(in_srgb,var(--text)_9%,transparent)] bg-transparent py-2.5 pr-3.5 pl-4 text-left hover:bg-[color-mix(in_srgb,var(--text)_5%,transparent)]",
            FOCUS,
            open &&
              "sticky top-0 z-2 rounded-t-[14px] bg-(--surface)! shadow-[inset_0_1px_0_color-mix(in_srgb,var(--text)_14%,transparent),0_1px_0_color-mix(in_srgb,var(--text)_14%,transparent)]",
          )}
        >
          <Glyph
            icon={section.finish ? FlagCheckered : challengeIcon(section.icon)}
            size={23}
            className={
              section.state === "locked"
                ? "text-(--muted)"
                : HUE_CLASS[section.hue]
            }
          />
          <span className="min-w-0">
            <b className="block text-base font-semibold">{section.name}</b>
            <Facts
              facts={section.facts}
              className="text-[0.8125rem] font-normal text-(--soft)"
            />
          </span>
          {section.state === "done" ? (
            <CheckCircle
              size={21}
              weight="fill"
              className="text-(--pass)"
              aria-label="Done"
            />
          ) : (
            <span className="text-[0.8125rem] font-semibold text-(--text-secondary) tabular-nums">
              {section.passed}/{section.total}
            </span>
          )}
          <span
            aria-hidden="true"
            className="grid size-7 place-items-center rounded-full bg-[color-mix(in_srgb,var(--text)_7%,transparent)]"
          >
            <CaretDown size={13} className={open ? "rotate-180" : undefined} />
          </span>
        </button>
      </h3>
      {open ? (
        <div className="grid gap-1.5 px-2.5 pt-0.5 pb-3">
          {section.groups.map((group, index) => (
            <div key={group.heading ?? index} className="grid gap-1.5">
              {group.heading ? (
                <h4 className="px-1.5 pt-2.5 text-[0.8125rem] font-semibold text-(--soft)">
                  {group.heading}
                </h4>
              ) : null}
              <ul className="m-0 grid list-none gap-1.5 p-0">
                {group.rows.map((row) => (
                  <Row
                    key={row.id}
                    row={row}
                    active={row.id === activeId}
                    link={rowLink(row)}
                    onPick={onPick}
                    replace={replace}
                  />
                ))}
              </ul>
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}

function Row({
  row,
  active,
  link,
  onPick,
  replace,
}: {
  row: ListRow;
  active: boolean;
  link: Pick<LinkProps, "to" | "state">;
  onPick?: PickHandler;
  replace: boolean;
}) {
  const { state } = row;
  return (
    <li className={row.sub ? "pl-5" : undefined}>
      <Link
        {...link}
        replace={replace}
        onClick={onPick && ((event) => onPick(event, link))}
        aria-current={active || undefined}
        data-state={state}
        className={cn(
          "relative block rounded-[10px] px-3 pt-2.75 pb-2.5 text-(--text) no-underline",
          FOCUS,
          active
            ? LESSON_CARD_ACTIVE_SURFACE
            : `${LESSON_CARD_REST_SURFACE} ${LESSON_CARD_HOVER_SURFACE}`,
        )}
      >
        <span
          className={cn(
            "block pr-1 text-sm/5",
            active ? "font-semibold" : "font-medium",
            state === "done" && !active && "text-(--text-secondary)",
          )}
        >
          {row.title}
        </span>
        <span className="mt-1 flex min-h-7 items-center gap-1.5 text-[0.8125rem] font-medium text-(--soft)">
          {state === "done" ? (
            <CheckCircle
              size={17}
              weight="fill"
              className="shrink-0 text-(--pass)"
              aria-label="Solved"
            />
          ) : state === "now" ? (
            <Play
              size={15}
              weight="fill"
              className="shrink-0 text-(--gold)"
              aria-hidden="true"
            />
          ) : state === "checking" ? (
            <Clock size={16} className="shrink-0" aria-hidden="true" />
          ) : null}
          <Facts
            facts={[
              state === "now"
                ? "Up next"
                : state === "checking"
                  ? "Being checked"
                  : null,
              ...row.facts,
            ]}
          />
        </span>
        {state === "locked" ? (
          <span className="absolute right-2.25 bottom-2.25 grid size-8 place-items-center rounded-lg bg-[color-mix(in_srgb,var(--text)_9%,transparent)] text-(--soft)">
            <Lock size={16} weight="fill" aria-label="Locked" />
          </span>
        ) : null}
      </Link>
    </li>
  );
}
