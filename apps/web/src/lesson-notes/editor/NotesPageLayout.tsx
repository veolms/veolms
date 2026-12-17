import { EditorContent, type Editor } from "@tiptap/react";
import type { ReactNode } from "react";
import { useEditorPhone } from "../../components/lesson-editor/useEditorPhone";
import { PartFrame } from "../../components/lesson-editor/PartFrame";
import { NOTE_HAIRLINE_COLOR } from "../blocks";
import {
  NotePanel,
  NoteStateWord,
  PublishNoteButton,
  type NoteActionsModel,
} from "./NotePanel";
import { NOTES_PAGE_BODY, type NotesPageChrome } from "./NotesPageFrame";
import { NotesUndoRedo } from "./NotesToolbar";
import type { NotesSettingsPanelProps } from "./settings/NotesSettingsPanel";

/** Under the page's top bars: what the tool rail may take of the height. */
const SIDE_HEIGHT = "max-h-[calc(100dvh-10rem)]";

/**
 * The notes on the Edit lesson page, like a code editor: the part header
 * on top, the tools as a slim rail on the left, the note in the middle at
 * the width learners read it, and "This note" on the right: the note's
 * state and actions, then the chosen block's settings or the outline.
 * The part header always shows the note's state and "Publish note" beside
 * the panel's button, all one height, so they stay in reach while the
 * panel is closed. Undo and redo sit above the note.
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
  phoneTools,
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
  /** The tools as one row that scrolls sideways, for a phone. */
  phoneTools: ReactNode;
}) {
  const phone = useEditorPhone();
  const { panelId, panelOpen, onPanelOpenChange, focusPanelToggle } = chrome;

  // Focus goes to the part header's panel button.
  const closePanel = () => {
    onPanelOpenChange(false);
    focusPanelToggle();
  };

  const headerActions = (
    <>
      {/* Saves and publishes are spoken from here only while the panel
          (and its status line) is closed. Not a second role="status". */}
      <span aria-live={panelOpen ? "off" : "polite"} className="inline-flex">
        <NoteStateWord actions={actions} />
      </span>
      <PublishNoteButton
        actions={actions}
        className="h-8.5! rounded-[10px]! px-3.25! text-[0.8125rem]!"
      />
    </>
  );

  return (
    <PartFrame
      header={chrome.header(headerActions)}
      panel={{
        open: panelOpen && !phone,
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
        <div className="grid grid-cols-[3.25rem_minmax(0,1fr)] max-sm:grid-cols-1 items-start gap-x-6">
          <div
            className={`sticky top-0 flex justify-center max-sm:hidden overflow-y-auto rounded-lg border py-1.5 ${NOTE_HAIRLINE_COLOR} [scrollbar-width:thin] ${SIDE_HEIGHT} ${previewing ? "invisible" : ""}`}
          >
            {phone ? null : tools}
          </div>

          <div className="flex min-w-0 flex-col gap-3">
            <div className="sticky top-0 z-10 -mt-1 flex min-h-10 items-center gap-0.5 bg-(--main-surface) py-1 max-sm:hidden">
              {previewing ? null : <NotesUndoRedo editor={editor} />}
            </div>
            {phone && !previewing ? (
              <div
                data-touch-tools
                className="sticky top-0 z-10 -mx-4 overflow-x-auto bg-(--main-surface) px-4 py-1 [scrollbar-width:none]"
              >
                {phoneTools}
              </div>
            ) : null}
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
      {phone ? (
        <div className="sticky bottom-0 z-10 flex items-center gap-3 border-t border-[color-mix(in_srgb,var(--text)_10%,transparent)] bg-(--main-surface) px-4 py-2.5">
          <span
            aria-live={panelOpen ? "off" : "polite"}
            className="inline-flex"
          >
            <NoteStateWord actions={actions} />
          </span>
          <PublishNoteButton
            actions={actions}
            className="h-12! min-w-0 flex-1 rounded-xl!"
          />
        </div>
      ) : null}
    </PartFrame>
  );
}
