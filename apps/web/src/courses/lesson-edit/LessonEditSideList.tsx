import { useState } from "react";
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

/** The parts, in their two groups. Drawn by the side list and the menu. */
function PartList({ parts, active, onSelect }: PartListProps) {
  const groups = (["lesson", "learn"] as const)
    .map((group) => ({
      group,
      items: parts.filter((part) => part.group === group),
    }))
    .filter(({ items }) => items.length > 0);
  return (
    <div className="flex flex-col gap-4">
      {groups.map(({ group, items }) => (
        <div key={group} className="flex flex-col gap-0.5">
          <p className="m-0 px-3 pb-1 text-[0.68rem] font-bold tracking-[0.08em] text-(--muted) uppercase">
            {LESSON_EDIT_GROUP_LABELS[group]}
          </p>
          {items.map((part) => {
            const selected = part.id === active;
            return (
              <button
                key={part.id}
                type="button"
                aria-current={selected ? "page" : undefined}
                onClick={() => onSelect(part.id)}
                className={`flex h-9 w-full cursor-pointer items-center gap-2 rounded-lg px-3 text-left text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--accent) ${
                  selected
                    ? "bg-[color-mix(in_srgb,var(--accent)_14%,transparent)] font-semibold text-(--text)"
                    : "font-medium text-(--text-secondary) hover:bg-(--hover) hover:text-(--text)"
                }`}
              >
                <span className="min-w-0 flex-1 truncate">{part.label}</span>
                {part.unsaved ? (
                  <span
                    className="h-2 w-2 shrink-0 rounded-full bg-(--accent)"
                    title="Not saved"
                  >
                    <span className="sr-only">, not saved</span>
                  </span>
                ) : null}
                {part.badge ? (
                  <span className="shrink-0 text-xs font-normal text-(--muted)">
                    {part.badge}
                  </span>
                ) : null}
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
        className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-(--surface-strong) px-3 text-sm font-semibold text-(--text) hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) lg:hidden"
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
