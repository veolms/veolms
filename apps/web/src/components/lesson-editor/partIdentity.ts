import type { Icon } from "@phosphor-icons/react";
import { CodeIcon } from "@phosphor-icons/react/Code";
import { ListChecksIcon } from "@phosphor-icons/react/ListChecks";
import { NotepadIcon } from "@phosphor-icons/react/Notepad";
import { PaperclipIcon } from "@phosphor-icons/react/Paperclip";
import { PlayCircleIcon } from "@phosphor-icons/react/PlayCircle";
import { TextAlignLeftIcon } from "@phosphor-icons/react/TextAlignLeft";

/** The parts of a lesson the Edit lesson page shows, one at a time. */
export type LessonPartKind =
  "content" | "description" | "resources" | "notes" | "quiz" | "practice";

/** Each part's icon, drawn bold on its tile. */
export const PART_ICONS: Record<LessonPartKind, Icon> = {
  content: PlayCircleIcon,
  description: TextAlignLeftIcon,
  resources: PaperclipIcon,
  notes: NotepadIcon,
  quiz: ListChecksIcon,
  practice: CodeIcon,
};

/**
 * Each part's solid colour (lesson-editor.css holds the values for both
 * themes). Written out in full so Tailwind finds every class.
 */
export const PART_TILE_COLOURS: Record<LessonPartKind, string> = {
  content: "bg-(--part-content)",
  description: "bg-(--part-description)",
  resources: "bg-(--part-resources)",
  notes: "bg-(--part-notes)",
  quiz: "bg-(--part-quiz)",
  practice: "bg-(--part-practice)",
};

/** The one hairline between the rail, the work and a panel, in both themes. */
export const LESSON_EDITOR_HAIRLINE =
  "border-[color-mix(in_srgb,var(--text)_9%,transparent)]";

/** A 32px icon button of the editor's chrome (panel and list toggles). */
export const LESSON_EDITOR_ICON_BUTTON =
  "inline-grid h-8 w-8 shrink-0 cursor-pointer place-items-center rounded-lg text-(--text-secondary) transition-colors motion-reduce:transition-none hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)";
