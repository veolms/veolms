import { DotsThreeIcon as DotsThree } from "@phosphor-icons/react/DotsThree";
import { EyeIcon as Eye } from "@phosphor-icons/react/Eye";
import { FloppyDiskIcon as FloppyDisk } from "@phosphor-icons/react/FloppyDisk";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import { UploadSimpleIcon as UploadSimple } from "@phosphor-icons/react/UploadSimple";
import { useId, useState } from "react";
import { handleRovingTabKeyDown } from "../../accessibility/rovingTabFocus";
import { Button } from "../../components/Button";
import { StatusWord } from "../../components/lesson-editor/chips";
import { LESSON_EDITOR_ICON_BUTTON } from "../../components/lesson-editor/partIdentity";
import { SidePanel } from "../../components/lesson-editor/SidePanel";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import {
  NotesSettingsPanel,
  type NotesSettingsPanelProps,
} from "./settings/NotesSettingsPanel";
import { OutlineSettings } from "./settings/OutlineSettings";
import type { NotesSaveState } from "./useNotesSaving";

/** What the note's actions show and do, the same in the panel and the pill. */
export interface NoteActionsModel {
  stateWords: string;
  state: NotesSaveState;
  busy: boolean;
  canSave: boolean;
  saving: boolean;
  onSave: () => void;
  canPublish: boolean;
  publishing: boolean;
  onPublish: () => void;
  previewing: boolean;
  onTogglePreview: () => void;
  canDelete: boolean;
  onDelete: () => void;
}

const STATE_TONES: Record<NotesSaveState, "live" | "draft" | "changes"> = {
  empty: "draft",
  unsaved: "changes",
  draft: "draft",
  published: "live",
  "published-with-changes": "changes",
};

/** The note's state as a dot and its words. */
export function NoteStateWord({ actions }: { actions: NoteActionsModel }) {
  return (
    <StatusWord tone={STATE_TONES[actions.state]}>
      {actions.stateWords}
    </StatusWord>
  );
}

/** "Publish note": the note's main action, in the panel and in the pill. */
export function PublishNoteButton({
  actions,
  className = "",
}: {
  actions: NoteActionsModel;
  className?: string;
}) {
  return (
    <Button
      disabled={!actions.canPublish}
      onClick={actions.onPublish}
      elevation="flat"
      className={className}
    >
      <UploadSimple size={16} weight="bold" aria-hidden="true" />
      {actions.publishing ? "Publishing…" : "Publish note"}
    </Button>
  );
}

type PanelView = "block" | "outline";

const TAB_CLASS =
  "inline-flex h-7 flex-1 cursor-pointer items-center justify-center rounded-md px-3 text-[0.8125rem] font-semibold text-(--muted) transition-colors motion-reduce:transition-none hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) aria-selected:bg-(--surface) aria-selected:text-(--text)";

/**
 * "This note" on the Edit lesson page: the note's state and actions at the
 * top (Publish note, Save, Preview, and Delete notes in a menu), then the
 * settings of the block under the cursor ("Block") or the note's ideas and
 * headings ("Outline"). It closes fully; the pill then keeps Publish note
 * in reach.
 */
export function NotePanel({
  id,
  open,
  editor,
  actions,
  onClose,
  onEditQuiz,
  onEditLab,
  onChangeLink,
}: NotesSettingsPanelProps & {
  id: string;
  open: boolean;
  actions: NoteActionsModel;
  onClose: () => void;
}) {
  const [view, setView] = useState<PanelView>("block");
  const tabIds = useId();
  const tabId = (tab: PanelView) => `${tabIds}-${tab}-tab`;
  const viewId = (tab: PanelView) => `${tabIds}-${tab}-view`;
  const tab = (value: PanelView, label: string) => (
    <button
      type="button"
      role="tab"
      id={tabId(value)}
      aria-selected={view === value}
      aria-controls={viewId(value)}
      tabIndex={view === value ? 0 : -1}
      onClick={() => setView(value)}
      onKeyDown={handleRovingTabKeyDown}
      className={TAB_CLASS}
    >
      {label}
    </button>
  );

  return (
    <SidePanel
      id={id}
      title="This note"
      closeLabel="Close panel"
      onClose={onClose}
      open={open}
    >
      <div className="grid gap-3 px-4.5 pb-4">
        <p role="status" className="m-0">
          <NoteStateWord actions={actions} />
        </p>
        <PublishNoteButton actions={actions} className="w-full" />
        <div className="flex items-center gap-2">
          <Button
            variant="quiet"
            disabled={!actions.canSave}
            onClick={actions.onSave}
            className="flex-1"
          >
            <FloppyDisk size={16} aria-hidden="true" />
            {actions.saving ? "Saving…" : "Save"}
          </Button>
          <Button
            variant="quiet"
            aria-pressed={actions.previewing}
            onClick={actions.onTogglePreview}
            className="flex-1"
          >
            <Eye size={16} aria-hidden="true" />
            {actions.previewing ? "Back to editing" : "Preview"}
          </Button>
          {actions.canDelete ? (
            <DropdownMenu>
              <DropdownMenuTrigger
                aria-label="More note actions"
                title="More note actions"
                className={`${LESSON_EDITOR_ICON_BUTTON} h-10! w-10! bg-(--surface-strong)`}
              >
                <DotsThree size={18} weight="bold" aria-hidden="true" />
              </DropdownMenuTrigger>
              <DropdownMenuContent
                aria-label="More note actions"
                className="w-max min-w-0"
              >
                <DropdownMenuItem
                  disabled={actions.busy}
                  onClick={actions.onDelete}
                  className="text-rose-500 data-highlighted:text-rose-500"
                >
                  <Trash size={16} aria-hidden="true" />
                  Delete notes
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </div>
      </div>

      <div
        hidden={actions.previewing}
        className="border-t border-[color-mix(in_srgb,var(--text)_9%,transparent)] px-4.5 pt-3.5 pb-5"
      >
        <div
          role="tablist"
          aria-label="Panel view"
          className="flex gap-0.5 rounded-[10px] bg-(--surface-strong) p-0.75"
        >
          {tab("block", "Block")}
          {tab("outline", "Outline")}
        </div>
        <div
          role="tabpanel"
          id={viewId("block")}
          aria-labelledby={tabId("block")}
          hidden={view !== "block"}
          className="pt-4"
        >
          <NotesSettingsPanel
            editor={editor}
            outline="never"
            onEditQuiz={onEditQuiz}
            onEditLab={onEditLab}
            onChangeLink={onChangeLink}
          />
        </div>
        <div
          role="tabpanel"
          id={viewId("outline")}
          aria-labelledby={tabId("outline")}
          hidden={view !== "outline"}
          className="pt-4"
        >
          {view === "outline" ? <OutlineSettings editor={editor} /> : null}
        </div>
      </div>
    </SidePanel>
  );
}
