import { useEffect, useId, useRef, useState } from "react";
import { CaretDownIcon as CaretDown } from "@phosphor-icons/react/CaretDown";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import { Button } from "../../components/Button";
import { STATUS_DOTS } from "../../components/lesson-editor/chips";
import { InnerListItem } from "../../components/lesson-editor/InnerListItem";

/**
 * Replaces the inner quiz list on the Quiz part: a switcher button showing
 * the active quiz with a non-modal popover of rows, and a "New quiz" helper
 * button beside it.
 */
export function QuizSwitcher({
  quizzes,
  currentId,
  onSelect,
  onNew,
  canCreate,
}: {
  quizzes: {
    id: string;
    title: string;
    status: { tone: "live" | "draft" | "changes"; label: string };
    line: string;
  }[];
  currentId: string | null;
  onSelect: (id: string) => void;
  onNew: () => void;
  canCreate: boolean;
}) {
  const [open, setOpen] = useState(false);
  const popoverId = useId();
  const whyNoNewId = useId();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  const current =
    quizzes.find((item) => item.id === currentId) ?? quizzes[0] ?? null;

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && containerRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div
      ref={containerRef}
      className="relative flex flex-wrap items-center gap-2.5"
    >
      {current ? (
        <button
          ref={triggerRef}
          type="button"
          aria-expanded={open}
          aria-controls={popoverId}
          onClick={() => setOpen((was) => !was)}
          className="le-field inline-flex h-9 max-w-full min-w-0 cursor-pointer items-center gap-2 rounded-lg px-3 text-sm font-semibold text-(--text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)"
        >
          <span
            aria-hidden="true"
            className={`h-2 w-2 shrink-0 rounded-full ${STATUS_DOTS[current.status.tone]}`}
          />
          <span className="sr-only">{current.status.label}</span>
          <span className="truncate">{current.title}</span>
          <CaretDown
            size={14}
            weight="bold"
            aria-hidden="true"
            className={`shrink-0 text-(--le-text-3) transition-transform duration-150 motion-reduce:transition-none ${
              open ? "rotate-180" : ""
            }`}
          />
        </button>
      ) : null}

      <Button
        variant="helper"
        elevation="flat"
        disabled={!canCreate}
        aria-describedby={canCreate ? undefined : whyNoNewId}
        onClick={onNew}
        className="h-9! gap-1.5! px-3! text-[0.8125rem]!"
      >
        <Plus size={15} weight="bold" aria-hidden="true" />
        New quiz
      </Button>
      {/* Why the button is off, in plain sight (not only on hover). */}
      {canCreate ? null : (
        <span id={whyNoNewId} className="text-[0.8125rem] text-(--le-text-4)">
          This lesson already has its quiz. A lesson holds one quiz; make more
          from a note&apos;s Check yourself.
        </span>
      )}

      {open && quizzes.length > 0 ? (
        <div
          id={popoverId}
          role="region"
          aria-label="Quizzes in this lesson"
          className="lesson-editor-chrome absolute top-full left-0 z-20 mt-1.5 grid max-h-80 w-84 max-w-[calc(100vw-2.5rem)] gap-1 overflow-y-auto overscroll-contain rounded-xl border border-(--border) bg-(--canvas) p-2 shadow-[0_12px_32px_rgba(0,0,0,0.28)]"
        >
          {quizzes.map((item, index) => (
            <InnerListItem
              key={item.id}
              number={index + 1}
              title={item.title}
              line={item.line}
              status={item.status}
              selected={item.id === currentId}
              onSelect={() => {
                onSelect(item.id);
                setOpen(false);
              }}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}
