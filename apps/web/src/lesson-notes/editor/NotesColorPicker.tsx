import { PaletteIcon as Palette } from "@phosphor-icons/react/Palette";
import { useEditorState, type Editor } from "@tiptap/react";
import { NOTE_BASE_COLORS, type NoteColor } from "@veolms/contracts";
import { TIPTAP_MARK } from "@veolms/lesson-notes";
import { useState } from "react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../../components/ui/popover";
import { noteColorClass } from "../blocks";
import { notesToolClass, useNotesToolPopoverSide } from "./NotesToolButton";

const COLOR_NAMES: Record<(typeof NOTE_BASE_COLORS)[number], string> = {
  default: "Default",
  gray: "Gray",
  brown: "Brown",
  orange: "Orange",
  yellow: "Yellow",
  green: "Green",
  blue: "Blue",
  purple: "Purple",
  pink: "Pink",
  red: "Red",
};

/** "Blue text", "Blue background": what each swatch is called. */
export function noteColorName(color: NoteColor): string {
  const background = color.endsWith("_background");
  const base = color.replace(/_background$/, "") as keyof typeof COLOR_NAMES;
  return `${COLOR_NAMES[base]} ${background ? "background" : "text"}`;
}

function Swatch({
  color,
  selected,
  onPick,
}: {
  color: NoteColor;
  selected: boolean;
  onPick: (color: NoteColor) => void;
}) {
  const background = color.endsWith("_background");
  return (
    <button
      type="button"
      title={noteColorName(color)}
      aria-label={noteColorName(color)}
      aria-pressed={selected}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => onPick(color)}
      className={`grid size-7 place-items-center rounded-md text-sm font-semibold ring-inset transition-colors hover:ring-(--accent) ${selected ? "ring-2 ring-(--accent)" : "ring-1 ring-[color-mix(in_srgb,var(--text)_12%,transparent)]"} ${noteColorClass(color)}`}
    >
      {background ? "" : "A"}
    </button>
  );
}

/**
 * Text colour and background from Notion's ten colours, for the selected
 * words. "Default" takes the colour off.
 */
export function NotesColorPicker({ editor }: { editor: Editor }) {
  const [open, setOpen] = useState(false);
  const side = useNotesToolPopoverSide();
  // The colours the selected words have now ("default" when none).
  const current = useEditorState({
    editor,
    selector: ({ editor: now }) => ({
      text:
        (now.getAttributes(TIPTAP_MARK.textColor).value as
          NoteColor | undefined) ?? "default",
      background:
        (now.getAttributes(TIPTAP_MARK.backgroundColor).value as
          NoteColor | undefined) ?? "default_background",
    }),
  });
  const pick = (color: NoteColor) => {
    const background = color.endsWith("_background");
    const mark = background
      ? TIPTAP_MARK.backgroundColor
      : TIPTAP_MARK.textColor;
    const chain = editor.chain().focus();
    if (color === "default" || color === "default_background") {
      chain.unsetMark(mark).run();
    } else {
      chain.setMark(mark, { value: color }).run();
    }
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        type="button"
        title="Text colour and background"
        aria-label="Text colour and background"
        onMouseDown={(event) => event.preventDefault()}
        className={notesToolClass(open)}
      >
        <Palette size={17} aria-hidden="true" />
      </PopoverTrigger>
      {open ? (
        <PopoverContent
          align="start"
          side={side}
          className="lesson-note flex flex-col gap-2 p-3"
        >
          <p className="text-xs font-semibold text-(--muted)">Text colour</p>
          <div className="grid grid-cols-5 gap-1.5">
            {NOTE_BASE_COLORS.map((name) => (
              <Swatch
                key={name}
                color={name}
                selected={current.text === name}
                onPick={pick}
              />
            ))}
          </div>
          <p className="text-xs font-semibold text-(--muted)">Background</p>
          <div className="grid grid-cols-5 gap-1.5">
            {NOTE_BASE_COLORS.map((name) => (
              <Swatch
                key={name}
                color={`${name}_background`}
                selected={current.background === `${name}_background`}
                onPick={pick}
              />
            ))}
          </div>
        </PopoverContent>
      ) : null}
    </Popover>
  );
}
