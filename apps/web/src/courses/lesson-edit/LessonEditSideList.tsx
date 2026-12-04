import { useId, useRef, useState, type KeyboardEvent } from "react";
import { AnimatePresence, motion } from "motion/react";
import { CaretDownIcon as CaretDown } from "@phosphor-icons/react/CaretDown";
import { ListIcon as ListGlyph } from "@phosphor-icons/react/List";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../../components/ui/popover";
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

/** The unsaved dot: appears and goes with a short fade. */
export function UnsavedDot({ show }: { show: boolean }) {
  return (
    <AnimatePresence initial={false}>
      {show ? (
        <motion.span
          key="unsaved"
          className="h-2 w-2 shrink-0 rounded-full bg-(--accent)"
          title="Not saved"
          initial={{ opacity: 0, scale: 0.5 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.5 }}
          transition={{ duration: 0.15 }}
        >
          <span className="sr-only">, not saved</span>
        </motion.span>
      ) : null}
    </AnimatePresence>
  );
}

/**
 * The parts, in their two groups. Drawn by the side list and the menu.
 * One stop in the Tab order; the arrow keys, Home and End move along it,
 * Enter opens the part.
 */
function PartList({ parts, active, onSelect }: PartListProps) {
  const indicatorId = useId();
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
    <div className="flex flex-col gap-4" onKeyDown={moveFocus}>
      {groups.map(({ group, items }) => (
        <div key={group} className="flex flex-col gap-0.5">
          <p className="m-0 px-3 pb-1 text-xs font-medium text-(--muted)">
            {LESSON_EDIT_GROUP_LABELS[group]}
          </p>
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
                onFocus={() => setFocused(part.id)}
                onClick={() => onSelect(part.id)}
                className={`relative flex h-9 w-full cursor-pointer items-center gap-2 rounded-lg px-3 text-left text-sm transition-colors motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--accent) ${
                  selected
                    ? "font-semibold text-(--text)"
                    : "font-medium text-(--text-secondary) hover:bg-(--hover) hover:text-(--text)"
                }`}
              >
                {selected ? (
                  <motion.span
                    layoutId={indicatorId}
                    aria-hidden="true"
                    className="absolute inset-0 rounded-lg bg-[color-mix(in_srgb,var(--accent)_14%,transparent)]"
                    transition={{
                      type: "spring",
                      bounce: 0,
                      visualDuration: 0.25,
                    }}
                  />
                ) : null}
                <span className="relative min-w-0 flex-1 truncate">
                  {part.label}
                </span>
                <span className="relative flex shrink-0 items-center gap-2">
                  <UnsavedDot show={Boolean(part.unsaved)} />
                  {part.badge ? (
                    <span className="text-xs font-normal text-(--muted)">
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
 * 1024 px, and a menu button in the top bar below that.
 */
export function LessonEditSideList(props: PartListProps) {
  return (
    <nav
      aria-label="Lesson parts"
      className="hidden w-56 shrink-0 overflow-y-auto border-r border-(--border) bg-(--surface) px-2 py-4 lg:block"
    >
      <PartList {...props} />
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
