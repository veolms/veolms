import { useId, useRef, useState, type KeyboardEvent } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { CaretDownIcon as CaretDown } from "@phosphor-icons/react/CaretDown";
import { ListIcon as ListGlyph } from "@phosphor-icons/react/List";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../../components/ui/popover";
import { PartTile } from "../../components/lesson-editor/PartTile";
import { LESSON_EDITOR_HAIRLINE } from "../../components/lesson-editor/partIdentity";
import type { RailState } from "../../components/lesson-editor/useStoredLayoutState";
import { SidebarToggleIcon } from "../../shell/SidebarToggleIcon";
import {
  LESSON_EDIT_GROUP_LABELS,
  type LessonEditPart,
  type LessonEditPartInfo,
} from "./lessonEditParts";

export interface LessonEditSideListItem extends LessonEditPartInfo {
  /** A count or ✓ when the part holds something. */
  badge?: string;
  /** The part holds changes that are not saved. */
  unsaved?: boolean;
}

interface PartListProps {
  parts: readonly LessonEditSideListItem[];
  active: LessonEditPart;
  onSelect: (part: LessonEditPart) => void;
}

/**
 * The unsaved dot (amber): appears and goes with a short fade, or at once
 * when the system asks for less motion.
 */
export function UnsavedDot({
  show,
  className = "",
}: {
  show: boolean;
  className?: string;
}) {
  const reduced = useReducedMotion();
  const hidden = reduced
    ? { opacity: 1, scale: 1 }
    : { opacity: 0, scale: 0.5 };
  return (
    <AnimatePresence initial={false}>
      {show ? (
        <motion.span
          key="unsaved"
          className={`h-1.75 w-1.75 shrink-0 rounded-full bg-(--status-changes) ${className}`}
          title="Not saved"
          initial={hidden}
          animate={{ opacity: 1, scale: 1 }}
          exit={hidden}
          transition={{ duration: reduced ? 0 : 0.15 }}
        >
          <span className="sr-only">, not saved</span>
        </motion.span>
      ) : null}
    </AnimatePresence>
  );
}

/**
 * The parts, in their two groups. Drawn by the rail and the menu.
 * One stop in the Tab order; the arrow keys, Home and End move along it,
 * Enter opens the part. On icons only, the names and counts stay for
 * screen readers (each part's name still starts with its label) and show
 * as a tooltip.
 */
