import { EditorContent, type Editor } from "@tiptap/react";
import type { ReactNode } from "react";
import { useEditorPhone } from "../../components/lesson-editor/useEditorPhone";
import { useNarrowColumn } from "../../components/lesson-editor/useNarrowColumn";
import { PartFrame } from "../../components/lesson-editor/PartFrame";
import { NOTE_HAIRLINE_COLOR } from "../blocks";
import {
  NotePanel,
  NoteStateWord,
  PublishNoteButton,
  type NoteActionsModel,
} from "./NotePanel";
import {
  NARROW_NOTES_PAGE_BODY,
  NOTES_PAGE_BODY,
  type NotesPageChrome,
} from "./NotesPageFrame";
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
 * panel is closed.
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
  // The panel is a sheet only on a real phone (the window); the rest of the
  // phone layout (tools on top, state and Publish at the bottom) follows the
  // width of the column, so it also applies when a panel squeezes a laptop's.
  const phone = useEditorPhone();
  const { ref: bodyRef, narrow } = useNarrowColumn();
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
      header={chrome.header(narrow ? undefined : headerActions)}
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
      <div
        ref={bodyRef}
        className={narrow ? NARROW_NOTES_PAGE_BODY : NOTES_PAGE_BODY}
      >
        <div
          className={`grid items-start gap-x-6 ${narrow ? "grid-cols-1" : "grid-cols-[3.25rem_minmax(0,1fr)]"}`}
        >
          {narrow ? null : (
            <div
              className={`sticky top-0 flex justify-center overflow-y-auto rounded-lg border py-1.5 ${NOTE_HAIRLINE_COLOR} [scrollbar-width:thin] ${SIDE_HEIGHT} ${previewing ? "invisible" : ""}`}
            >
              {tools}
            </div>
          )}

          <div className="flex min-w-0 flex-col gap-3">
            {narrow && !previewing ? (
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
              data-edit-path="notes.doc"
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
      {narrow ? (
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
