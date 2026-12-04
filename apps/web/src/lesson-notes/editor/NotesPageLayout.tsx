import { EditorContent, type Editor } from "@tiptap/react";
import { useState, type ReactNode } from "react";
import { PartFrame } from "../../components/lesson-editor/PartFrame";
import { NOTE_HAIRLINE_COLOR } from "../blocks";
import { NoteActionsPill } from "./NoteActionsPill";
import { NotePanel, type NoteActionsModel } from "./NotePanel";
import { NOTES_PAGE_BODY, type NotesPageChrome } from "./NotesPageFrame";
import { NotesUndoRedo } from "./NotesToolbar";
import type { NotesSettingsPanelProps } from "./settings/NotesSettingsPanel";

/** Under the page's top bars: what the tool rail may take of the height. */
const SIDE_HEIGHT = "max-h-[calc(100dvh-10rem)]";

/** The button that opens and closes "This note" (the part header's). */
function panelToggleOf(panelId: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(
    `[aria-controls="${CSS.escape(panelId)}"][aria-expanded]`,
  );
}

/**
 * The notes on the Edit lesson page, like a code editor: the part header
 * on top, the tools as a slim rail on the left, the note in the middle at
 * the width learners read it, and "This note" on the right: the note's
 * state and actions, then the chosen block's settings or the outline.
 * The panel closes fully; a pill at the top right then keeps the state,
 * "Publish note" and "Open panel" in reach. Undo and redo sit above the
 * note.
 */
export function NotesPageLayout({
  chrome,
  editor,
  previewing,
  importing,
  actions,
  notices,
  preview,
  tools,
  onEditQuiz,
  onEditLab,
  onChangeLink,
}: Omit<NotesSettingsPanelProps, "editor"> & {
  chrome: NotesPageChrome;
  editor: Editor;
  previewing: boolean;
  importing: boolean;
  actions: NoteActionsModel;
  notices: ReactNode;
  preview: ReactNode;
  tools: ReactNode;
}) {
  const { panelId, panelOpen, onPanelOpenChange } = chrome;
  // The pill moves in only when the person has just closed the panel: not
  // when the page opens with it closed.
  const [shownOpen, setShownOpen] = useState(panelOpen);
  const [pillMoves, setPillMoves] = useState(false);
  if (shownOpen !== panelOpen) {
    setShownOpen(panelOpen);
    setPillMoves(!panelOpen);
  }

  const closePanel = () => {
    // A settings field being typed in keeps what was typed (it is applied
    // as it loses focus), and focus goes back to the panel's toggle.
    const active = document.activeElement;
    if (active instanceof HTMLElement) active.blur();
    onPanelOpenChange(false);
    panelToggleOf(panelId)?.focus();
  };
  const openPanel = () => {
    onPanelOpenChange(true);
    panelToggleOf(panelId)?.focus();
  };

  return (
    <PartFrame
      header={chrome.header}
      panel={{
        open: panelOpen,
        width: 340,
        node: (
          <NotePanel
            id={panelId}
            open={panelOpen}
            editor={editor}
            actions={actions}
            onClose={closePanel}
            onEditQuiz={onEditQuiz}
            onEditLab={onEditLab}
            onChangeLink={onChangeLink}
          />
        ),
      }}
    >
      <div className={NOTES_PAGE_BODY}>
        {panelOpen ? null : (
          <div className="pointer-events-none sticky top-3 z-20 -mb-4 flex h-0 justify-end">
            <NoteActionsPill
              panelId={panelId}
              actions={actions}
              onOpenPanel={openPanel}
              animate={pillMoves}
            />
          </div>
        )}
        <div className="grid grid-cols-[3.25rem_minmax(0,1fr)] items-start gap-x-6">
          <div
            className={`sticky top-0 flex justify-center overflow-y-auto rounded-lg border py-1.5 ${NOTE_HAIRLINE_COLOR} [scrollbar-width:thin] ${SIDE_HEIGHT} ${previewing ? "invisible" : ""}`}
          >
            {tools}
          </div>

          <div className="flex min-w-0 flex-col gap-3">
            <div className="sticky top-0 z-10 -mt-1 flex min-h-10 items-center gap-0.5 bg-(--main-surface) py-1">
              {previewing ? null : <NotesUndoRedo editor={editor} />}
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
              <div className="mx-auto w-full max-w-[40rem] pb-16">
                {preview}
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </PartFrame>
  );
}
