import type { Icon } from "@phosphor-icons/react";
import { CodeIcon } from "@phosphor-icons/react/Code";
import { LightbulbIcon } from "@phosphor-icons/react/Lightbulb";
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
  quiz: LightbulbIcon,
  practice: CodeIcon,
};

/** The tile family: the six part colours and two more (spec 2.1). */
export type TileColour =
  | "sky"
  | "slate"
  | "teal"
  | "amber"
  | "violet"
  | "yellow"
  | "orange"
  | "green"
  | "indigo"
  | "red";

/**
 * Each tile colour's solid fill (lesson-editor.css holds the values for
 * both themes). Written out in full so Tailwind finds every class.
 */
export const TILE_FILLS: Record<TileColour, string> = {
  sky: "bg-(--part-content)",
  slate: "bg-(--part-description)",
  teal: "bg-(--part-resources)",
  amber: "bg-(--tile-amber)",
  violet: "bg-(--tile-violet)",
  yellow: "bg-(--part-quiz)",
  orange: "bg-(--part-notes)",
  green: "bg-(--part-practice)",
  indigo: "bg-(--tile-indigo)",
  red: "bg-(--tile-red)",
};

/** Each part's tile colour. */
export const PART_TILE_COLOURS: Record<LessonPartKind, TileColour> = {
  content: "sky",
  description: "slate",
  resources: "teal",
  notes: "orange",
  quiz: "yellow",
  practice: "green",
};

/** A part's tile: its colour and icon, as the header and the rail draw it. */
export function partTile(part: LessonPartKind): {
  colour: TileColour;
  icon: Icon;
} {
  return { colour: PART_TILE_COLOURS[part], icon: PART_ICONS[part] };
}

/** What each part is for: the line under its name in its header. */
export const PART_PURPOSES: Record<LessonPartKind, string> = {
  content: "The video, audio, image or document learners open first.",
  description: "What learners read under the lesson.",
  resources: "Files learners can download with this lesson.",
  notes: "What learners read beside the video.",
  quiz: "Check what learners understood.",
  practice: "Coding labs learners solve in this lesson.",
};

/** The one hairline between the rail, the work and a panel, in both themes. */
export const LESSON_EDITOR_HAIRLINE =
  "border-[color-mix(in_srgb,var(--text)_9%,transparent)]";

/** A 34px icon button of the editor's chrome (panel and list toggles). */
export const LESSON_EDITOR_ICON_BUTTON =
  "inline-grid h-8.5 w-8.5 shrink-0 cursor-pointer place-items-center rounded-lg text-(--text-secondary) transition-colors motion-reduce:transition-none hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)";
