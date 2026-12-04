import { SidebarSimpleIcon as SidebarSimple } from "@phosphor-icons/react/SidebarSimple";
import { motion, useReducedMotion } from "motion/react";
import { LESSON_EDITOR_ICON_BUTTON } from "../../components/lesson-editor/partIdentity";
import {
  NoteStateWord,
  PublishNoteButton,
  type NoteActionsModel,
} from "./NotePanel";

const EASE = [0.16, 1, 0.3, 1] as const;

/**
 * While "This note" is closed: the note's state, "Publish note" and "Open
 * panel", floating at the top right of the note. It fades in and drops
 * 4px only right after the person closed the panel (`animate`), never
 * when the page opens with the panel closed, and not with reduced motion.
 */
export function NoteActionsPill({
  panelId,
  actions,
  onOpenPanel,
  animate,
}: {
  panelId: string;
  actions: NoteActionsModel;
  onOpenPanel: () => void;
  animate: boolean;
}) {
  const reduced = useReducedMotion();
  return (
    <motion.div
      role="group"
      aria-label="Note actions"
      initial={animate && !reduced ? { opacity: 0, y: -4 } : false}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, delay: 0.12, ease: EASE }}
      className="pointer-events-auto flex items-center gap-2.5 rounded-full bg-(--surface) py-1.25 pr-1.25 pl-3.5 shadow-[0_0_0_1px_color-mix(in_srgb,var(--text)_9%,transparent),0_10px_28px_rgb(0_0_0/0.28)]"
    >
      {/* Saves and publishes are still spoken while the panel (and its
          status) is closed. Not a second role="status". */}
      <span aria-live="polite">
        <NoteStateWord actions={actions} />
      </span>
      <PublishNoteButton actions={actions} className="h-7.5! rounded-full!" />
      <button
        type="button"
        aria-label="Open panel"
        title="Open panel"
        aria-controls={panelId}
        aria-expanded={false}
        onClick={onOpenPanel}
        className={`${LESSON_EDITOR_ICON_BUTTON} h-7.5! w-7.5! rounded-full!`}
      >
        <SidebarSimple size={18} weight="bold" mirrored aria-hidden="true" />
      </button>
    </motion.div>
  );
}
