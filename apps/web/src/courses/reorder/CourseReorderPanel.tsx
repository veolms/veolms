import { ArrowDownIcon as ArrowDown } from "@phosphor-icons/react/ArrowDown";
import { ArrowUpIcon as ArrowUp } from "@phosphor-icons/react/ArrowUp";
import { CircleNotchIcon as CircleNotch } from "@phosphor-icons/react/CircleNotch";
import { DotsSixVerticalIcon as DotsSixVertical } from "@phosphor-icons/react/DotsSixVertical";
import { XIcon as X } from "@phosphor-icons/react/X";
import type { ManagedCourseSummary } from "@veolms/contracts";
import { useEffect, useMemo, useState } from "react";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerTitle,
} from "../../components/ui/drawer";
import { moveCourseBy, sameOrder } from "./courseOrder";
import { useCourseDragOrder } from "./useCourseDragOrder";
import { askFirst } from "../../shell/askFirst";

export interface CourseReorderPanelProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Every course the admin's list holds, in its saved order. */
  courses: readonly ManagedCourseSummary[];
  saving: boolean;
  onSave: (courseIds: string[]) => Promise<void>;
}

const STATUS_LABEL: Record<ManagedCourseSummary["status"], string> = {
  published: "Published",
  draft: "Draft",
  archived: "Archived",
};

/**
 * Every course in one list, put in order by dragging or with the arrow
 * buttons, and saved together. Nothing changes until Save is pressed.
 */
