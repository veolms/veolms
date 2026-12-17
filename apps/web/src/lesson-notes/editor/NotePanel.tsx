import type { Icon } from "@phosphor-icons/react";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { CubeIcon as Cube } from "@phosphor-icons/react/Cube";
import { DotsThreeIcon as DotsThree } from "@phosphor-icons/react/DotsThree";
import { ArrowLeftIcon as ArrowLeft } from "@phosphor-icons/react/ArrowLeft";
import { EyeIcon as Eye } from "@phosphor-icons/react/Eye";
import { FloppyDiskIcon as FloppyDisk } from "@phosphor-icons/react/FloppyDisk";
import { ListDashesIcon as ListDashes } from "@phosphor-icons/react/ListDashes";
import { NotepadIcon as Notepad } from "@phosphor-icons/react/Notepad";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import { UploadSimpleIcon as UploadSimple } from "@phosphor-icons/react/UploadSimple";
import { useId, useState } from "react";
import { handleRovingTabKeyDown } from "../../accessibility/rovingTabFocus";
import { Button, buttonClassName } from "../../components/Button";
import { StatusWord } from "../../components/lesson-editor/chips";
import { SidePanel } from "../../components/lesson-editor/SidePanel";
import { useEditorPhone } from "../../components/lesson-editor/useEditorPhone";
import { StateButton } from "../../components/StateButton";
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
import { BlockHead } from "./settings/BlockHead";
import { OutlineSettings } from "./settings/OutlineSettings";
import type { NotesSaveState } from "./useNotesSaving";

/** What the note's actions show and do, the same in the panel and the part header. */
export interface NoteActionsModel {
  stateWords: string;
  state: NotesSaveState;
  busy: boolean;
  /** Something is not saved yet: "Save" is a button, else "All saved". */
  dirty: boolean;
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

/** "Publish note": the note's main action, in the panel and in the part header. */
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
  "inline-flex h-7.5 flex-1 cursor-pointer items-center justify-center gap-1.75 rounded-[7px] px-3 text-[0.78125rem] font-semibold text-(--muted) transition-colors duration-150 motion-reduce:transition-none hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) aria-selected:bg-(--button-helper) aria-selected:text-(--text)";

/** The 34px helpers in the row under "Publish note". */
const ROW_BUTTON = "h-8.5! rounded-[10px]! px-3! text-[0.8125rem]!";

/**
 * "This note" on the Edit lesson page: the note's state and actions at the
 * top (Publish note, Save, Preview, and Delete notes in a menu), then the
 * settings of the block under the cursor ("Block") or the note's ideas and
 * headings ("Outline"). It closes fully; the part header keeps the state
 * and Publish note in reach.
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
  const phone = useEditorPhone();
  const [view, setView] = useState<PanelView>("block");
  const tabIds = useId();
  const tabId = (tab: PanelView) => `${tabIds}-${tab}-tab`;
  const viewId = (tab: PanelView) => `${tabIds}-${tab}-view`;
  const tab = (value: PanelView, label: string, Glyph: Icon) => (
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
      <Glyph size={15} weight="bold" aria-hidden="true" />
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
      sheetOnPhone
      tile={{ colour: "amber", icon: Notepad }}
    >
      <div className="grid gap-2.75 px-4 pb-3.5">
        <p role="status" className="m-0">
          <NoteStateWord actions={actions} />
        </p>
        <PublishNoteButton actions={actions} className="h-9.5! w-full" />
        <div className="flex items-center gap-2">
          <StateButton
            resting={!actions.dirty}
            busy={actions.busy}
            name="Save"
            activeLabel="Save"
            restingLabel="All saved"
            busyLabel={actions.saving ? "Saving…" : undefined}
            activeVariant="helper"
            activeIcon={FloppyDisk}
            restingIcon={Check}
            onClick={actions.onSave}
            className={`flex-1 ${ROW_BUTTON}`}
            // The status line above already says when the note is saved.
            announce={false}
          />
          <Button
            variant="helper"
            elevation="flat"
            aria-pressed={actions.previewing}
            onClick={actions.onTogglePreview}
            className={`flex-1 ${ROW_BUTTON}`}
          >
            {actions.previewing ? (
              <ArrowLeft size={16} weight="bold" aria-hidden="true" />
            ) : (
              <Eye size={16} weight="bold" aria-hidden="true" />
            )}
            {actions.previewing ? "Back to editing" : "Preview"}
          </Button>
          {actions.canDelete ? (
            <DropdownMenu>
              <DropdownMenuTrigger
                aria-label="More note actions"
                title="More note actions"
                className={buttonClassName({
                  variant: "helper",
                  elevation: "flat",
                  className: `${ROW_BUTTON} w-8.5! px-0!`,
                })}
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
                  className="text-(--danger) data-highlighted:text-(--danger)"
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
        className="border-t border-[color-mix(in_srgb,var(--text)_9%,transparent)] px-4 pt-3.5 pb-5"
      >
        <div
          role="tablist"
          aria-label="Panel view"
          className="flex gap-0.5 rounded-[10px] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] bg-(--le-field-panel) p-0.75"
        >
          {tab("block", "Block", Cube)}
          {tab("outline", "Outline", ListDashes)}
        </div>
        <div
          role="tabpanel"
          id={viewId("block")}
          aria-labelledby={tabId("block")}
          hidden={view !== "block"}
          className="grid gap-3.5 pt-4"
        >
          <BlockHead editor={editor} />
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
          {view === "outline" ? (
            <OutlineSettings
              editor={editor}
              onJump={phone ? onClose : undefined}
            />
          ) : null}
        </div>
      </div>
    </SidePanel>
  );
}