function PartList({
  parts,
  active,
  onSelect,
  mode = "open",
}: PartListProps & { mode?: RailState }) {
  const indicatorId = useId();
  const iconsOnly = mode === "icons";
  const groups = (["lesson", "learn"] as const)
    .map((group) => ({
      group,
      items: parts.filter((part) => part.group === group),
    }))
    .filter(({ items }) => items.length > 0);
  const order = groups.flatMap(({ items }) => items.map((part) => part.id));
  const buttons = useRef(new Map<LessonEditPart, HTMLButtonElement>());
  const [focused, setFocused] = useState<LessonEditPart | null>(null);
  const tabStop = focused && order.includes(focused) ? focused : active;

  const moveFocus = (event: KeyboardEvent<HTMLDivElement>) => {
    const at = order.indexOf(tabStop);
    let next: number;
    if (event.key === "ArrowDown") next = Math.min(order.length - 1, at + 1);
    else if (event.key === "ArrowUp") next = Math.max(0, at - 1);
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = order.length - 1;
    else return;
    event.preventDefault();
    const part = order[next];
    if (!part) return;
    setFocused(part);
    buttons.current.get(part)?.focus();
  };

  return (
    <div className="flex flex-col" onKeyDown={moveFocus}>
      {groups.map(({ group, items }) => (
        <div key={group} className="flex flex-col gap-0.5">
          {group === "learn" ? (
            iconsOnly ? (
              <div className="h-3.5" aria-hidden="true" />
            ) : (
              <p className="m-0 h-8.5 truncate px-2 pt-3 pb-1 text-[0.78rem] font-semibold whitespace-nowrap text-(--muted)">
                {LESSON_EDIT_GROUP_LABELS[group]}
              </p>
            )
          ) : null}
          {items.map((part) => {
            const selected = part.id === active;
            return (
              <button
                key={part.id}
                ref={(element) => {
                  if (element) buttons.current.set(part.id, element);
                  else buttons.current.delete(part.id);
                }}
                type="button"
                tabIndex={part.id === tabStop ? 0 : -1}
                aria-current={selected ? "page" : undefined}
                title={iconsOnly ? part.label : undefined}
                onFocus={() => setFocused(part.id)}
                onClick={() => onSelect(part.id)}
                className={`relative flex h-10 w-full cursor-pointer items-center gap-2.5 rounded-xl px-2 text-left text-sm font-semibold whitespace-nowrap transition-colors motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--accent) ${
                  selected
                    ? "text-(--text)"
                    : "text-(--text-secondary) hover:bg-(--track) hover:text-(--text)"
                }`}
              >
                {selected ? (
                  <motion.span
                    layoutId={indicatorId}
                    aria-hidden="true"
                    className="absolute inset-0 rounded-xl bg-(--selected)"
                    transition={{
                      type: "spring",
                      bounce: 0,
                      visualDuration: 0.25,
                    }}
                  />
                ) : null}
                <span className="relative flex">
                  <PartTile part={part.id} size="sm" />
                </span>
                <span
                  className={
                    iconsOnly ? "sr-only" : "relative min-w-0 flex-1 truncate"
                  }
                >
                  {part.label}
                </span>
                <span
                  className={
                    iconsOnly
                      ? "absolute top-2 left-7.5 flex"
                      : "relative flex shrink-0 items-center gap-2"
                  }
                >
                  <UnsavedDot
                    show={Boolean(part.unsaved)}
                    className={
                      iconsOnly
                        ? selected
                          ? "shadow-[0_0_0_2px_var(--selected)]"
                          : "shadow-[0_0_0_2px_var(--header)]"
                        : ""
                    }
                  />
                  {part.badge ? (
                    <span
                      className={
                        iconsOnly
                          ? "sr-only"
                          : "text-[0.78rem] font-medium text-(--muted)"
                      }
                    >
                      {part.badge}
                    </span>
                  ) : null}
                </span>
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}

/**
 * The page's list of parts, like an editor's file list: on the left from
 * 1024 px (232 px, or 64 px on icons only, remembered), and a menu button
 * in the top bar below that.
 */
export function LessonEditSideList({
  mode,
  onModeChange,
  ...props
}: PartListProps & {
  mode: RailState;
  onModeChange: (next: RailState) => void;
}) {
  const open = mode === "open";
  const navId = useId();
  const toggleLabel = open
    ? "Shrink lesson parts to icons"
    : "Show lesson part names";
  return (
    <nav
      id={navId}
      aria-label="Lesson parts"
      className={`lesson-editor-chrome hidden min-w-0 flex-col gap-0.5 overflow-x-hidden overflow-y-auto border-r bg-(--header) p-2.5 lg:flex ${LESSON_EDITOR_HAIRLINE}`}
    >
      <div className="mb-1.5 flex h-9 shrink-0 items-center gap-2">
        <button
          type="button"
          aria-label={toggleLabel}
          title={toggleLabel}
          aria-expanded={open}
          aria-controls={navId}
          onClick={() => onModeChange(open ? "icons" : "open")}
          className="inline-grid h-9 w-9 shrink-0 cursor-pointer place-items-center rounded-lg hover:[--sidebar-toggle-surface:var(--sidebar-toggle-surface-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)"
        >
          <SidebarToggleIcon
            direction={open ? "left" : "right"}
            className="block h-5 w-5"
          />
        </button>
        {open ? (
          <span className="truncate text-[0.8125rem] font-semibold whitespace-nowrap text-(--muted)">
            Lesson parts
          </span>
        ) : null}
      </div>
      <PartList {...props} mode={mode} />
    </nav>
  );
}

/** Below 1024 px: the same list behind a button. */
export function LessonEditPartMenu(props: PartListProps) {
  const [open, setOpen] = useState(false);
  const current = props.parts.find((part) => part.id === props.active);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        title="Lesson parts"
        className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-(--surface-strong) px-3 text-sm font-semibold text-(--text) transition-colors motion-reduce:transition-none hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) lg:hidden"
      >
        <ListGlyph size={16} weight="bold" aria-hidden="true" />
        {current?.label ?? "Parts"}
        <CaretDown size={12} weight="bold" aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-60 p-2">
        <nav aria-label="Lesson parts">
          <PartList
            {...props}
            onSelect={(part) => {
              setOpen(false);
              props.onSelect(part);
            }}
          />
        </nav>
      </PopoverContent>
    </Popover>
  );
}
