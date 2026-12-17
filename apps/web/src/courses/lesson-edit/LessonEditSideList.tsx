import {
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { CaretDownIcon as CaretDown } from "@phosphor-icons/react/CaretDown";
import type { Icon } from "@phosphor-icons/react";
import { LockIcon } from "@phosphor-icons/react/Lock";
import { Drawer, DrawerContent } from "../../components/ui/drawer";
import { useSidePanelVariant } from "../../components/useSidePanelVariant";
import { STATUS_DOTS } from "../../components/lesson-editor/chips";
import { IconTile } from "../../components/lesson-editor/IconTile";
import {
  LESSON_EDITOR_HAIRLINE,
  partTile,
  type TileColour,
} from "../../components/lesson-editor/partIdentity";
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

/** One row of a part rail: any kind of part, lesson or course. */
export interface RailItem<Id extends string> {
  id: Id;
  /** The row's name; in tablist mode the accessible name is exactly this. */
  label: string;
  tile: { colour: TileColour; icon: Icon };
  /** A short plain fact beside the name ("3 sections"). */
  fact?: string;
  /** The fact is a warning. */
  warn?: boolean;
  /** On hover, what the fact means (the row's own title otherwise). */
  hint?: string;
  /**
   * Opt-in, stacked rows only: the fact may wrap to a second line, so a
   * longer one (a lock reason) shows in full. Off, it truncates.
   */
  factTwoLines?: boolean;
  /** Why the part cannot be opened yet; the row is disabled with a lock. */
  locked?: string;
  /** The part holds changes that are not saved. */
  unsaved?: boolean;
  /** A count or ✓ when the part holds something. */
  badge?: string;
  /** Rows of one group sit together; a new group starts where this changes. */
  group?: string;
  /** A heading above the group; read from the group's first row. */
  groupLabel?: string;
}

interface RailListProps<Id extends string> {
  items: readonly RailItem<Id>[];
  active: Id;
  onSelect: (id: Id) => void;
  /** Navigation: rows are buttons. Tablist: rows are tabs. */
  role?: "navigation" | "tablist";
  label: string;
  /**
   * Inline: the fact sits after the name on one line (lesson parts).
   * Stacked: the fact is a second line under the name (course parts).
   */
  layout?: "inline" | "stacked";
  /** As a tablist: the `id` of the one tabpanel every tab controls. */
  panelId?: string;
}

/** The `id` of a part's tab in the rail, for its tabpanel's name. */
export function railTabId(panelId: string, id: string) {
  return `${panelId}-tab-${id}`;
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
 * The parts, in their groups. Drawn by the rail and the menu.
 * One stop in the Tab order; the arrow keys, Home and End move along it,
 * Enter opens the part. On icons only, the names and counts stay for
 * screen readers (each part's name still starts with its label) and show
 * as a tooltip. As a tablist each row is a tab named by its label alone;
 * its fact, lock reason and unsaved mark are read as its description.
 */
function PartList<Id extends string>({
  items,
  active,
  onSelect,
  mode = "open",
  role = "navigation",
  label,
  layout = "inline",
  panelId,
  tabIds = false,
}: RailListProps<Id> & {
  mode?: RailState;
  /** The tabs take `railTabId(panelId, id)` (one copy of the list only). */
  tabIds?: boolean;
}) {
  const indicatorId = useId();
  const reduced = useReducedMotion();
  const idBase = useId();
  const iconsOnly = mode === "icons";
  const tabs = role === "tablist";
  const stacked = layout === "stacked";
  const groups: { key: string; label?: string; items: RailItem<Id>[] }[] = [];
  for (const item of items) {
    const key = item.group ?? "";
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.items.push(item);
    else groups.push({ key, label: item.groupLabel, items: [item] });
  }
  const order = items.map((item) => item.id);
  const buttons = useRef(new Map<Id, HTMLButtonElement>());
  const [focused, setFocused] = useState<Id | null>(null);
  const tabStop = focused && order.includes(focused) ? focused : active;

  const moveFocus = (event: KeyboardEvent<HTMLDivElement>) => {
    const at = order.indexOf(tabStop);
    const last = order.length - 1;
    let next: number;
    // As tabs the arrows go round (Up on the first row reaches the last);
    // the lesson list stops at its ends.
    if (event.key === "ArrowDown")
      next = tabs && at === last ? 0 : Math.min(last, at + 1);
    else if (event.key === "ArrowUp")
      next = tabs && at === 0 ? last : Math.max(0, at - 1);
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = last;
    else return;
    event.preventDefault();
    const id = order[next];
    if (!id) return;
    setFocused(id);
    buttons.current.get(id)?.focus();
  };

  return (
    <div
      className="flex flex-col"
      onKeyDown={moveFocus}
      onBlur={(event) => {
        // As tabs, coming back into the list lands on the chosen part,
        // not on the row the arrows last reached.
        if (tabs && !event.currentTarget.contains(event.relatedTarget))
          setFocused(null);
      }}
      role={tabs ? "tablist" : undefined}
      aria-label={tabs ? label : undefined}
      aria-orientation={tabs ? "vertical" : undefined}
    >
      {groups.map(({ key, label: groupLabel, items: rows }) => (
        <div key={key} className="flex flex-col gap-0.5">
          {groupLabel ? (
            iconsOnly ? (
              <div className="h-3.5" aria-hidden="true" />
            ) : (
              <p className="m-0 h-8.5 truncate px-2 pt-3 pb-1 text-[calc(0.78rem*var(--le-scale,1))] font-semibold whitespace-nowrap text-(--muted)">
                {groupLabel}
              </p>
            )
          ) : null}
          {rows.map((item) => {
            const selected = item.id === active;
            const rowId = `${idBase}-${item.id}`;
            const labelId = `${rowId}-label`;
            const factId = `${rowId}-fact`;
            const lockedId = `${rowId}-locked`;
            const metaId = `${rowId}-meta`;
            // A locked row whose fact is its reason reads it once.
            const lockedSaid =
              Boolean(item.locked) && item.locked !== item.fact;
            const describedBy = [
              item.fact ? factId : null,
              lockedSaid ? lockedId : null,
              item.unsaved || item.badge ? metaId : null,
            ]
              .filter(Boolean)
              .join(" ");
            return (
              <button
                key={item.id}
                ref={(element) => {
                  if (element) buttons.current.set(item.id, element);
                  else buttons.current.delete(item.id);
                }}
                type="button"
                id={
                  tabs && panelId && tabIds
                    ? railTabId(panelId, item.id)
                    : undefined
                }
                role={tabs ? "tab" : undefined}
                aria-selected={tabs ? selected : undefined}
                aria-controls={tabs && panelId ? panelId : undefined}
                aria-labelledby={tabs ? labelId : undefined}
                aria-describedby={tabs && describedBy ? describedBy : undefined}
                aria-disabled={tabs && item.locked ? true : undefined}
                tabIndex={item.id === tabStop ? 0 : -1}
                aria-current={!tabs && selected ? "page" : undefined}
                title={iconsOnly ? item.label : (item.locked ?? item.hint)}
                onFocus={() => setFocused(item.id)}
                onClick={() => {
                  if (tabs && item.locked) return;
                  onSelect(item.id);
                }}
                className={`relative flex w-full items-center gap-2.5 rounded-xl px-2 text-left text-sm font-semibold whitespace-nowrap transition-colors duration-100 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--accent) ${
                  stacked ? "min-h-12 py-1.5 max-sm:min-h-13" : "h-10"
                } ${
                  tabs && item.locked ? "cursor-not-allowed" : "cursor-pointer"
                } ${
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
                    // Quick enough that a new part feels instant (100 ms,
                    // a transform); with less motion it does not move.
                    transition={{
                      duration: reduced ? 0 : 0.1,
                      ease: "easeOut",
                    }}
                  />
                ) : null}
                <span className="relative flex">
                  <IconTile
                    colour={item.tile.colour}
                    icon={item.tile.icon}
                    size="sm"
                  />
                </span>
                {stacked ? (
                  <span
                    className={
                      iconsOnly
                        ? "sr-only"
                        : "relative flex min-w-0 flex-1 flex-col leading-tight"
                    }
                  >
                    <span id={labelId} className="truncate">
                      {item.label}
                    </span>
                    {item.fact ? (
                      <span
                        id={factId}
                        className="flex items-start gap-1.5 text-[calc(0.75rem*var(--le-scale,1))] font-medium text-(--muted)"
                      >
                        {item.warn ? <WarnDot className="mt-1" /> : null}
                        <span
                          className={
                            item.factTwoLines
                              ? "line-clamp-2 min-w-0 whitespace-normal"
                              : "min-w-0 truncate"
                          }
                        >
                          {item.fact}
                        </span>
                      </span>
                    ) : null}
                  </span>
                ) : (
                  <>
                    <span
                      id={labelId}
                      className={
                        iconsOnly
                          ? "sr-only"
                          : "relative min-w-0 flex-1 truncate"
                      }
                    >
                      {item.label}
                    </span>
                    {item.fact ? (
                      <span
                        id={factId}
                        className={
                          iconsOnly
                            ? "sr-only"
                            : "relative inline-flex shrink-0 items-center gap-1.5 text-[calc(0.78rem*var(--le-scale,1))] font-medium text-(--muted)"
                        }
                      >
                        {item.warn ? <WarnDot /> : null}
                        {item.fact}
                      </span>
                    ) : null}
                  </>
                )}
                {item.warn && !item.locked && iconsOnly ? (
                  <WarnDot className="absolute bottom-1 left-7.5" />
                ) : null}
                {item.locked ? (
                  <>
                    <LockIcon
                      size={14}
                      weight="bold"
                      aria-hidden="true"
                      className={
                        // On icons the lock sits at the tile's foot, so the
                        // unsaved dot at its top corner stays clear of it.
                        iconsOnly
                          ? "absolute bottom-1 left-7.5"
                          : "relative shrink-0 text-(--muted)"
                      }
                    />
                    {lockedSaid ? (
                      <span id={lockedId} className="sr-only">
                        {item.locked}
                      </span>
                    ) : null}
                  </>
                ) : null}
                <span
                  id={metaId}
                  className={
                    iconsOnly
                      ? "absolute top-2 left-7.5 flex"
                      : "relative flex shrink-0 items-center gap-2"
                  }
                >
                  <UnsavedDot
                    show={Boolean(item.unsaved)}
                    className={
                      iconsOnly
                        ? selected
                          ? "shadow-[0_0_0_2px_var(--selected)]"
                          : "shadow-[0_0_0_2px_var(--header)]"
                        : ""
                    }
                  />
                  {item.badge ? (
                    <span
                      className={
                        iconsOnly
                          ? "sr-only"
                          : "text-[calc(0.78rem*var(--le-scale,1))] font-medium text-(--muted)"
                      }
                    >
                      {item.badge}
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
 * in the top bar below that. Draws lesson parts and course parts alike.
 */
export function PartRail<Id extends string>({
  heading,
  label,
  mode,
  onModeChange,
  role = "navigation",
  toggleLabels,
  keepHeading = false,
  ...list
}: Omit<RailListProps<Id>, "label"> & {
  heading: ReactNode;
  label: string;
  mode: RailState;
  onModeChange: (next: RailState) => void;
  /** The toggle's words; worked out from `label` when not given. */
  toggleLabels?: { shrink: string; show: string };
  /** On icons the heading stays, for screen readers only (a page's h1). */
  keepHeading?: boolean;
}) {
  const open = mode === "open";
  const navId = useId();
  const lower = label.toLowerCase();
  const toggleLabel = open
    ? (toggleLabels?.shrink ?? `Shrink ${lower} to icons`)
    : (toggleLabels?.show ?? `Show ${lower.replace(/s$/, "")} names`);
  const className = `lesson-editor-chrome hidden min-w-0 flex-col gap-0.5 overflow-x-hidden overflow-y-auto border-r bg-(--header) p-2.5 lg:flex ${LESSON_EDITOR_HAIRLINE}`;
  const inner = (
    <>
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
          <div className="min-w-0 truncate text-[calc(0.8125rem*var(--le-scale,1))] font-semibold whitespace-nowrap text-(--muted)">
            {heading}
          </div>
        ) : keepHeading ? (
          <div className="sr-only">{heading}</div>
        ) : null}
      </div>
      <PartList {...list} label={label} role={role} mode={mode} tabIds />
    </>
  );
  return role === "tablist" ? (
    <div id={navId} className={className}>
      {inner}
    </div>
  ) : (
    <nav id={navId} aria-label={label} className={className}>
      {inner}
    </nav>
  );
}

/** The small amber dot that marks a part (or its fact) needing a fix. */
function WarnDot({ className = "" }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={`h-2 w-2 shrink-0 rounded-full ${STATUS_DOTS.changes} ${className}`}
    />
  );
}

/**
 * Below 1024 px: the same list behind a button, in a sheet that rises
 * from the bottom. `buttonLabel` names the button
 * (its words are the current part); an amber dot on it when any part
 * warns.
 */
export function PartRailMenu<Id extends string>({
  label,
  role = "navigation",
  sheet,
  buttonLabel,
  className = "",
  trailing,
  ...list
}: RailListProps<Id> & {
  /** The sheet's heading. */
  sheet: { heading: string };
  buttonLabel?: string;
  className?: string;
  /** Drawn in the button after the part's name (the lesson's status). */
  trailing?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  // From 1024 px the rail shows the parts and this button is hidden: a
  // sheet left open as the window widens closes.
  const desktop = useSidePanelVariant() === "desktop";
  if (desktop && open) setOpen(false);
  const current = list.items.find((item) => item.id === list.active);
  const warns = list.items.some((item) => item.warn);
  const listProps = {
    ...list,
    label,
    role,
    onSelect: (id: Id) => {
      setOpen(false);
      list.onSelect(id);
    },
  };
  return (
    <>
      <button
        type="button"
        aria-label={buttonLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
        className={`inline-flex h-10 min-w-0 cursor-pointer items-center gap-2 rounded-lg bg-(--surface-strong) px-2.5 text-sm font-semibold whitespace-nowrap text-(--text) transition-colors motion-reduce:transition-none hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) max-sm:min-h-11 ${className}`}
      >
        {current ? (
          <IconTile
            colour={current.tile.colour}
            icon={current.tile.icon}
            size="sm"
          />
        ) : null}
        <span className="min-w-0 flex-1 truncate text-left">
          {current?.label ?? label}
        </span>
        {trailing}
        {warns ? <WarnDot /> : null}
        <CaretDown size={12} weight="bold" aria-hidden="true" />
      </button>
      <Drawer
        open={open}
        onOpenChange={setOpen}
        swipeDirection="down"
        showSwipeHandle
      >
        <DrawerContent
          aria-label={label}
          className="rounded-t-[18px] px-2.5 pb-[max(14px,var(--app-safe-area-bottom,0px))]"
        >
          {/* Not a heading: the page's own h1 says the same. */}
          <p className="m-0 px-2 pt-2 pb-2 text-[calc(0.8125rem*var(--le-scale,1))] font-semibold text-(--muted)">
            {sheet.heading}
          </p>
          {/* On a short screen the parts scroll inside the sheet. */}
          {role === "tablist" ? (
            <div className="-m-1 min-h-0 flex-1 overflow-y-auto overscroll-contain p-1">
              <PartList {...listProps} />
            </div>
          ) : (
            <nav
              aria-label={label}
              className="-m-1 min-h-0 flex-1 overflow-y-auto overscroll-contain p-1"
            >
              <PartList {...listProps} />
            </nav>
          )}
        </DrawerContent>
      </Drawer>
    </>
  );
}

/** The lesson page's parts as rail rows, in their two groups. */
function lessonRailItems(
  parts: readonly LessonEditSideListItem[],
): RailItem<LessonEditPart>[] {
  const rows: RailItem<LessonEditPart>[] = [];
  for (const group of ["lesson", "learn"] as const) {
    let first = true;
    for (const part of parts) {
      if (part.group !== group) continue;
      rows.push({
        id: part.id,
        label: part.label,
        tile: partTile(part.id),
        unsaved: part.unsaved,
        badge: part.badge,
        group,
        groupLabel:
          first && group === "learn"
            ? LESSON_EDIT_GROUP_LABELS[group]
            : undefined,
      });
      first = false;
    }
  }
  return rows;
}

/** The lesson page's side list: the rail, with the lesson's parts. */
export function LessonEditSideList({
  parts,
  active,
  onSelect,
  mode,
  onModeChange,
}: PartListProps & {
  mode: RailState;
  onModeChange: (next: RailState) => void;
}) {
  return (
    <PartRail
      heading="Lesson parts"
      label="Lesson parts"
      items={lessonRailItems(parts)}
      active={active}
      onSelect={onSelect}
      mode={mode}
      onModeChange={onModeChange}
    />
  );
}

/**
 * Below 1024 px: the lesson's parts behind a button named after the part
 * shown, opening a sheet (as Edit course's parts do).
 */
export function LessonEditPartMenu({
  parts,
  active,
  onSelect,
  trailing,
}: PartListProps & { trailing?: ReactNode }) {
  const current = parts.find((part) => part.id === active);
  return (
    <PartRailMenu
      label="Lesson parts"
      items={lessonRailItems(parts)}
      active={active}
      onSelect={onSelect}
      sheet={{ heading: "Lesson parts" }}
      buttonLabel={`Lesson parts: ${current?.label ?? ""}`}
      trailing={trailing}
      className="max-w-80 flex-1 max-sm:h-12 max-sm:max-w-none max-sm:rounded-xl"
    />
  );
}