export function CourseReorderPanel({
  open,
  onOpenChange: setOpen,
  courses,
  saving,
  onSave,
}: CourseReorderPanelProps) {
  const savedIds = useMemo(() => courses.map((course) => course.id), [courses]);
  const [ids, setIds] = useState<string[]>(savedIds);
  const [dragHandleId, setDragHandleId] = useState<string | null>(null);
  const byId = useMemo(
    () => new Map(courses.map((course) => [course.id, course])),
    [courses],
  );

  // Each opening starts from the saved order.
  useEffect(() => {
    if (open) setIds(savedIds);
  }, [open, savedIds]);

  const drag = useCourseDragOrder(ids, setIds);
  const changed = !sameOrder(ids, savedIds);
  const onOpenChange = (next: boolean, details?: { cancel: () => void }) => {
    if (next || !changed || saving) setOpen(next);
    else {
      // Still open while it asks.
      details?.cancel();
      askFirst(
        {
          title: "Discard the new order?",
          description: "The courses stay in the order they had before.",
          confirmLabel: "Discard",
        },
        () => setOpen(false),
      );
    }
  };
  const shown = drag.order.filter((id) => byId.has(id));

  return (
    <Drawer open={open} onOpenChange={onOpenChange} swipeDirection="right">
      <DrawerContent
        aria-label="Reorder courses"
        className="m-0! border-l border-(--border) data-[swipe-direction=right]:rounded-none! [--drawer-content-width:100%]! sm:[--drawer-content-width:min(36rem,92vw)]! xl:[--drawer-content-width:40rem]!"
      >
        <header className="flex items-start gap-3 border-b border-(--border) px-4 pt-[max(1rem,var(--app-inset-top))] pb-4 sm:px-6 sm:pt-[max(1.25rem,var(--app-inset-top))] sm:pb-5">
          <div className="min-w-0 flex-1">
            <DrawerTitle className="text-base font-semibold text-(--text)">
              Reorder courses
            </DrawerTitle>
            <DrawerDescription className="mt-1 max-w-[34rem] text-[0.8rem] leading-5 text-(--muted) sm:mt-1.5 sm:text-[0.85rem] sm:leading-6">
              Drag courses, or move them with the arrows, into the order
              everyone should see them in. The home page, the catalogue and
              every course list, for learners and visitors alike, follow it.
            </DrawerDescription>
          </div>
          <button
            type="button"
            aria-label="Close"
            className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg text-(--muted) [@media(pointer:coarse)]:size-11 hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-(--accent)"
            onClick={() => onOpenChange(false)}
          >
            <X size={18} />
          </button>
        </header>

        <ol
          className="m-0 flex min-h-0 flex-1 list-none flex-col gap-2 overflow-y-auto overscroll-contain px-3 py-3 sm:px-4 sm:py-4"
          data-base-ui-swipe-ignore=""
          aria-label="Courses, first to last"
        >
          {shown.map((id, index) => {
            const course = byId.get(id)!;
            const dragging = drag.draggedId === id;
            const handlers = drag.handlersFor(id, course.title);
            return (
              <li
                key={id}
                draggable={!saving && dragHandleId === id}
                {...handlers}
                onDragEnd={() => {
                  handlers.onDragEnd();
                  setDragHandleId(null);
                }}
                data-course-reorder-item={id}
                data-course-drop-id={id}
                className={`group/line flex items-center gap-2 rounded-xl border bg-(--surface) py-1.5 pr-1 pl-0.5 transition-colors sm:gap-3 sm:p-2 sm:pr-2.5 ${
                  dragging
                    ? "border-[color-mix(in_srgb,var(--accent)_60%,transparent)] opacity-60"
                    : "border-[color-mix(in_srgb,var(--text)_10%,transparent)] hover:bg-(--hover)"
                }`}
              >
                <span
                  className={`flex shrink-0 touch-none items-center justify-center rounded-md p-1 text-(--muted) select-none [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-8 sm:[@media(pointer:coarse)]:size-11 ${
                    saving
                      ? "pointer-events-none opacity-30"
                      : "cursor-grab hover:bg-[color-mix(in_srgb,var(--text)_8%,transparent)] hover:text-(--text) active:cursor-grabbing"
                  }`}
                  onPointerEnter={() => setDragHandleId(id)}
                  onPointerDown={(event) => {
                    if (saving) return;
                    setDragHandleId(id);
                    drag.pointerHandlersFor(id).onPointerDown(event);
                  }}
                  onPointerLeave={() => {
                    if (!drag.draggedId) setDragHandleId(null);
                  }}
                  title="Drag to reorder"
                  aria-hidden="true"
                >
                  <DotsSixVertical size={20} />
                </span>
                <span className="w-4 shrink-0 text-right text-[0.7rem] font-semibold tabular-nums text-(--muted) sm:w-6 sm:text-[0.75rem]">
                  {index + 1}
                </span>
                {course.thumbnailUrl ? (
                  <img
                    src={course.thumbnailUrl}
                    alt=""
                    className="aspect-video w-16 shrink-0 rounded-md object-cover sm:w-32 sm:rounded-lg"
                    draggable={false}
                  />
                ) : (
                  <span className="aspect-video w-16 shrink-0 rounded-md sm:w-32 sm:rounded-lg bg-[color-mix(in_srgb,var(--accent)_14%,var(--surface))]" />
                )}
                <span className="flex min-w-0 flex-1 flex-col">
                  <span
                    className="line-clamp-2 text-[0.85rem] leading-tight font-semibold break-words text-(--text) sm:text-[0.95rem] sm:leading-snug"
                    title={course.title}
                  >
                    {course.title}
                  </span>
                  <span className="mt-0.5 text-[0.7rem] text-(--muted) sm:text-[0.75rem]">
                    {STATUS_LABEL[course.status]}
                  </span>
                </span>
                <span className="flex shrink-0 flex-col items-center sm:flex-row">
                  <button
                    type="button"
                    aria-label={`Move ${course.title} up`}
                    disabled={saving || index === 0}
                    className="inline-flex size-8 items-center justify-center rounded-md text-(--muted) [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:w-9 sm:[@media(pointer:coarse)]:size-11 hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-(--accent) disabled:opacity-30"
                    onClick={() => setIds(moveCourseBy(ids, id, -1))}
                  >
                    <ArrowUp size={16} />
                  </button>
                  <button
                    type="button"
                    aria-label={`Move ${course.title} down`}
                    disabled={saving || index === shown.length - 1}
                    className="inline-flex size-8 items-center justify-center rounded-md text-(--muted) [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:w-9 sm:[@media(pointer:coarse)]:size-11 hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-(--accent) disabled:opacity-30"
                    onClick={() => setIds(moveCourseBy(ids, id, 1))}
                  >
                    <ArrowDown size={16} />
                  </button>
                </span>
              </li>
            );
          })}
        </ol>

        <footer className="flex items-center justify-end gap-2 border-t border-(--border) px-4 pt-3 pb-[max(0.75rem,var(--app-inset-bottom))] sm:px-6 sm:pt-4 sm:pb-[max(1rem,var(--app-inset-bottom))]">
          <button
            type="button"
            className="min-h-11 rounded-(--control-radius-action) px-4 text-[0.85rem] font-semibold text-(--text-secondary) hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-(--accent)"
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!changed || saving}
            aria-busy={saving}
            className="inline-flex min-h-11 items-center gap-2 rounded-(--control-radius-action) bg-(--accent) px-5 text-[0.85rem] font-semibold text-(--on-accent) hover:bg-(--accent-hover) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) disabled:opacity-50"
            onClick={() => void onSave(ids)}
          >
            {saving ? (
              <CircleNotch size={16} className="animate-spin" aria-hidden />
            ) : null}
            Save order
          </button>
        </footer>
      </DrawerContent>
    </Drawer>
  );
}
