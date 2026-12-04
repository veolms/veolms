import { SlidersHorizontalIcon as SlidersHorizontal } from "@phosphor-icons/react/SlidersHorizontal";
import { EditorContent, type Editor } from "@tiptap/react";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../../components/ui/popover";
import { NOTE_HAIRLINE_COLOR } from "../blocks";
import { NotesUndoRedo } from "./NotesToolbar";
import {
  NotesSettingsPanel,
  type NotesSettingsPanelProps,
} from "./settings/NotesSettingsPanel";

/** Narrower than this, the settings panel opens from a button instead. */
const WIDE_ENOUGH_PX = 960;

/** Under the page's top bars: what a rail or panel may take of the height. */
const SIDE_HEIGHT = "max-h-[calc(100dvh-10rem)]";

/** True while the element is at least `minWidth` wide. */
function useWideEnough(minWidth: number) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [wide, setWide] = useState(true);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return undefined;
    const measure = () => setWide(element.clientWidth >= minWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [minWidth]);
  return { ref, wide };
}

/**
 * The notes on the Edit lesson page, like a code editor: the tools as a
 * rail on the left, the note in the middle at the width learners read it,
 * and the chosen block's settings on the right. Undo, redo, Preview and
 * Publish sit above the note. When the work area is too narrow for three
 * columns, the settings open from a "Block settings" button instead.
 */
export function NotesPageLayout({
  editor,
  previewing,
  importing,
  statusLine,
  actions,
  notices,
  preview,
  tools,
  onEditQuiz,
  onEditLab,
  onChangeLink,
}: Omit<NotesSettingsPanelProps, "editor"> & {
  editor: Editor;
  previewing: boolean;
  importing: boolean;
  statusLine: ReactNode;
  actions: ReactNode;
  notices: ReactNode;
  preview: ReactNode;
  tools: ReactNode;
}) {
  const { ref, wide } = useWideEnough(WIDE_ENOUGH_PX);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const panel = (
    <NotesSettingsPanel
      editor={editor}
      onEditQuiz={onEditQuiz}
      onEditLab={onEditLab}
      onChangeLink={onChangeLink}
    />
  );
  return (
    <div
      ref={ref}
      className={`grid items-start gap-x-6 ${wide ? "grid-cols-[3.25rem_minmax(0,1fr)_19rem]" : "grid-cols-[3.25rem_minmax(0,1fr)]"}`}
    >
      <div
        className={`sticky top-0 flex justify-center overflow-y-auto rounded-lg border py-1.5 ${NOTE_HAIRLINE_COLOR} [scrollbar-width:thin] ${SIDE_HEIGHT} ${previewing ? "invisible" : ""}`}
      >
        {tools}
      </div>

      <div className="flex min-w-0 flex-col gap-3">
        <div className="sticky top-0 z-10 -mt-1 flex flex-wrap items-center gap-2 bg-(--canvas) py-1">
          {previewing ? null : (
            <div className="flex items-center gap-0.5">
              <NotesUndoRedo editor={editor} />
            </div>
          )}
          <div className="min-w-0 flex-1">{statusLine}</div>
          <div className="flex flex-wrap items-center gap-2">
            {wide || previewing ? null : (
              <Popover open={settingsOpen} onOpenChange={setSettingsOpen}>
                <PopoverTrigger
                  type="button"
                  onMouseDown={(event) => event.preventDefault()}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-sm font-semibold text-(--text-secondary) ring-1 ring-(--border) ring-inset transition-colors hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-2 motion-reduce:transition-none focus-visible:outline-(--accent)"
                >
                  <SlidersHorizontal size={16} aria-hidden="true" />
                  Block settings
                </PopoverTrigger>
                {settingsOpen ? (
                  <PopoverContent
                    align="end"
                    className="max-h-[min(var(--available-height),calc(100dvh-8rem))] w-80 max-w-[calc(100vw-1rem)] overflow-y-auto overscroll-contain p-3"
                  >
                    {panel}
                  </PopoverContent>
                ) : null}
              </Popover>
            )}
            {actions}
          </div>
        </div>
        {notices}
        <div
          hidden={previewing}
          aria-busy={importing ? true : undefined}
          className={`mx-auto w-full max-w-[40rem] pb-16 ${importing ? "opacity-60" : ""}`}
        >
          <EditorContent editor={editor} />
        </div>
        {preview ? (
          <div className="mx-auto w-full max-w-[40rem] pb-16">{preview}</div>
        ) : null}
      </div>

      {wide ? (
        <aside
          aria-label="Block settings"
          className={`sticky top-0 overflow-y-auto [scrollbar-width:thin] ${SIDE_HEIGHT} ${previewing ? "invisible" : ""}`}
        >
          <h2 className="sr-only">Block settings</h2>
          {panel}
        </aside>
      ) : null}
    </div>
  );
}
